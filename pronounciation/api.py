import json
import os
import re
import shutil
import subprocess
from functools import lru_cache
from pathlib import Path
from threading import Lock
from uuid import UUID, uuid4

import cv2
import matplotlib
import numpy as np
import torch

matplotlib.use("Agg")

from fastapi import FastAPI, HTTPException, UploadFile
from fastapi.staticfiles import StaticFiles

from pronounciation.mouth_training import MouthEncoder  # noqa: F401  (kept for teammates importing it from here)
from pronounciation.preprocess_recordings import normalize_landmarks, resample_sequence

from .compare import compare, plot
from .detector import MouthTracker
from .multilingual import DEFAULT_LANGUAGE, MULTIVSR_LANGUAGES, NABU_LANGUAGES, ascii_slug, language_info
from .multilingual_model import MULTILINGUAL_MODE, checkpoint_languages, load_encoder
from .transcribe import MULTILINGUAL_MODEL, check
from .video_input import landmarks_from_video, prepare_wav

app = FastAPI(title="Nabu Pronunciation")
DATA = Path("pronounciation/test_data/api")
PLOTS = DATA / "plots"
PLOTS.mkdir(parents=True, exist_ok=True)
app.mount("/media", StaticFiles(directory=str(DATA)), name="media")
processing = Lock()

# Bundled mouth-model checkpoints.
MODEL_DIR = Path(__file__).resolve().parent / "models"
MODEL_PATH = Path(os.environ.get(
    "NABU_MOUTH_CHECKPOINT",
    str(MODEL_DIR / "nabu_english_b0050.pt")
))
MODEL_REGISTRY = Path(os.environ.get(
    "NABU_MOUTH_MODEL_REGISTRY",
    str(MODEL_DIR / "nabu_language_models.json")
))
BUNDLED_MODELS = {
    "es": MODEL_DIR / "nabu_multilingual_r0002.pt",
    "fr": MODEL_DIR / "nabu_multilingual_r0002.pt",
    "de": MODEL_DIR / "nabu_multilingual_r0003.pt",
    "ja": MODEL_DIR / "nabu_multilingual_r0003.pt",
    "zh": MODEL_DIR / "nabu_multilingual_r0003.pt",
}
MIN_LANGUAGE_TRAIN_CLIPS = int(os.environ.get("NABU_MIN_LANGUAGE_TRAIN_CLIPS", "1000"))
MODEL_SHAPE = (29, 40, 3)
MAX_WORD_SECONDS = 2.5


class LanguageNotTrained(RuntimeError):
    """No validated mouth model exists for this language; never fall back to another language's model."""

    def __init__(self, language, status, reason):
        super().__init__(reason)
        self.language, self.status, self.reason = language, status, reason

    def detail(self):
        return {"error": f"language_{self.status}", "language": self.language, "status": self.status, "reason": self.reason}


def video_path(recording_id: UUID):
    path = DATA / f"{recording_id}.mp4"
    if not path.is_file():
        raise HTTPException(404, "Recording not found")
    return path


def checkpoint_for(language: str):
    """Registered checkpoint for a language, or None. English falls back to NABU_MOUTH_CHECKPOINT/b0050."""
    override = os.environ.get(f"NABU_MOUTH_CHECKPOINT_{language.upper()}")
    if override:
        return Path(override)
    if MODEL_REGISTRY.is_file():
        try:
            registry = json.loads(MODEL_REGISTRY.read_text(encoding="utf-8"))
        except (OSError, ValueError) as error:
            raise RuntimeError(f"Unreadable model registry {MODEL_REGISTRY}: {error}") from error
        if isinstance(registry, dict) and registry.get(language):
            return Path(registry[language])
    if language == DEFAULT_LANGUAGE:
        return MODEL_PATH
    return BUNDLED_MODELS.get(language)


