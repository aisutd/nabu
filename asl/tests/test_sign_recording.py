import importlib.util
import sys
from pathlib import Path

import numpy as np
import pytest
from test_sign_motion import FPS, still, sweep

from asl_core import DYNAMIC_SIGNS
from sign_recordings import (
    empty_recording,
    load_recording,
    recording_identifier,
    recording_metadata,
    session_path,
    validate_recording,
)

SPEC = importlib.util.spec_from_file_location(
    "sign_recorder", Path(__file__).resolve().parents[1] / "6_record_signs.py"
)
recorder = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = recorder
SPEC.loader.exec_module(recorder)
SIGNS = ["hello", "no_sign"]


def recorded_clip():
    frames = np.stack(still(20) + sweep(20) + still(25, x=300 + 15 * 19))
    seconds = np.arange(len(frames)) / FPS
    phases = [0] * 20 + [1] * 20 + [2] * 25
    return frames, seconds, phases


def populated_session(session_id="day1", signer_id="signer1"):
    session = empty_recording(session_id, signer_id, SIGNS)
    recorder.add_clips(session, "hello", [recorded_clip()])
    recorder.add_clips(session, "no_sign", [recorded_clip()])
    return session


def test_new_recordings_keep_only_landmarks_and_opaque_metadata(tmp_path):
    session = populated_session()
    path = session_path(tmp_path, "day1")
    np.savez(path, **session)
    loaded = load_recording(path, DYNAMIC_SIGNS)
    assert set(loaded) == {
        "pixels", "seconds", "phase", "clip", "clip_signs", "recording_version",
        "session_id", "signer_id", "requested_signs",
    }
    assert loaded["pixels"].shape == (130, 21, 3)
    assert recording_metadata(loaded) == {
        "session_id": "day1", "signer_id": "signer1", "legacy": False,
    }


@pytest.mark.parametrize("value", ["../other", "a/b", "a\\b", "..", "", "a@email.test"])
def test_identifiers_cannot_escape_the_recording_directory(value):
    with pytest.raises(ValueError):
        recording_identifier(value)


def test_recorder_refuses_to_mix_signers_or_vocabulary_when_resuming(tmp_path):
    path = session_path(tmp_path, "day1")
    np.savez(path, **populated_session())
    assert len(recorder.load_session(path, "day1", "signer1", SIGNS)["clip_signs"]) == 2
    with pytest.raises(ValueError, match="identity"):
        recorder.load_session(path, "day1", "signer2", SIGNS)
    with pytest.raises(ValueError, match="original --signs"):
        recorder.load_session(path, "day1", "signer1", ["hello"])


def test_legacy_sessions_are_readable_but_cannot_be_resumed_as_a_known_signer(tmp_path):
    session = populated_session()
    for key in ("recording_version", "session_id", "signer_id", "requested_signs"):
        del session[key]
    path = session_path(tmp_path, "day1")
    np.savez(path, **session)
    loaded = load_recording(path, DYNAMIC_SIGNS, allow_legacy=True)
    assert recording_metadata(loaded)["signer_id"] is None
    with pytest.raises(ValueError, match="Legacy"):
        recorder.load_session(path, "day1", "signer1", SIGNS)


@pytest.mark.parametrize("corruption", [
    "shape", "partial_nan", "infinity", "timestamp", "phase_order", "clip_id", "label",
    "metadata",
])
def test_corrupt_sessions_fail_before_segmentation(corruption):
    session = populated_session()
    if corruption == "shape":
        session["pixels"] = session["pixels"][:, :20]
    elif corruption == "partial_nan":
        session["pixels"][0, 0, 0] = np.nan
    elif corruption == "infinity":
        session["pixels"][0, 0, 0] = np.inf
    elif corruption == "timestamp":
        session["seconds"][1] = session["seconds"][0]
    elif corruption == "phase_order":
        session["phase"][10] = 2
    elif corruption == "clip_id":
        session["clip"][0] = 99
    elif corruption == "label":
        session["clip_signs"][0] = "unsupported"
    else:
        del session["signer_id"]
    with pytest.raises(ValueError):
        validate_recording(session, DYNAMIC_SIGNS)


def test_an_entire_missing_hand_frame_retains_its_timestamp():
    session = populated_session()
    session["pixels"][12] = np.nan
    validate_recording(session, DYNAMIC_SIGNS)
    assert len(session["pixels"]) == len(session["seconds"])


def test_unsigned_clock_regression_is_rejected():
    session = populated_session()
    session["seconds"] = np.arange(len(session["pixels"]), dtype=np.uint32)
    session["seconds"][4] = 1
    with pytest.raises(ValueError, match="Timestamps"):
        validate_recording(session, DYNAMIC_SIGNS)


def test_session_save_resumes_without_recording_twice(tmp_path, monkeypatch):
    path = session_path(tmp_path, "day1")
    starts = []
    monkeypatch.setattr(recorder, "wait_for_start", lambda *args: starts.append(args[1]) or True)
    monkeypatch.setattr(recorder, "record_sign", lambda *args: [recorded_clip()])
    recorder.record_session(None, path, SIGNS, "day1", "signer1")
    recorder.record_session(None, path, SIGNS, "day1", "signer1")
    assert starts == SIGNS
    assert set(item.suffix for item in tmp_path.iterdir()) == {".npz"}
    assert len(load_recording(path, DYNAMIC_SIGNS)["clip_signs"]) == 2


def test_recorder_cli_requires_explicit_sign_selection_before_opening_camera(monkeypatch):
    monkeypatch.setattr(sys, "argv", ["6_record_signs.py", "day1", "--signer", "signer1"])
    with pytest.raises(SystemExit) as error:
        recorder.main()
    assert error.value.code == 2


def test_interrupted_atomic_save_is_outside_training_discovery(tmp_path, monkeypatch):
    path = session_path(tmp_path, "day1")
    monkeypatch.setattr(recorder, "wait_for_start", lambda *args: True)
    monkeypatch.setattr(recorder, "record_sign", lambda *args: [recorded_clip()])

    def interrupt_replace(*args):
        raise OSError("interrupted replacement")

    monkeypatch.setattr(Path, "replace", interrupt_replace)
    with pytest.raises(OSError, match="interrupted"):
        recorder.record_session(None, path, SIGNS, "day1", "signer1")
    assert list(tmp_path.glob("session_*.npz")) == []
    assert (tmp_path / ".session_day1.pending.npz").exists()
