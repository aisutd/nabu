"""Validate landmark-only sign recordings shared by recording and training tools."""

import re
from pathlib import Path

import numpy as np

RECORDING_VERSION = 1
PAIR_RECORDING_VERSION = 2
LANDMARK_SHAPE = (21, 3)
PHASE_COUNT = 3
IDENTIFIER_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}\Z")
ARRAY_FIELDS = ("pixels", "seconds", "phase", "clip", "clip_signs")
METADATA_FIELDS = ("recording_version", "session_id", "signer_id", "requested_signs")


def recording_identifier(value):
    """Accept short opaque IDs, never paths or personal contact details."""
    if not isinstance(value, str) or not IDENTIFIER_PATTERN.fullmatch(value):
        raise ValueError("Use 1-64 letters, numbers, underscores or hyphens for IDs.")
    return value


def session_path(directory, session_id):
    return Path(directory) / f"session_{recording_identifier(session_id)}.npz"


def empty_recording(session_id, signer_id, signs, paired=False):
    shape = (2, *LANDMARK_SHAPE) if paired else LANDMARK_SHAPE
    return {
        "pixels": np.empty((0, *shape), dtype=np.float32),
        "seconds": np.empty(0),
        "phase": np.empty(0, dtype=int),
        "clip": np.empty(0, dtype=int),
        "clip_signs": np.empty(0, dtype="<U64"),
        "recording_version": np.array(PAIR_RECORDING_VERSION if paired else RECORDING_VERSION),
        "session_id": np.array(recording_identifier(session_id)),
        "signer_id": np.array(recording_identifier(signer_id)),
        "requested_signs": np.asarray(signs, dtype="<U64"),
    }


def scalar_text(recording, key):
    value = recording[key]
    if value.shape != () or value.dtype.kind not in "US":
        raise ValueError(f"{key} must be a single text value.")
    return str(value.item())


def recording_metadata(recording):
    """Legacy sessions can be held out by session, but have no verified signer identity."""
    if "recording_version" not in recording:
        return {"session_id": None, "signer_id": None, "legacy": True}
    return {
        "session_id": scalar_text(recording, "session_id"),
        "signer_id": scalar_text(recording, "signer_id"),
        "legacy": False,
    }


def validate_recording(recording, allowed_signs, allow_legacy=False):
    """Reject corrupt arrays before segmentation; a missing hand is an entirely NaN frame."""
    if not all(key in recording for key in ARRAY_FIELDS):
        raise ValueError("Recording is missing pixels, seconds, phase, clip or clip_signs.")
    _validate_arrays(recording)
    seconds = recording["seconds"]
    phases, clips, labels = (recording[key] for key in ("phase", "clip", "clip_signs"))
    if not set(labels).issubset(allowed_signs):
        raise ValueError("Recording contains unknown sign labels.")
    for clip_id in range(len(labels)):
        _validate_clip(seconds, phases, clips, clip_id)
    _validate_metadata(recording, allowed_signs, allow_legacy)


def _validate_arrays(recording):
    pixels, seconds = recording["pixels"], recording["seconds"]
    phases, clips, labels = (recording[key] for key in ("phase", "clip", "clip_signs"))
    version = recording.get("recording_version", RECORDING_VERSION)
    if np.ndim(version) != 0:
        raise ValueError("Invalid recording version.")
    expected = (2, *LANDMARK_SHAPE) if version == PAIR_RECORDING_VERSION else LANDMARK_SHAPE
    if pixels.ndim < 1 or pixels.shape[1:] != expected:
        raise ValueError(f"Invalid pixels shape for this version; expected frames of {expected}.")
    frame_count = len(pixels)
    for key, values in (("seconds", seconds), ("phase", phases), ("clip", clips)):
        if values.shape != (frame_count,):
            raise ValueError(f"{key} must have one value per frame.")
    if labels.ndim != 1 or labels.dtype.kind not in "US":
        raise ValueError("clip_signs must be a one-dimensional text array.")
    if pixels.dtype.kind not in "fiu" or seconds.dtype.kind not in "fiu":
        raise ValueError("pixels and seconds must contain numbers.")
    _validate_numeric_values(pixels, seconds, phases, clips, labels)


def _validate_numeric_values(pixels, seconds, phases, clips, labels):
    valid_frames = np.isfinite(pixels).all(axis=(-2, -1))
    missing_frames = np.isnan(pixels).all(axis=(-2, -1))
    if not (valid_frames | missing_frames).all():
        raise ValueError("A frame must be finite or entirely NaN for a missing hand.")
    if not np.isfinite(seconds).all() or (seconds < 0).any():
        raise ValueError("seconds must be finite and nonnegative.")
    if phases.dtype.kind not in "iu" or clips.dtype.kind not in "iu":
        raise ValueError("phase and clip must contain integers.")
    if ((phases < 0) | (phases >= PHASE_COUNT)).any():
        raise ValueError("phase values must be 0 (rest), 1 (sign), or 2 (rest).")
    if ((clips < 0) | (clips >= len(labels))).any():
        raise ValueError("clip refers to a nonexistent clip_signs entry.")


def _validate_clip(seconds, phases, clips, clip_id):
    indices = np.flatnonzero(clips == clip_id)
    if not len(indices) or (np.diff(indices) != 1).any():
        raise ValueError("Each clip must have one contiguous group of frames.")
    times = seconds[indices]
    if (times[1:] <= times[:-1]).any():
        raise ValueError("Timestamps must increase strictly within each clip.")
    clip_phases = phases[indices]
    if (np.diff(clip_phases.astype(int)) < 0).any() or set(clip_phases) != set(range(PHASE_COUNT)):
        raise ValueError("Each clip needs ordered start-rest, sign and end-rest phases.")


def _validate_metadata(recording, allowed_signs, allow_legacy):
    if not any(key in recording for key in METADATA_FIELDS):
        if allow_legacy:
            return
        raise ValueError("Legacy recording has no signer metadata. Choose a new session ID.")
    if not all(key in recording for key in METADATA_FIELDS):
        raise ValueError("Recording metadata is incomplete.")
    version = recording["recording_version"]
    if version.dtype.kind not in "iu" or version not in (RECORDING_VERSION, PAIR_RECORDING_VERSION):
        raise ValueError("Unsupported recording version.")
    recording_identifier(scalar_text(recording, "session_id"))
    recording_identifier(scalar_text(recording, "signer_id"))
    signs = recording["requested_signs"]
    if signs.ndim != 1 or signs.dtype.kind not in "US" or not len(signs):
        raise ValueError("requested_signs must be a nonempty text array.")
    if len(set(signs)) != len(signs) or not set(signs).issubset(allowed_signs):
        raise ValueError("requested_signs contains duplicate or unknown labels.")
    if not set(recording["clip_signs"]).issubset(signs):
        raise ValueError("Recorded clips fall outside the session vocabulary.")


def load_recording(path, allowed_signs, allow_legacy=False):
    with np.load(path, allow_pickle=False) as data:
        recording = {name: data[name] for name in data.files}
    validate_recording(recording, allowed_signs, allow_legacy=allow_legacy)
    return recording