@lru_cache(maxsize=8)
def _load_language_model(language: str, path_text: str):
    path = Path(path_text)
    if not path.is_file():
        raise RuntimeError(f"Mouth model checkpoint not found: {path}")
    try:
        model, checkpoint = load_encoder(path)
        mode = checkpoint.get("training_mode")
        if mode not in ("multivsr-finetune", MULTILINGUAL_MODE) or tuple(checkpoint.get("input_shape", ())) != MODEL_SHAPE:
            raise ValueError("Checkpoint is not a compatible 29x40x3 MultiVSR mouth model")
    except Exception as error:
        raise RuntimeError(f"Could not load mouth model: {error}") from error
    name = NABU_LANGUAGES[language].name
    trained = checkpoint_languages(checkpoint)
    if language not in trained:
        raise LanguageNotTrained(language, "not_trained",
                                 f"Checkpoint {path.name} was not trained on {name} data (trained on: {', '.join(trained) or 'none'}).")
    stats = (checkpoint.get("language_stats") or {}).get(language, {})
    if mode == MULTILINGUAL_MODE:
        if not checkpoint.get("training_complete"):
            raise LanguageNotTrained(language, "not_trained", f"Training of {path.name} did not complete; refusing to serve it.")
        if int(stats.get("train_clips", 0)) < MIN_LANGUAGE_TRAIN_CLIPS:
            raise LanguageNotTrained(language, "insufficiently_trained",
                                     f"{path.name} saw only {stats.get('train_clips', 0)} {name} training clips "
                                     f"(< {MIN_LANGUAGE_TRAIN_CLIPS} required by NABU_MIN_LANGUAGE_TRAIN_CLIPS).")
    return model, {
        "checkpoint": path.name,
        "architecture": "BiGRU MouthEncoder" + ("" if model.conditioning == "none" else f" + {model.conditioning} language conditioning"),
        "input_shape": list(MODEL_SHAPE),
        "embedding_dimension": model.embedding_dim,
        "training_recordings": int(stats.get("train_clips", len(checkpoint.get("train_filenames", [])))),
        "validation_recordings": int(stats.get("val_clips", len(checkpoint.get("validation_filenames", [])))),
        "best_held_out_contrastive_loss": checkpoint.get("best_validation_loss"),
        "objective": "same-recording contrastive representation learning" if checkpoint.get("objective") in (None, "instance",
                     "same-recording contrastive representation learning") else f"{checkpoint['objective']} contrastive representation learning",
        "language": language,
        "trained_languages": trained,
    }


def mouth_model_for(language: str = DEFAULT_LANGUAGE):
    """(model, info) for a Nabu language; raises LanguageNotTrained instead of reusing another language's model."""
    info = language_info(language)
    if info.code not in MULTIVSR_LANGUAGES:
        raise LanguageNotTrained(info.code, "unavailable_in_multivsr", info.note)
    path = checkpoint_for(info.code)
    if path is None:
        raise LanguageNotTrained(info.code, "not_trained",
                                 f"No {info.name} mouth model has been trained yet. MultiVSR contains {info.name} face-track "
                                 f"metadata, but no {info.name} source videos have been ingested and trained, so no "
                                 f"{info.name} neural comparison can be made.")
    return _load_language_model(info.code, str(path))


def mouth_model():
    """Backward-compatible English model accessor (unchanged signature and info keys)."""
    return mouth_model_for(DEFAULT_LANGUAGE)


mouth_model.cache_clear = _load_language_model.cache_clear


def validated_language(language: str):
    try:
        return language_info(language).code
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


