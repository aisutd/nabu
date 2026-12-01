"""Shared speaking service used by lessons, read-aloud tasks, and free practice."""
import logging
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4, uuid5, NAMESPACE_URL

from fastapi import Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from .learner_feedback import learner_feedback
from ..analysis.transcribe import check
from ..multilingual import DEFAULT_LANGUAGE, language_info
from ..analysis.video_input import prepare_wav

speech_worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="speaking-speech")

CURATED_REFERENCE_WORDS = (
    "ball", "bat", "bell", "blue",
    "boy", "brave", "bright", "black",
    "book", "box", "brush", "boot",
    "bed", "bike", "boat", "bank",
    "bake", "bean", "boil", "bread",
)

# Small server-owned exercise registry. Replace with the lesson database when available.
EXERCISES = {
    f"say-{word}": {"expected_text": word, "capture": "video", "reference_word": word}
    for word in ("bad", "back", "bail", "june", "kent", *CURATED_REFERENCE_WORDS)
}


# The mouth-movement model uses isolated words. Lesson phrases use audio transcription.
EXERCISES.update({
    f"say-{phrase.replace(' ', '-')}": {
        "expected_text": phrase, "capture": "audio", "reference_word": None,
    }
    for phrase in (
        "good morning", "my name is maya", "nice to meet you",
        "can i have a cup", "can i have a pen", "thank you",
        "i wake up early", "i eat breakfast", "i leave home after breakfast",
        "where is the bus stop", "go straight", "turn left",
        "can i have some tea", "how much is the soup", "for here please",
    )
})


for language, phrases in (
    ("es", {"hello": "Hola", "thank-you": "Gracias", "goodbye": "Adiós"}),
    ("fr", {"hello": "Bonjour", "thank-you": "Merci", "goodbye": "Au revoir"}),
):
    EXERCISES.update({
        f"{language}-{key}": {"expected_text": phrase, "language": language, "capture": "audio", "reference_word": None}
        for key, phrase in phrases.items()
    })


class SpeakingRequest(BaseModel):
    recording_id: UUID
    exercise_id: str | None = Field(default=None, max_length=100)
    expected_text: str | None = Field(default=None, max_length=500)
    language: str | None = Field(default=None, max_length=16)


def resolve_task(body):
    if body.exercise_id is not None:
        exercise = EXERCISES.get(body.exercise_id)
        if exercise is None:
            raise HTTPException(404, "Speaking exercise not found")
        # The server's answer wins over any expected_text supplied by the browser.
        return exercise["expected_text"], exercise.get("reference_word"), exercise.get("language", DEFAULT_LANGUAGE)
    expected = (body.expected_text or "").strip() or None
    reference = expected.lower() if expected and len(expected.split()) == 1 else None
    return expected, reference, None


def stage_reference(data_dir: Path, reference: Path):
    """Call under the comparison lock so only one request stages a reference."""
    reference_id = uuid5(NAMESPACE_URL, f"nabu:{reference.resolve()}:{reference.stat().st_mtime_ns}")
    destination = data_dir / f"{reference_id}.mp4"
    if not destination.exists():
        temporary = destination.with_suffix(".tmp")
        try:
            shutil.copyfile(reference, temporary)
            temporary.replace(destination)
        finally:
            temporary.unlink(missing_ok=True)
    return reference_id, destination


