from types import SimpleNamespace

import numpy as np
import pytest
from test_paired_words import clip
from test_sign_recording import recorder
from test_sign_training import trainer


def test_ready_waits_for_stable_requested_hand_count(monkeypatch):
    pair = clip()[0][0]
    one = pair.copy()
    one[0] = np.nan
    frames = iter([one] * 20 + [pair] * 30)
    stamps = iter(np.arange(50) / 20)
    reader = SimpleNamespace(read=lambda: (
        np.zeros((2, 2)), SimpleNamespace(pixels=lambda w, h: next(frames))
    ))
    monkeypatch.setattr(recorder, "time", SimpleNamespace(monotonic=lambda: next(stamps)))
    monkeypatch.setattr(recorder, "show_frame", lambda *args: 0)
    ready, tracker = recorder.ready_frames(reader, "happy", True)
    assert tracker.armed
    assert ready[0][1] >= 1 and ready[-1][1] - ready[0][1] >= recorder.READY_SECONDS
    assert all(np.isfinite(points).all() for points, _ in ready)


def test_feedback_uses_training_rules_and_does_not_grade_a_sign():
    paired, times, phases = clip()
    phases = np.array(phases)
    assert recorder.training_feedback("happy", (paired, times, phases), True) is None
    one, _, _ = clip(False)
    assert "both" in recorder.training_feedback("happy", (one, times, phases), True)
    assert recorder.training_feedback("no_sign", (one, times, phases), False) is None
    assert recorder.training_feedback("no_sign", (one * np.nan, times, phases), False)


def test_guided_prompt_captures_a_trainable_clip_after_framing(monkeypatch):
    poses = clip()[0]
    now = [0.0]
    messages = []

    def read():
        now[0] += 1 / 30
        # Enter the camera view, wait for the cue, move, then hold the ending.
        index = min(len(poses) - 1, max(0, round((now[0] - 1.1) * 30) + 20))
        points = poses[index] if now[0] > 0.2 else np.full_like(poses[0], np.nan)
        hands = SimpleNamespace(pixels=lambda w, h: points)
        return np.zeros((4, 4)), hands

    def show(frame, hands, lines, color):
        messages.append(lines)
        return 0

    monkeypatch.setattr(recorder, "time", SimpleNamespace(monotonic=lambda: now[0]))
    monkeypatch.setattr(recorder, "show_frame", show)
    capture = recorder.guided_clip(SimpleNamespace(read=read), "happy", True, "happy")
    assert all(np.isfinite(capture[0]).ravel())
    assert set(capture[2]) == {0, 1, 2}
    assert any("Tracking movement" in lines for lines in messages)
    assert recorder.training_feedback("happy", capture, True) is None


def test_failed_then_usable_then_quit_checkpoints_only_usable_clips(tmp_path, monkeypatch):
    path = tmp_path / "session_pilot.npz"
    signs = ["happy"]
    session = recorder.load_session(path, "pilot", "s1", signs, True, True, signs)
    reader = SimpleNamespace(read=lambda: (None, None))
    captures = iter([clip(False), clip()])
    keys = iter([recorder.KEY_START, recorder.KEY_START, recorder.KEY_QUIT])
    monkeypatch.setattr(recorder, "show_frame", lambda *args: next(keys))
    monkeypatch.setattr(recorder, "guided_clip", lambda *args: next(captures))
    recorder.guided_session(reader, path, session, signs, signs)
    resumed = recorder.load_session(path, "pilot", "s1", signs, True, True, signs)
    assert resumed["clip_signs"].tolist() == signs
    with pytest.raises(ValueError, match="guided settings"):
        recorder.load_session(path, "pilot", "s1", signs, True)
    with pytest.raises(ValueError, match="guided settings"):
        recorder.load_session(path, "pilot", "s1", signs, True, True, [])
    training = trainer.load_session(tmp_path, "pilot", signs)
    assert trainer.training_examples(training["clips"], signs, signs)[1].tolist() == signs
    ordinary = {"metadata": {"signer_id": "other"}}
    sessions = {"pilot": training, "test": ordinary}
    assert trainer.select_split(sessions, ["pilot"], ["test"], None)[0] == ["pilot"]
    with pytest.raises(ValueError, match="held-out"):
        trainer.select_split(sessions, None, None, ["s1"])