def mouth_input_from_video(path: Path):
    """Use the training pipeline's exact normalization and resampling on a trimmed one-word clip."""
    video = cv2.VideoCapture(str(path))
    if not video.isOpened():
        raise ValueError("Cannot open uploaded video")
    try:
        fps = float(video.get(cv2.CAP_PROP_FPS))
        count = int(video.get(cv2.CAP_PROP_FRAME_COUNT))
        if not np.isfinite(fps) or fps <= 0 or count < 3:
            raise ValueError("Video needs at least three frames and a valid frame rate")
        duration = count / fps
        if duration > MAX_WORD_SECONDS:
            raise ValueError("Neural comparison requires a trimmed single-word clip no longer than 2.5 seconds")

        # Match MultiVSR: sample up to 29 evenly spaced frames, then normalize and resample to 29.
        positions = np.unique(np.linspace(0, count - 1, min(29, count)).round().astype(int))
        frames = []
        times = []
        tracker = MouthTracker()
        try:
            for position in positions:
                video.set(cv2.CAP_PROP_POS_FRAMES, int(position))
                ok, frame = video.read()
                if not ok:
                    raise ValueError(f"Could not read video frame {position}")
                crop, metrics, points = tracker.process_frame(frame)
                if crop is None or metrics is None or "landmarks" not in metrics:
                    raise ValueError(f"No detectable mouth at video frame {position}")
                landmarks = np.asarray(metrics["landmarks"], dtype=np.float32)
                if landmarks.shape != (40, 3) or not np.isfinite(landmarks).all():
                    raise ValueError(f"Invalid mouth landmarks at video frame {position}: {landmarks.shape}")
                frames.append(landmarks)
                times.append(float(position) * 1000.0 / fps)
        finally:
            tracker.close()
    finally:
        video.release()

    if len(frames) < 3:
        raise ValueError("At least three valid mouth frames are required")
    raw = np.stack(frames).astype(np.float32)
    timestamps = np.asarray(times, dtype=np.float64)
    normalized = normalize_landmarks(raw)
    fixed = resample_sequence(normalized, timestamps, 29)
    if fixed.shape != MODEL_SHAPE or not np.isfinite(fixed).all():
        raise ValueError("Mouth preprocessing did not produce a valid (29, 40, 3) input")
    return np.ascontiguousarray(fixed, dtype=np.float32)


def neural_result(user_path: Path, example_path: Path, language: str = DEFAULT_LANGUAGE):
    model, info = mouth_model_for(language)
    user_data = mouth_input_from_video(user_path)
    example_data = mouth_input_from_video(example_path)
    lang_ids = model.language_ids([info["language"]]) if model.conditioning != "none" else None
    with torch.inference_mode():
        user_embedding = model(torch.from_numpy(user_data[None]), lang_ids)
        example_embedding = model(torch.from_numpy(example_data[None]), lang_ids)
        similarity = float(torch.sum(user_embedding * example_embedding).item())
    if not np.isfinite(similarity):
        raise ValueError("Model returned a non-finite similarity")
    return {
        "available": True,
        "checkpoint": info["checkpoint"],
        "cosine_similarity": round(max(-1.0, min(1.0, similarity)), 6),
        "embedding_dimension": info["embedding_dimension"],
        "metric": "uncalibrated_mouth_motion_embedding_similarity",
        "note": "Not a pronunciation score or percentage; clips must contain one trimmed word.",
        "language": info["language"],
    }


def not_trained_result(error: LanguageNotTrained):
    return {"available": False, "language": error.language, "language_status": error.status, "reason": error.reason}


@app.post("/recordings", status_code=201)
def upload_video(video: UploadFile):
    if Path(video.filename or "").suffix.lower() != ".mp4":
        raise HTTPException(415, "Upload an MP4 video")
    recording_id = uuid4()
    path = DATA / f"{recording_id}.mp4"
    try:
        with path.open("wb") as output:
            shutil.copyfileobj(video.file, output)
    except Exception:
        path.unlink(missing_ok=True)
        raise
    finally:
        video.file.close()
    return {"id": str(recording_id), "video_url": f"/media/{path.name}"}


@app.post("/recordings/{recording_id}/transcription")
def transcription(recording_id: UUID, label: str, language: str = DEFAULT_LANGUAGE):
    language = validated_language(language)
    source = video_path(recording_id)
    with processing:
        try:
            wav = prepare_wav(str(source), str(source.with_suffix(".wav")))
        except subprocess.CalledProcessError as error:
            raise HTTPException(422, "Could not extract audio from the video") from error
        heard, match = check(wav, label, language)
    return {"heard": heard, "expected": label, "match": match, "language": language}


