"""HTTP contract for retryable ASL word exercises on the unified backend."""

from contextlib import contextmanager
from threading import Lock
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from .asl_core import MAX_DECODE_COLUMNS
from .browser_camera import frame_missing, request_demo
from .practice_bank import course_catalog
from .practice_decoder import visual_column
from .sentence_decoder import decode_live_sentence, decode_sentence, load_language_model
from .word_exercises import ExerciseError

router = APIRouter(prefix="/asl-api/exercises", tags=["ASL"])
MAX_CONTEXT_SENTENCES = 5
MAX_CONTEXT_CHARACTERS = 200
# The language model loads once and is not safe to run from two requests at the same time.
language_lock = Lock()


class StartExercise(BaseModel):
    exercise_id: str
    session_id: UUID


class Candidate(BaseModel):
    label: str = Field(pattern=r"^[a-z0-9_]{1,64}$")
    score: float


class DecodeRequest(BaseModel):
    """One column per signed word, each holding the camera's ranked candidates."""

    columns: list[list[Candidate]] = Field(max_length=MAX_DECODE_COLUMNS)
    previous_sentences: list[str] = Field(default=[], max_length=MAX_CONTEXT_SENTENCES)


@contextmanager
def locked_demo(request):
    demo = request_demo(request)
    if demo is None:
        raise HTTPException(503, "ASL recognition is unavailable.")
    try:
        with demo.lock:
            yield demo
    except ExerciseError as exc:
        raise HTTPException(exc.status, str(exc)) from exc


def capture_error(demo, spelling=False):
    error = demo.error
    if not spelling:
        error = error or demo.model_error or demo.recognizer.dynamic_error
    if getattr(demo, "browser", False):
        return error or ("Waiting for the browser camera." if frame_missing(demo) else None)
    return error or ("Waiting for the host camera." if demo.jpeg is None else None)


def response(demo, state):
    spelling = demo.exercises.sessions[state["session_id"]].spelling is not None
    return JSONResponse(
        {**state, "capture_error": capture_error(demo, spelling)},
        headers={"Cache-Control": "no-store"},
    )


def exercise_words(recognizer):
    bundle = recognizer.sign_bundle or {}
    return bundle.get("exercise_labels", bundle.get("labels", ()))


@router.post("")
def start(body: StartExercise, request: Request):
    with locked_demo(request) as demo:
        recognizer = demo.recognizer
        # A movement already in progress belongs to the time before Sign now.
        cursor = recognizer.attempt_count + int(recognizer.segmenter.moving)
        letters = getattr(recognizer, "letter_bundle", {}).get("labels", ())
        guesses = getattr(recognizer, "state", {}).get("guesses", ())
        held = guesses[0]["label"] if guesses else None
        state = demo.exercises.start(str(body.session_id), body.exercise_id,
                                     exercise_words(recognizer), cursor, letters, held)
        return response(demo, state)


def language_model(request):
    language = getattr(request.app.state, "asl_language", None)
    if language is None:
        language = load_language_model()
        request.app.state.asl_language = language
    return language


@router.post("/decode")
def decode(body: DecodeRequest, request: Request):
    """Pick the most sensible sentence from ranked sign candidates; ties keep every reading."""
    language = language_model(request)
    columns = [visual_column((c.label, c.score) for c in column) for column in body.columns]
    context = [sentence[:MAX_CONTEXT_CHARACTERS] for sentence in body.previous_sentences]
    with language_lock:
        result = decode_sentence(columns, language, context)
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@router.get("/sentence")
def live_sentence(request: Request):
    """The sentence signed live so far, decoded; a 2-second pause starts the next one."""
    language = language_model(request)
    with locked_demo(request) as demo:
        columns, previous = demo.sentence.snapshot()
        recent = demo.sentence.recent_attempts()
    # Decode outside the camera lock so the video keeps running.
    with language_lock:
        result = decode_live_sentence(columns, previous, language)
    return JSONResponse({**result, "recent_attempts": recent},
                        headers={"Cache-Control": "no-store"})


@router.post("/sentence/clear")
def clear_sentence(request: Request):
    with locked_demo(request) as demo:
        demo.sentence.clear()
    return {"ok": True}


@router.get("")
def catalog(request: Request):
    demo = request.app.state.asl_demo
    if demo is None:
        data = course_catalog((), ())
    else:
        with demo.lock:
            recognizer = demo.recognizer
            words = exercise_words(recognizer)
            letters = recognizer.letter_bundle["labels"]
            data = course_catalog(words, letters)
    return JSONResponse(data, headers={"Cache-Control": "no-store"})


@router.get("/{session_id}")
def progress(session_id: UUID, request: Request):
    with locked_demo(request) as demo:
        return response(demo, demo.exercises.get(str(session_id)).snapshot())


@router.post("/{session_id}/submit")
def submit(session_id: UUID, request: Request):
    with locked_demo(request) as demo:
        key = str(session_id)
        session = demo.exercises.get(key)
        if session.result is None and capture_error(demo, session.spelling is not None):
            raise HTTPException(503, "Capture is unavailable. Retry after recovery.")
        return response(demo, demo.exercises.submit(key))


@router.post("/{session_id}/cancel")
def cancel(session_id: UUID, request: Request):
    with locked_demo(request) as demo:
        demo.exercises.cancel(str(session_id))
        return {"ok": True}
