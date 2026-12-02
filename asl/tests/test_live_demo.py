"""Exercise live state and camera recovery without opening hardware or a server."""

import contextlib
import pickle
from types import SimpleNamespace

import numpy as np
import pytest
from asl import live_demo
from asl.asl_core import Transcript


class FakeRecognizer:
    def __init__(self):
        self.transcript = Transcript()
        self.sign_bundle = None
        self.state = {}
        self.dynamic_error = None
        self.resets = 0
        self.updates = []

    def update(self, landmarks, width, height, now):
        self.updates.append((landmarks, width, height, now))

    def reset_tracking(self):
        self.resets += 1
        self.state = {}


class FakeCapture:
    def __init__(self, opened=True):
        self.opened = opened
        self.released = False

    def set(self, key, value):
        pass

    def isOpened(self):
        return self.opened

    def release(self):
        self.released = True


class RetryEvent:
    """Stop after a bounded number of mocked retries without sleeping."""

    def __init__(self, retries):
        self.retries = retries
        self.waits = []
        self.stopped = False

    def is_set(self):
        return self.stopped

    def set(self):
        self.stopped = True

    def wait(self, seconds):
        self.waits.append(seconds)
        if len(self.waits) >= self.retries:
            self.set()
        return self.stopped


@pytest.fixture
def demo():
    return live_demo.LiveDemo(FakeRecognizer())


def test_snapshot_preserves_existing_contract_and_reads_text_immediately(demo):
    demo.recognizer.transcript.add_letter("A")
    assert demo.edit_text("space")
    state = demo.snapshot()
    assert set(state) == {
        "mode", "letter", "speed", "guesses", "last_sign", "signs_enabled", "text", "error"
    }
    assert state["text"] == "A "
    assert state["mode"] == "no_hand"
    assert state["last_sign"] is None
    assert state["signs_enabled"] is False
    assert state["error"] is None
    assert demo.edit_text("backspace")
    assert demo.snapshot()["text"] == "A"
    assert not demo.edit_text("unknown")
    assert demo.edit_text("clear")
    assert demo.snapshot()["text"] == ""


def test_disconnect_clears_stale_detection_and_preview_but_preserves_text(demo):
    demo.recognizer.state = {"letter": "A", "last_sign": {"label": "HELLO"}}
    demo.recognizer.transcript.add_letter("A")
    demo.jpeg = b"old frame"
    demo._set_error(live_demo.CAMERA_LOST_MESSAGE)
    assert demo.latest_jpeg() is None
    assert demo.recognizer.resets == 1
    assert demo.snapshot()["letter"] is None
    assert demo.snapshot()["last_sign"] is None
    assert demo.snapshot()["text"] == "A"


def test_frame_recovery_clears_camera_error_and_publishes_jpeg(demo, monkeypatch):
    demo._set_error(live_demo.CAMERA_LOST_MESSAGE)
    monkeypatch.setattr(live_demo, "mirrored_preview", lambda frame, landmarks: frame)
    monkeypatch.setattr(
        live_demo.cv2, "imencode", lambda *args: (True, np.array([1, 2, 3], dtype=np.uint8))
    )
    demo._process_frame(np.zeros((12, 20, 3), dtype=np.uint8), None)
    assert demo.latest_jpeg() == b"\x01\x02\x03"
    assert demo.snapshot()["error"] is None
    assert demo.recognizer.updates[0][:3] == (None, 20, 12)


def test_failed_preview_encoding_does_not_publish_invalid_bytes(demo, monkeypatch):
    monkeypatch.setattr(live_demo.cv2, "imencode", lambda *args: (False, None))
    with pytest.raises(RuntimeError, match="encode"):
        demo._process_frame(np.zeros((12, 20, 3), dtype=np.uint8), None)
    assert demo.latest_jpeg() is None


def test_camera_open_failure_retries_and_releases_each_capture(demo, monkeypatch):
    captures = []

    def capture(index):
        item = FakeCapture(opened=False)
        captures.append(item)
        return item

    demo.stopping = RetryEvent(retries=2)
    monkeypatch.setattr(live_demo.cv2, "VideoCapture", capture)
    monkeypatch.setattr(live_demo, "make_video_detector", lambda path: contextlib.nullcontext())
    demo.run_camera()
    assert len(captures) == 2
    assert all(item.released for item in captures)
    assert demo.stopping.waits == [live_demo.CAMERA_RETRY_SECONDS] * 2
    assert demo.snapshot()["error"] == live_demo.CAMERA_LOST_MESSAGE