def plot_filename(label: str):
    lowered = label.strip().lower()
    if lowered.isascii():
        # Unchanged rule for ASCII (English) labels.
        return re.sub(r"[^a-z0-9_-]+", "_", lowered).strip("_")
    # 'niño' -> 'ni_o_<hash>', 'नमस्ते' -> 'label_<hash>': distinct, filesystem-safe, never empty.
    return ascii_slug(label)


@app.post("/comparisons")
def comparison(user_id: UUID, example_id: UUID, label: str, language: str = DEFAULT_LANGUAGE):
    language = validated_language(language)
    filename = plot_filename(label)
    if not filename or len(filename) > 100:
        raise HTTPException(422, "Label must produce a filename of 1–100 characters using letters or numbers")
    user_path, example_path = video_path(user_id), video_path(example_id)
    with processing:
        tracker = MouthTracker()
        try:
            user = landmarks_from_video(str(user_path), tracker)
            example = landmarks_from_video(str(example_path), tracker)
            if min(len(user[0]), len(example[0])) < 4:
                raise ValueError("Each video needs at least four detected mouth frames")
            result = compare(user, example)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        finally:
            tracker.close()
        png = PLOTS / f"{filename}.png"
        png.parent.mkdir(parents=True, exist_ok=True)
        plot(result, str(png))

        # Keep the legacy comparison working even when a video isn't a trimmed word.
        if len(label.strip().split()) == 1:
            try:
                neural = neural_result(user_path, example_path, language)
            except LanguageNotTrained as error:
                neural = not_trained_result(error)
            except (ValueError, RuntimeError) as error:
                neural = {"available": False, "reason": str(error)}
        else:
            neural = {"available": False, "reason": "Neural inference expects one isolated word"}

    return {
        "user_ms": result["user_ms"],
        "example_ms": result["ref_ms"],
        "shape_error": result["shape_err"].tolist(),
        "user_features": result["fu"].tolist(),
        "example_features": result["fr"].tolist(),
        "png_url": f"/media/{png.relative_to(DATA).as_posix()}",
        "neural": neural,
    }


@app.post("/comparisons/neural")
def neural_comparison(user_id: UUID, example_id: UUID, label: str, language: str = DEFAULT_LANGUAGE):
    language = validated_language(language)
    if len(label.strip().split()) != 1:
        raise HTTPException(422, "Neural comparison needs a single expected word")
    user_path, example_path = video_path(user_id), video_path(example_id)
    with processing:
        try:
            result = neural_result(user_path, example_path, language)
        except LanguageNotTrained as error:
            # Explicitly refuse: never return a score computed with another language's model.
            raise HTTPException(422, error.detail()) from error
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        except RuntimeError as error:
            raise HTTPException(503, str(error)) from error
    return {"user_id": str(user_id), "example_id": str(example_id), "expected": label, **result}


@app.get("/models/mouth")
def mouth_model_info(language: str = DEFAULT_LANGUAGE):
    language = validated_language(language)
    try:
        _, info = mouth_model_for(language)
    except LanguageNotTrained as error:
        return {"loaded": False, **error.detail()}
    except RuntimeError as error:
        raise HTTPException(503, str(error)) from error
    return {**info, "loaded": True, "device": "cpu"}


@app.get("/languages")
def languages():
    """Per-language capability report: transcription support and whether a validated mouth model exists."""
    report = []
    for code, info in NABU_LANGUAGES.items():
        try:
            _, model_info = mouth_model_for(code)
            neural = {"status": "trained", "checkpoint": model_info["checkpoint"],
                      "training_recordings": model_info["training_recordings"]}
        except LanguageNotTrained as error:
            neural = {"status": error.status, "reason": error.reason}
        except RuntimeError as error:
            neural = {"status": "error", "reason": str(error)}
        report.append({"code": code, "name": info.name, "in_multivsr": info.in_multivsr,
                       "transcription": {"supported": True, "whisper_model": "small.en" if code == "en" else MULTILINGUAL_MODEL},
                       "neural_mouth_model": neural})
    return {"default": DEFAULT_LANGUAGE, "languages": report,
            "note": "Neural similarity is an uncalibrated mouth-motion metric, not a pronunciation score."}