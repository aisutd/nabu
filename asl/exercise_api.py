"""HTTP contract for retryable ASL word exercises on the unified backend."""

from contextlib import contextmanager
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from .browser_camera import frame_missing, request_demo
from .practice_bank import course_catalog
from .word_exercises import ExerciseError

router = APIRouter(prefix="/asl-api/exercises", tags=["ASL"])


class StartExercise(BaseModel):
    exercise_id: str
    session_id: UUID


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