def test_camera_read_failure_reconnects_then_honors_shutdown(demo, monkeypatch):
    captures = [FakeCapture(), FakeCapture()]
    readers = iter([iter([RuntimeError("camera lost")]), iter([(None, None)])])

    class Reader:
        def __init__(self, cap, detector):
            self.frames = next(readers)

        def read(self):
            result = next(self.frames)
            if isinstance(result, Exception):
                raise result
            return result

    capture_iter = iter(captures)
    demo.stopping = RetryEvent(retries=10)
    monkeypatch.setattr(live_demo.cv2, "VideoCapture", lambda index: next(capture_iter))
    monkeypatch.setattr(live_demo, "HandReader", Reader)
    monkeypatch.setattr(live_demo, "make_video_detector", lambda path: contextlib.nullcontext())
    monkeypatch.setattr(demo, "_process_frame", lambda *args: demo.stopping.set())
    demo.run_camera()
    assert all(item.released for item in captures)
    assert len(demo.stopping.waits) == 1
    assert demo.recognizer.resets == 1


def test_detector_failure_is_reported_without_opening_camera(demo, monkeypatch):
    def detector(path):
        raise ValueError("invalid detector")

    monkeypatch.setattr(live_demo, "make_video_detector", detector)
    demo.run_camera()
    assert demo.snapshot()["error"] == "invalid detector"


def test_stopped_demo_does_not_initialize_hardware(demo, monkeypatch):
    def detector(path):
        pytest.fail("Stopped demo initialized a detector")

    demo.stopping.set()
    monkeypatch.setattr(live_demo, "make_video_detector", detector)
    demo.run_camera()


def test_dynamic_error_uses_existing_error_field(demo):
    demo.model_error = "Model unavailable."
    demo.recognizer.dynamic_error = "Invalid probabilities."
    assert demo.snapshot()["error"] == "Model unavailable. Invalid probabilities."


def test_load_bundle_validates_loaded_object(tmp_path):
    path = tmp_path / "model.p"
    with path.open("wb") as file:
        pickle.dump({"recipe": 2}, file)
    seen = []
    assert live_demo.load_bundle(path, seen.append) == {"recipe": 2}
    assert seen == [{"recipe": 2}]


@pytest.mark.parametrize("problem", [ValueError("bad recipe"), pickle.UnpicklingError("bad file")])
def test_bad_sign_bundle_preserves_static_recognizer(tmp_path, monkeypatch, problem):
    sign_path = tmp_path / "sign.p"
    sign_path.touch()
    monkeypatch.setattr(live_demo, "SIGN_MODEL", sign_path)
    letter_bundle = {"model": object(), "labels": ["A"]}

    def load(path, check):
        if path == live_demo.LETTER_MODEL:
            return letter_bundle
        raise problem

    monkeypatch.setattr(live_demo, "load_bundle", load)
    result = live_demo.create_demo()
    assert result.recognizer.letter_bundle is letter_bundle
    assert result.recognizer.sign_bundle is None
    assert result.snapshot()["signs_enabled"] is False
    assert "Dynamic recognition unavailable" in result.snapshot()["error"]


def test_missing_sign_bundle_preserves_normal_static_only_mode(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(live_demo, "SIGN_MODEL", tmp_path / "missing.p")
    monkeypatch.setattr(live_demo, "LOCAL_SIGN_MODEL", tmp_path / "missing_local.p")
    monkeypatch.setattr(live_demo, "load_bundle", lambda path, check: {})
    result = live_demo.create_demo()
    assert result.recognizer.sign_bundle is None
    assert result.snapshot()["error"] is None
    assert "only letters" in capsys.readouterr().out


def test_a_local_sign_model_is_preferred_over_the_shared_one(tmp_path, monkeypatch):
    shared, local = tmp_path / "shared.p", tmp_path / "local.p"
    shared.touch()
    monkeypatch.setattr(live_demo, "SIGN_MODEL", shared)
    monkeypatch.setattr(live_demo, "LOCAL_SIGN_MODEL", local)
    assert live_demo.chosen_sign_model() == shared
    local.touch()
    assert live_demo.chosen_sign_model() == local


def test_static_bundle_failure_still_reaches_unified_backend(monkeypatch):
    def load(path, check):
        raise ValueError("static model invalid")

    monkeypatch.setattr(live_demo, "load_bundle", load)
    with pytest.raises(ValueError, match="static model invalid"):
        live_demo.create_demo()


def test_preview_is_mirrored_without_modifying_model_frame():
    frame = np.zeros((4, 6, 3), dtype=np.uint8)
    frame[:, 0] = 255
    landmarks = [SimpleNamespace(x=0.5, y=0.5)]
    original = frame.copy()
    preview = live_demo.mirrored_preview(frame, landmarks)
    assert np.array_equal(frame, original)
    assert preview.shape == frame.shape