def create_speaking_handlers(data_dir, reference_dir, reference_files, upload_video, compare_recordings, processing):
    def source_path(recording_id):
        for suffix in (".mp4", ".wav"):
            source = data_dir / f"{recording_id}{suffix}"
            if source.is_file():
                return source
        raise HTTPException(404, "Recording not found")

    def exercise_info(exercise_id: str):
        exercise = EXERCISES.get(exercise_id)
        if exercise is None:
            raise HTTPException(404, "Speaking exercise not found")
        return {"id": exercise_id, **exercise}

    def upload_recording(media: UploadFile, capture: Literal["audio", "video"] = Form(...)):
        if capture == "video":
            result = upload_video(media)
            return {"id": result["id"], "media_url": result["video_url"], "capture": capture}
        suffix = Path(media.filename or "").suffix.lower()
        if suffix not in {".webm", ".m4a", ".mp4", ".wav", ".ogg", ".mp3"}:
            media.file.close()
            raise HTTPException(415, "Upload a WebM, M4A, MP4, WAV, Ogg, or MP3 audio recording")
        data_dir.mkdir(parents=True, exist_ok=True)
        recording_id = uuid4()
        source = data_dir / f"{recording_id}.upload{suffix}"
        destination = data_dir / f"{recording_id}.wav"
        try:
            with source.open("wb") as output:
                shutil.copyfileobj(media.file, output)
            subprocess.run(
                ["ffmpeg", "-nostdin", "-y", "-i", str(source), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(destination)],
                check=True, capture_output=True,
            )
        except subprocess.CalledProcessError as error:
            destination.unlink(missing_ok=True)
            raise HTTPException(422, "Could not decode this audio recording") from error
        except Exception:
            destination.unlink(missing_ok=True)
            raise
        finally:
            source.unlink(missing_ok=True)
            media.file.close()
        return {"id": str(recording_id), "media_url": f"/media/{destination.name}", "capture": capture}

    def review(body: SpeakingRequest):
        expected, reference_word, exercise_language = resolve_task(body)
        try:
            language = language_info(body.language if body.language is not None else (exercise_language or DEFAULT_LANGUAGE)).code
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        if exercise_language is not None and language != exercise_language:
            raise HTTPException(422, "The selected language does not match this exercise.")
        source = source_path(body.recording_id)
        def recognize():
            wav = source if source.suffix == ".wav" else Path(prepare_wav(str(source), str(source.with_suffix('.speech.wav'))))
            if language == DEFAULT_LANGUAGE:
                heard, match = check(wav, expected or "")
            else:
                heard, match = check(wav, expected or "", language)
            return {"heard": heard, "expected": expected, "match": match if expected else None}

        speech_job = speech_worker.submit(recognize)
        speech = None
        comparison = None
        errors = {}
        checks = {"speech": {"status": "failed"}, "mouth": {"status": "skipped"}, "neural": {"status": "skipped"}}

        filename = reference_files.get(reference_word) if language == DEFAULT_LANGUAGE else None
        reference = reference_dir / filename if filename else None
        if source.suffix != ".mp4":
            reason = "Audio-only activity; mouth analysis needs video."
        elif not expected:
            reason = "Free speech has no expected word or reference."
        elif len(expected.split()) != 1:
            reason = "The current mouth model supports isolated words, not sentences."
        elif reference is None or not reference.is_file():
            reason = "No installed reference for this word. Speech analysis is still available."
        else:
            reason = None
        if reason:
            checks["mouth"]["reason"] = reason
            checks["neural"]["reason"] = reason
        else:
            try:
                with processing:
                    reference_id, _ = stage_reference(data_dir, reference)
                comparison = compare_recordings(body.recording_id, reference_id, expected)
                checks["mouth"] = {"status": "complete"}
                neural = comparison.get("neural") or {}
                checks["neural"] = {"status": "complete" if neural.get("available") else "skipped"}
                if not neural.get("available"):
                    checks["neural"]["reason"] = neural.get("reason", "Model result not available")
            except Exception:
                logging.getLogger(__name__).exception("Speaking mouth analysis failed")
                checks["mouth"] = {"status": "failed"}
                checks["neural"] = {"status": "skipped", "reason": "Mouth analysis could not complete."}
                errors["mouth"] = "Could not analyze mouth movement. Keep your mouth visible and retry."

        try:
            speech = speech_job.result()
            checks["speech"] = {"status": "complete"}
        except Exception:
            logging.getLogger(__name__).exception("Speaking transcription failed")
            errors["speech"] = "Could not transcribe this attempt. Check the microphone or try another recording."

        feedback = learner_feedback(speech, comparison)
        if speech is not None and expected is None:
            feedback["title"] = "Here’s what we heard" if speech["heard"] else "No speech detected"
            feedback["next_action"] = "Replay your recording or try another response. This activity has no fixed correct answer."
        elif speech is not None and comparison is None and speech["match"]:
            feedback["next_action"] = "Replay your recording or continue with the exercise."
        if expected and len(expected.split()) > 1 and speech is not None:
            if speech["match"]:
                feedback["title"] = "You said the expected phrase."
            else:
                feedback["next_action"] = "Replay your recording, then repeat the expected phrase clearly. Recognition can make mistakes."
        if speech is None and comparison is None and source.suffix == ".wav":
            feedback["next_action"] = "Check the microphone and try another recording."
        return {"recording_id": str(body.recording_id), "exercise_id": body.exercise_id, "expected_text": expected, "transcription": speech,
                "comparison": comparison, "feedback": feedback, "checks": checks, "errors": errors}

    return exercise_info, upload_recording, review


def create_speaking_router(*args, **kwargs):
    from fastapi import APIRouter
    from run_backends import register_speaking_routes

    router = APIRouter()
    register_speaking_routes(router, create_speaking_handlers(*args, **kwargs))
    return router
