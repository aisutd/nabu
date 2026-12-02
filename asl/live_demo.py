"""Camera capture and shared state for the ASL demo."""

import pickle
import threading
import time
from pathlib import Path

import cv2

from .asl_core import (
    PAIR_RECIPES,
    HandReader,
    HybridRecognizer,
    PairHandReader,
    check_model_bundle,
    check_sign_bundle,
    make_video_detector,
)
from .sentence_decoder import SentenceBuilder
from .word_exercises import WordExercises

BASE_DIR = Path(__file__).resolve().parent
PAGE = BASE_DIR / "demo_web" / "index.html"
LETTER_MODEL = BASE_DIR / "asl_static_model.p"
SIGN_MODEL = BASE_DIR / "asl_sign_model.p"
LOCAL_SIGN_MODEL = BASE_DIR / "asl_sign_model_local.p"
JPEG_QUALITY = 75
STREAM_FRAME_SECONDS = 1 / 30
DOT_COLOR = (59, 72, 217)  # the page's jam red, in OpenCV's blue-green-red order
CAMERA_RETRY_SECONDS = 2.0
CAMERA_LOST_MESSAGE = "Camera disconnected. Reconnecting..."


def load_bundle(path, check):
    # Load only a model file you created or otherwise trust.
    with open(path, "rb") as file:
        bundle = pickle.load(file)
    check(bundle)
    return bundle


def mirrored_preview(frame, landmarks):
    """Flip for a mirror-like view and draw the hand. The models saw the unflipped frame."""
    preview = cv2.flip(frame, 1)
    height, width = preview.shape[:2]
    for landmark in landmarks or []:
        x = int(round((1 - landmark.x) * (width - 1)))
        y = int(round(landmark.y * (height - 1)))
        cv2.circle(preview, (x, y), 5, DOT_COLOR, -1)
    return preview


class LiveDemo:
    """Runs the camera on one background thread and shares the latest results.

    The lock makes sure a web request never reads results while the camera thread is
    halfway through writing them.
    """

    def __init__(self, recognizer, model_error=None):
        self.recognizer = recognizer
        self.exercises = WordExercises()
        self.sentence = SentenceBuilder()
        self.lock = threading.Lock()
        self.jpeg = None
        self.error = None
        self.model_error = model_error
        self.browser = False
        self.last_frame_at = None
        self.stopping = threading.Event()
        self.paired = (recognizer.sign_bundle or {}).get("recipe_version") in PAIR_RECIPES

    def run_camera(self):
        """Reconnect on camera loss; shutdown interrupts the retry delay."""
        if self.stopping.is_set():
            return
        try:
            path = BASE_DIR / "hand_landmarker.task"
            options = {"num_hands": 2} if self.paired else {}
            with make_video_detector(path, **options) as detector:
                while not self.stopping.is_set():
                    self._stream_until_camera_stops(detector)
                    if not self.stopping.is_set():
                        self._set_error(CAMERA_LOST_MESSAGE)
                        self.stopping.wait(CAMERA_RETRY_SECONDS)
        except Exception as problem:  # Shown on the page instead of failing silently.
            self._set_error(str(problem))

    def _stream_until_camera_stops(self, detector):
        cap = cv2.VideoCapture(0)
        try:
            cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
            if not cap.isOpened():
                return
            reader = PairHandReader(cap, detector) if self.paired else HandReader(cap, detector)
            while not self.stopping.is_set():
                try:
                    frame, landmarks = reader.read()
                except RuntimeError:
                    return
                self._process_frame(frame, landmarks)
        finally:
            cap.release()

    def _set_error(self, message):
        with self.lock:
            self.error = message
            self.jpeg = None
            self.last_frame_at = None
            # A reconnect must not join two incomplete movements into one attempt.
            self.recognizer.reset_tracking()
            if self.exercises.active and self.exercises.active.spelling:
                self.exercises.active.spelling.release()

    def _process_frame(self, frame, landmarks):
        height, width = frame.shape[:2]
        success, encoded = cv2.imencode(
            ".jpg", mirrored_preview(frame, landmarks), [cv2.IMWRITE_JPEG_QUALITY, JPEG_QUALITY]
        )
        if not success:
            raise RuntimeError("Could not encode the camera preview.")
        self.observe(landmarks, width, height, encoded.tobytes())

    def observe(self, landmarks, width, height, jpeg=None):
        with self.lock:
            now = time.monotonic()
            self.recognizer.update(landmarks, width, height, now)
            self.sentence.observe(getattr(self.recognizer, "last_attempt", None), now)
            if self.exercises.active is not None:
                self.exercises.observe(self.recognizer.last_attempt)
                if self.exercises.active and self.exercises.active.spelling:
                    self.exercises.observe_letters(self.recognizer.state)
            self.jpeg = jpeg
            self.last_frame_at = time.monotonic()
            self.error = None

    def snapshot(self):
        with self.lock:
            # Read the text live, so a button click shows up before the next camera frame.
            text = self.recognizer.transcript.text
            state = {
                "mode": "no_hand",
                "letter": None,
                "speed": 0.0,
                "guesses": [],
                "last_sign": None,
                "signs_enabled": self.recognizer.sign_bundle is not None,
            }
            errors = [self.error, self.model_error, self.recognizer.dynamic_error]
            error = " ".join(message for message in errors if message) or None
            state.update(self.recognizer.state, text=text, error=error)
            return state

    def latest_jpeg(self):
        with self.lock:
            return self.jpeg

    def edit_text(self, command):
        actions = {
            "space": self.recognizer.transcript.space,
            "backspace": self.recognizer.transcript.backspace,
            "clear": self.recognizer.transcript.clear,
        }
        if command not in actions:
            return False
        with self.lock:
            actions[command]()
        return True


def chosen_sign_model():
    """A machine's own model wins over the shared one.

    Models trained on licensed datasets must not be shared, so they stay in an ignored
    local file instead of replacing the committed model.
    """
    return LOCAL_SIGN_MODEL if LOCAL_SIGN_MODEL.exists() else SIGN_MODEL


def create_demo():
    letter_bundle = load_bundle(LETTER_MODEL, check_model_bundle)
    sign_bundle = None
    model_error = None
    sign_model = chosen_sign_model()
    if sign_model.exists():
        try:
            sign_bundle = load_bundle(sign_model, check_sign_bundle)
            print(f"Sign model: {sign_model.name} ({len(sign_bundle.get('labels', ()))} labels)")
        except Exception as problem:
            model_error = f"Dynamic recognition unavailable: {problem}"
    else:
        print("No sign model yet; only letters are recognized. Run 7_train_signs.py.")
    return LiveDemo(HybridRecognizer(letter_bundle, sign_bundle), model_error=model_error)
