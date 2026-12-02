import time
from collections import Counter, deque
from dataclasses import dataclass

import cv2
import mediapipe as mp
import numpy as np
from mediapipe.tasks import python
from mediapipe.tasks.python import vision
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
STATIC_LETTERS = "ABCDEFGHIKLMNOPQRSTUVWXY"
# Bump this whenever the recipe changes, so the live app refuses models trained on the old one.
RECIPE_VERSION = 2
FEATURE_COUNT = 63
SEED = 42
# Extraction and the live app must use the same value, or they see different hands.
DETECTION_CONFIDENCE = 0.5
# Live smoothing: a letter must be this likely in a frame, then win this many recent frames.
MIN_LETTER_CONFIDENCE = 0.6
VOTE_WINDOW = 7
MIN_VOTES = 4

# Moving signs. "no_sign" covers moves that aren't words, like changing between letters.
DYNAMIC_SIGNS = [
    "hello", "thank_you", "yes", "no", "no_sign", "happy", "birthday", "more",
    # Sentence vocabulary, chosen so short demo sentences can be signed. MOTHER/FATHER and
    # APPLE/ONION differ mainly by where on the face they are signed.
    "my", "you", "me", "mother", "father", "drink", "eat", "want", "like",
    "water", "milk", "juice", "apple", "onion", "sour", "please", "good", "name",
]

# Sentence decoding: the language model breaks ties between visually similar signs.
LANGUAGE_MODEL_NAME = "HuggingFaceTB/SmolLM2-135M"
LANGUAGE_WEIGHT = 0.5  # how much English plausibility counts against camera confidence
DECODER_BEAM_WIDTH = 5  # partial sentences kept after each signed word
DECODER_TIE_MARGIN = 0.7  # log-score gap under which two sentences are both kept
MAX_DECODE_COLUMNS = 12
SENTENCE_PAUSE_SECONDS = 2.0  # a gap this long between signs starts a new sentence
MAX_CONTEXT_SENTENCES = 2  # earlier sentences kept to settle ties like MOTHER/FATHER
RECENT_ATTEMPTS = 10  # recent movements shown with their raw guesses
SEQUENCE_FRAMES = 20
FRAME_FEATURE_COUNT = FEATURE_COUNT + 2  # hand shape, plus the wrist's path
# Dynamic boundaries and rejection rules are versioned separately from static letters.
SIGN_RECIPE_VERSION = 3
SIGN_FEATURE_COUNT = SEQUENCE_FRAMES * FRAME_FEATURE_COUNT
PAIR_RECIPE_VERSION = 4
LAGGED_PAIR_RECIPE_VERSION = 5
BRIDGED_PAIR_RECIPE_VERSION = 6
PAIR_RECIPES = (PAIR_RECIPE_VERSION, LAGGED_PAIR_RECIPE_VERSION, BRIDGED_PAIR_RECIPE_VERSION)
HAND_SLOTS = ("Left", "Right")  # Detector labels on unflipped frames, not anatomical claims.
PAIR_SHAPE = (len(HAND_SLOTS), 21, 3)
# Two handshape/path vectors, two visibility flags, and the signed XY wrist separation.
PAIR_FRAME_WIDTH = 2 * FRAME_FEATURE_COUNT + 4
PAIR_FEATURE_COUNT = SEQUENCE_FRAMES * PAIR_FRAME_WIDTH
MIN_SEQUENCE_FRAMES = 2
MIN_SIGN_CLASSES = 2  # at least one supported word and no_sign
# Hand speed is measured in hand-sizes per second, so distance from the camera doesn't matter.
# Two thresholds (start high, stop low) stop the state from flickering near one value.
MOTION_START_SPEED = 0.8
MOTION_STOP_SPEED = 0.4
SPEED_SMOOTHING = 0.5  # weight of the newest frame when averaging speed
STILL_SECONDS_TO_END = 0.25
MIN_SIGN_SECONDS = 0.15  # a quick finger snap, like NO, lasts about 0.2 seconds
MAX_SIGN_SECONDS = 3.0
PRE_ROLL_FRAMES = 3  # frames kept from just before motion is noticed
MIN_SIGN_CONFIDENCE = 0.6
MIN_SIGN_MARGIN = 0.15
MAX_FRAME_GAP_SECONDS = 0.5
# Recipe 6: during a movement, the detector often drops a hand or swaps its left/right label
# for a few frames near the face or chest. Gaps up to this long are filled, not cancelled.
MAX_TRACKING_BLIP_SECONDS = 0.5
# After a sign ends, the hand often holds its final shape or rests before the next word;
# don't read that as a letter. Matching the sentence pause keeps resting hands between the
# words of one sentence out of the transcript; fingerspelling resumes once the sentence ends.
LETTERS_PAUSE_AFTER_SIGN_SECONDS = SENTENCE_PAUSE_SECONDS
NO_SIGN = "no_sign"
# Below this size, dividing by the hand's size would only amplify noise.
MIN_HAND_SIZE = 1e-6
# Training-only variation, in degrees of tilt and hand-sizes of position noise.
MAX_JITTER_DEGREES = 10
JITTER_NOISE = 0.02


def landmarks_to_pixels(landmarks, width, height):
    """Convert MediaPipe's 0-to-1 landmarks into a (21, 3) array of pixels, or None if invalid."""
    points = np.array(
        [[lm.x * width, lm.y * height, lm.z * width] for lm in landmarks],
        dtype=np.float32,
    )
    if points.shape != (21, 3) or not np.isfinite(points).all():
        return None
    return points


def normalize_pixels(points):
    """Convert (21, 3) pixel points into 63 wrist-centered, size-normalized values."""
    centered = points - points[0]
    scale = np.linalg.norm(centered[9])
    if scale < MIN_HAND_SIZE:
        return None
    return (centered / scale).flatten()


def normalize_landmarks(landmarks, width, height):
    """Convert 21 hand landmarks into 63 wrist-centered, size-normalized values."""
    points = landmarks_to_pixels(landmarks, width, height)
    if points is None:
        return None
    return normalize_pixels(points)


def mirror_features(features):
    """Return left/right mirrored copies of feature rows shaped (samples, 63)."""
    mirrored = features.reshape(-1, 21, 3).copy()
    # Coordinates are relative to the wrist, so mirroring only flips the sign of x.
    mirrored[:, :, 0] *= -1
    return mirrored.reshape(-1, 63)


def features_from_pixels(pixels):
    """Apply the recipe to saved (samples, 21, 3) pixels, dropping any degenerate hands.

    Returns the features and a True/False mask of which samples were kept.
    """
    normalized = [normalize_pixels(points) for points in pixels]
    kept = np.array([vector is not None for vector in normalized], dtype=bool)
    usable = [vector for vector in normalized if vector is not None]
    return np.asarray(usable, dtype=np.float32).reshape(-1, 63), kept


def jitter_features(features, rng):
    """Return copies with a small random tilt and position noise, for training data only.

    The tilt stays small because some letters, like H and U, differ mainly by orientation.
    """
    points = features.reshape(-1, 21, 3).copy()
    angles = np.radians(rng.uniform(-MAX_JITTER_DEGREES, MAX_JITTER_DEGREES, len(points)))
    cosines, sines = np.cos(angles)[:, None], np.sin(angles)[:, None]
    x, y = points[:, :, 0].copy(), points[:, :, 1].copy()
    points[:, :, 0] = x * cosines - y * sines
    points[:, :, 1] = x * sines + y * cosines
    points += rng.normal(0, JITTER_NOISE, points.shape)
    return points.reshape(-1, 63).astype(np.float32)


def per_letter_recall(confusion):
    """Return the fraction of each letter's samples predicted correctly."""
    return confusion.diagonal() / np.maximum(confusion.sum(axis=1), 1)


def most_confused_pairs(confusion, letters, count=10):
    """Return the largest mistakes as (actual, predicted, number of samples), biggest first."""
    mistakes = confusion.copy()
    np.fill_diagonal(mistakes, 0)
    largest = np.argsort(mistakes, axis=None)[::-1][:count]
    pairs = []
    for actual, predicted in zip(*np.unravel_index(largest, mistakes.shape), strict=True):
        if mistakes[actual, predicted] > 0:
            pairs.append((letters[actual], letters[predicted], int(mistakes[actual, predicted])))
    return pairs


def load_recorded_session(path):
    """Return a recorded session's features and integer letter labels."""
    with np.load(path) as data:
        pixels, letters = data["pixels"], data["letters"]
    features, kept = features_from_pixels(pixels)
    labels = np.array([ALPHABET.index(letter) for letter in letters[kept]])
    return features, labels


def make_training_set(parts, use_jitter):
    """Combine (features, labels) parts and add mirrored copies, plus jittered copies if asked."""
    features = np.concatenate([part[0] for part in parts])
    labels = np.concatenate([part[1] for part in parts])
    all_features = [features, mirror_features(features)]
    if use_jitter:
        rng = np.random.default_rng(SEED)
        all_features.extend(jitter_features(copy, rng) for copy in list(all_features))
    return np.concatenate(all_features), np.tile(labels, len(all_features))


def make_letter_network():
    """Return an untrained neural network, with inputs scaled to similar ranges first."""
    network = MLPClassifier(
        hidden_layer_sizes=(128, 64), early_stopping=True, max_iter=100, random_state=SEED
    )
    return make_pipeline(StandardScaler(), network)


def make_model_bundle(model):
    """Package a trained model with what the live app needs to check and use it."""
    return {
        "model": model,
        "recipe_version": RECIPE_VERSION,
        "feature_count": FEATURE_COUNT,
        "labels": [ALPHABET[int(label)] for label in model.classes_],
    }


def check_model_bundle(bundle):
    """Raise an error if a saved model wasn't trained with the current recipe."""
    if not isinstance(bundle, dict) or bundle.get("recipe_version") != RECIPE_VERSION:
        raise ValueError("This model uses an old recipe. Rerun 2_train_model.py.")
    if bundle.get("feature_count") != FEATURE_COUNT:
        raise ValueError("This model expects a different feature size. Rerun 2_train_model.py.")


def predict_top3(model, labels, landmarks, width, height):
    """Return the three most likely (letter, probability) pairs, or [] for an unusable hand."""
    features = normalize_landmarks(landmarks, width, height)
    if features is None:
        return []
    probabilities = model.predict_proba(features.reshape(1, -1))[0]
    indices = np.argsort(probabilities)[::-1][:3]
    return [(labels[index], float(probabilities[index])) for index in indices]


def confident_letter(predictions):
    """Return the top letter if the model is sure enough, otherwise None."""
    if predictions and predictions[0][1] >= MIN_LETTER_CONFIDENCE:
        return predictions[0][0]
    return None


class VoteSmoother:
    """Only reports a letter once it has won enough of the recent frames."""

    def __init__(self, window=VOTE_WINDOW, min_votes=MIN_VOTES):
        self.votes = deque(maxlen=window)
        self.min_votes = min_votes

    def update(self, letter):
        """Add this frame's letter, or None for no opinion, and return the winner or None."""
        self.votes.append(letter)
        counts = Counter(vote for vote in self.votes if vote is not None)
        if not counts:
            return None
        winner, votes = counts.most_common(1)[0]
        return winner if votes >= self.min_votes else None


def make_video_detector(model_path, num_hands=1):
    """Return a hand detector that processes frames in order on the calling thread."""
    options = vision.HandLandmarkerOptions(
        base_options=python.BaseOptions(model_asset_path=str(model_path)),
        running_mode=vision.RunningMode.VIDEO,
        num_hands=num_hands,
        min_hand_detection_confidence=DETECTION_CONFIDENCE,
    )
    return vision.HandLandmarker.create_from_options(options)


class HandReader:
    """Reads webcam frames and finds the hand in each one."""

    def __init__(self, cap, detector):
        self.cap = cap
        self.detector = detector
        self.last_timestamp = -1

    def read(self):
        """Return the next frame and its landmarks, or None for landmarks if no hand is found."""
        frame, result = self._detect()
        return frame, result.hand_landmarks[0] if result.hand_landmarks else None

    def _detect(self):
        success, frame = self.cap.read()
        if not success:
            raise RuntimeError("Could not read from the webcam.")
        # MediaPipe rejects repeated timestamps, and two frames can land in the same millisecond.
        self.last_timestamp = max(time.monotonic_ns() // 1_000_000, self.last_timestamp + 1)
        result = detect_frame(self.detector, frame, self.last_timestamp)
        return frame, result


def detect_frame(detector, frame, timestamp_ms):
    """Both capture sources send unmirrored BGR pixels through the same video detector."""
    rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
    image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
    return detector.detect_for_video(image, timestamp_ms)


@dataclass(frozen=True)
class HandPair:
    slots: tuple

    @classmethod
    def from_result(cls, result):
        slots = [None, None]
        if len(result.hand_landmarks) != len(result.handedness):
            return cls(tuple(slots))
        for hand, categories in zip(result.hand_landmarks, result.handedness, strict=True):
            label = categories[0].category_name if categories else None
            if label not in HAND_SLOTS or slots[HAND_SLOTS.index(label)] is not None:
                return cls((None, None))
            slots[HAND_SLOTS.index(label)] = hand
        return cls(tuple(slots))

    def pixels(self, width, height):
        pair = np.full(PAIR_SHAPE, np.nan, dtype=np.float32)
        for slot, hand in enumerate(self.slots):
            if hand is not None:
                points = landmarks_to_pixels(hand, width, height)
                if points is None or not usable_hand(points):
                    return np.full_like(pair, np.nan)
                pair[slot] = points
        return pair

    def __iter__(self):
        return (point for hand in self.slots if hand for point in hand)


class PairHandReader(HandReader):
    def read(self):
        frame, result = self._detect()
        return frame, HandPair.from_result(result)


def hand_size(points):
    """Return the wrist-to-middle-knuckle distance in pixels."""
    return float(np.linalg.norm(points[9] - points[0]))


def usable_hand(points):
    """Check dynamic input before calculating speed or normalizing a frame."""
    try:
        points = np.asarray(points)
    except (TypeError, ValueError):
        return False
    return (
        points.shape == (21, 3)
        and points.dtype.kind in "fiu"
        and np.isfinite(points).all()
        and np.max(np.abs(points)) <= np.finfo(np.float32).max
        and hand_size(points.astype(np.float64)) >= MIN_HAND_SIZE
    )


def sequence_features(pixels):
    """Turn one sign's (frames, 21, 3) pixels into a fixed-length vector.

    Each frame gets the 63 hand-shape numbers plus the wrist's movement since the first
    frame, measured in hand-sizes. The sign is then resampled to SEQUENCE_FRAMES frames,
    so fast and slow signers produce the same length. Returns None if unusable.
    """
    try:
        pixels = np.asarray(pixels)
    except (TypeError, ValueError):
        return None
    if pixels.ndim != 3:  # noqa: PLR2004 - frames, landmarks, coordinates
        return None
    if len(pixels) < MIN_SEQUENCE_FRAMES or not all(map(usable_hand, pixels)):
        return None
    points = np.asarray(pixels, dtype=np.float64)
    shapes = [normalize_pixels(frame) for frame in points]
    scale = float(np.median([hand_size(frame) for frame in points]))
    path = (points[:, 0, :2] - points[0, 0, :2]) / scale
    frames = np.hstack([np.stack(shapes), path])
    old_positions = np.linspace(0, 1, len(frames))
    new_positions = np.linspace(0, 1, SEQUENCE_FRAMES)
    columns = [np.interp(new_positions, old_positions, column) for column in frames.T]
    resampled = np.stack(columns, axis=1)
    if not np.isfinite(resampled).all() or np.any(np.abs(resampled) > np.finfo(np.float32).max):
        return None
    return resampled.astype(np.float32).flatten()


def mirror_sequence_features(features):
    """Return left/right mirrored copies of sequence feature rows, for training only."""
    frames = features.reshape(-1, SEQUENCE_FRAMES, FRAME_FEATURE_COUNT).copy()
    frames[:, :, 0:FEATURE_COUNT:3] *= -1  # every landmark's x
    frames[:, :, FEATURE_COUNT] *= -1  # the wrist path's x
    return frames.reshape(len(features), -1)


def pair_sequence_features(segment):
    """Keep each visible hand's shape/path plus relative XY position between the wrists."""
    points = np.asarray(segment, dtype=np.float64)
    if points.shape[1:] != PAIR_SHAPE or len(points) < MIN_SEQUENCE_FRAMES:
        return None
    blocks, present = [], []
    for hand in points.transpose(1, 0, 2, 3):
        missing = np.isnan(hand).all()
        present.append(int(not missing))
        if missing:
            blocks.append(np.zeros((SEQUENCE_FRAMES, FRAME_FEATURE_COUNT)))
        else:
            features = sequence_features(hand)
            if features is None:
                return None
            blocks.append(features.reshape(SEQUENCE_FRAMES, FRAME_FEATURE_COUNT))
    if not any(present):
        return None
    separation = np.zeros((SEQUENCE_FRAMES, 2))
    if all(present):
        scale = np.median(np.linalg.norm(points[:, :, 9] - points[:, :, 0], axis=-1))
        delta = (points[:, 1, 0, :2] - points[:, 0, 0, :2]) / scale
        positions = np.linspace(0, len(points) - 1, SEQUENCE_FRAMES)
        separation = np.column_stack([np.interp(positions, np.arange(len(points)), d)
                                      for d in delta.T])
    vector = np.column_stack([*blocks, np.tile(present, (SEQUENCE_FRAMES, 1)), separation])
    if not np.isfinite(vector).all() or np.any(np.abs(vector) > np.finfo(np.float32).max):
        return None
    return vector.astype(np.float32).ravel()


def mirror_pair_features(features):
    """Reflect each hand and exchange detector slots, including the wrist-to-wrist vector."""
    frames = features.reshape(-1, SEQUENCE_FRAMES, PAIR_FRAME_WIDTH)
    mirrored = frames.copy()
    for destination, source in ((0, 1), (1, 0)):
        start = source * FRAME_FEATURE_COUNT
        block = frames[:, :, start:start + FRAME_FEATURE_COUNT].reshape(len(frames), -1)
        start = destination * FRAME_FEATURE_COUNT
        mirrored[:, :, start:start + FRAME_FEATURE_COUNT] = (
            mirror_sequence_features(block).reshape(len(frames), SEQUENCE_FRAMES, -1)
        )
    mirrored[:, :, -4:-2] = frames[:, :, -4:-2][:, :, ::-1]
    # Swapping slots reverses both separation axes; reflecting x reverses x again.
    mirrored[:, :, -1] *= -1
    return mirrored.reshape(len(features), -1)


def check_hand_counts(bundle, labels):
    counts = bundle.get("hand_counts")
    if not isinstance(counts, dict) or set(counts) != set(labels):
        raise ValueError("Missing per-label hand counts for the paired model.")
    for values in counts.values():
        if not isinstance(values, list) or not values or not set(values) <= {1, 2}:
            raise ValueError("Invalid trained hand count.")


class MotionSegmenter:
    """Watches hand speed and hands back each complete movement as a list of frames.

    Feed it one frame at a time. It returns a (frames, 21, 3) array when a movement ends,
    and None otherwise. `moving` says whether a movement is in progress right now.
    """

    start_speed = MOTION_START_SPEED
    stop_speed = MOTION_STOP_SPEED
    rest_seconds = STILL_SECONDS_TO_END

    def __init__(self):
        self.speed = 0.0
        self.moving = False
        self.previous = None
        self.recent = deque(maxlen=PRE_ROLL_FRAMES)
        self.frames = []
        self.start_time = 0.0
        self.still_since = None
        self.frames_before_still = 0
        self.armed = False
        self.rest_since = None
        self.last_time = None
        self.last_rejection = None

    def update(self, points, now):
        """Add one frame's (21, 3) pixels, or None if no hand, taken at `now` seconds."""
        self.last_rejection = None
        if not np.isfinite(now):
            self.cancel("invalid_time")
            self.last_time = None
            return None
        if self.last_time is not None and (
            now <= self.last_time or now - self.last_time > MAX_FRAME_GAP_SECONDS
        ):
            self.cancel("interrupted")
        self.last_time = now
        if points is None:
            self.cancel("missing_hand")
            return None
        if not self._usable(points):
            self.cancel("invalid_hand")
            return None
        points = np.array(points, dtype=np.float64, copy=True)
        self._update_speed(points, now)
        if not self.moving:
            self._watch_for_start(points, now)
            return None
        self.frames.append(points)
        return self._watch_for_end(now)

    def _usable(self, points):
        return usable_hand(points)

    def _update_speed(self, points, now):
        if self.previous is not None:
            previous_points, previous_time = self.previous
            seconds = max(now - previous_time, 1e-3)
            raw_speed = self._distance(points, previous_points) / seconds
            self.speed = SPEED_SMOOTHING * raw_speed + (1 - SPEED_SMOOTHING) * self.speed
        self.previous = (points, now)

    @staticmethod
    def _distance(points, previous):
        moved = np.linalg.norm(points - previous, axis=1).mean()
        return moved / max(hand_size(points), MIN_HAND_SIZE)

    def _watch_for_start(self, points, now):
        self.recent.append(points)
        if self.speed < self.stop_speed:
            if self.rest_since is None:
                self.rest_since = now
            if now - self.rest_since >= self.rest_seconds:
                self.armed = True
        else:
            self.rest_since = None
        if self.armed and self.speed >= self.start_speed:
            self.moving = True
            self.frames = list(self.recent)
            self.start_time = now
            self.still_since = None

    def _watch_for_end(self, now):
        if now - self.start_time > MAX_SIGN_SECONDS:
            self.cancel("too_long")
            return None
        if self.speed >= self.stop_speed:
            self.still_since = None
            return None
        if self.still_since is None:
            self.still_since = now
            self.frames_before_still = len(self.frames)
        if now - self.still_since >= self.rest_seconds:
            return self._finish()
        return None

    def _finish(self):
        """End the current movement and return it, or None if it was too short to be a sign."""
        if not self.moving:
            self._reset()
            return None
        end = self.frames_before_still if self.still_since is not None else len(self.frames)
        duration = self.still_since - self.start_time
        segment = np.stack(self.frames[:end]) if end else None
        self._reset()
        if segment is None or duration < MIN_SIGN_SECONDS:
            self.last_rejection = "too_short"
            return None
        return segment

    def cancel(self, reason):
        """Discard incomplete motion; a fresh still start is required before rearming."""
        if self.moving:
            self.last_rejection = reason
        self._reset()
        self.previous = None
        self.speed = 0.0
        self.armed = False
        self.rest_since = None

    def _reset(self):
        self.moving = False
        self.frames = []
        self.recent.clear()
        self.still_since = None


class PairMotionSegmenter(MotionSegmenter):
    """Use the faster visible hand; do not stitch across a change of hand identity."""

    def _usable(self, points):
        if np.shape(points) != PAIR_SHAPE:
            return False
        visible = ~np.isnan(points).all(axis=(1, 2))
        if not visible.any() or not all(usable_hand(hand) for hand in points[visible]):
            return False
        if self.previous is not None:
            previous_visible = ~np.isnan(self.previous[0]).all(axis=(1, 2))
            if not np.array_equal(previous_visible, visible):
                self.cancel("hand_set_changed")
            elif visible.all() and self._likely_slot_swap(points, self.previous[0]):
                self.cancel("hand_identity_changed")
        return True

    @staticmethod
    def _likely_slot_swap(points, previous):
        wrists, old = points[:, 0, :2], previous[:, 0, :2]
        assigned = np.linalg.norm(wrists - old, axis=1).sum()
        exchanged = np.linalg.norm(wrists[::-1] - old, axis=1).sum()
        # Require a hand-length advantage so wrists meeting at a crossing do not alone cancel.
        return assigned - exchanged > sum(hand_size(hand) for hand in points)

    @staticmethod
    def _distance(points, previous):
        return max(MotionSegmenter._distance(hand, old)
                   for hand, old in zip(points, previous, strict=True) if np.isfinite(hand).all())


class LaggedPairSegmenter(PairMotionSegmenter):
    """Estimate velocity over a short time interval to reduce tracker jitter at rest."""

    lag_seconds = 0.12
    start_speed = 1.6
    stop_speed = 0.95
    rest_seconds = 0.30

    def __init__(self):
        super().__init__()
        self.history = deque(maxlen=64)

    def cancel(self, reason):
        super().cancel(reason)
        self.history.clear()

    def _update_speed(self, points, now):
        cutoff = now - self.lag_seconds
        while len(self.history) > 1 and self.history[1][1] <= cutoff:
            self.history.popleft()
        if self.history:
            before, started = self.history[0]
            self.speed = self._distance(points, before) / (now - started)
        self.previous = points, now
        self.history.append(self.previous)


def visible_slots(points):
    """Return one True/False per detector slot: is that hand in this paired frame?"""
    return ~np.isnan(points).all(axis=(1, 2))


def fill_tracking_gaps(segment, kept_slots):
    """Blank hands outside the movement and interpolate kept hands across short gaps.

    Straight-line filling is a guess, but a gap is at most MAX_TRACKING_BLIP_SECONDS long,
    so the guess is short. Returns None if a kept hand never appears at all.
    """
    segment = np.array(segment, dtype=np.float64, copy=True)
    frames = np.arange(len(segment))
    for slot, kept in enumerate(kept_slots):
        if not kept:
            segment[:, slot] = np.nan
            continue
        seen = np.isfinite(segment[:, slot]).all(axis=(1, 2))
        if not seen.any():
            return None
        values = segment[:, slot].reshape(len(segment), -1)
        for column in range(values.shape[1]):
            values[~seen, column] = np.interp(frames[~seen], frames[seen], values[seen, column])
        segment[:, slot] = values.reshape(len(segment), *PAIR_SHAPE[1:])
    return segment


class BridgedPairSegmenter(LaggedPairSegmenter):
    """Recipe 6: recipe 5's timing, but a started movement survives brief tracking blips.

    The hands visible when the movement starts are the movement's hands. While moving, a
    lone hand relabelled into the other slot is moved back, an extra hand is ignored, and a
    missing hand is filled in when the movement ends. A blip longer than
    MAX_TRACKING_BLIP_SECONDS still cancels. At rest, behaviour is unchanged from recipe 5.
    """

    def __init__(self):
        super().__init__()
        self.movement_slots = None
        self.blip_since = None

    def update(self, points, now):
        if not self.moving:
            return super().update(points, now)
        self.last_rejection = None
        if not np.isfinite(now) or now <= self.last_time or (
            now - self.last_time > MAX_FRAME_GAP_SECONDS
        ):
            self.cancel("interrupted")
            self.last_time = now if np.isfinite(now) else None
            return None
        self.last_time = now
        frame = self._frame_for_movement(points)
        if self._has_movement_hands(frame):
            self.blip_since = None
            self._update_speed(frame, now)
        elif self.blip_since is None:
            self.blip_since = now
        elif now - self.blip_since > MAX_TRACKING_BLIP_SECONDS:
            self.cancel("tracking_lost")
            return None
        self.frames.append(frame)
        return self._watch_for_end(now)

    def _frame_for_movement(self, points):
        """Return a paired frame holding only the movement's hands; missing ones stay NaN."""
        if points is None or np.shape(points) != PAIR_SHAPE:
            return np.full(PAIR_SHAPE, np.nan)
        frame = np.array(points, dtype=np.float64, copy=True)
        for slot, hand in enumerate(frame):
            if not usable_hand(hand):
                frame[slot] = np.nan
        seen = visible_slots(frame)
        wanted = self.movement_slots
        if wanted.sum() == 1 and seen.sum() == 1 and not (seen & wanted).any():
            frame = frame[::-1].copy()  # the same lone hand, given the other label
        frame[~wanted] = np.nan
        return frame

    def _has_movement_hands(self, frame):
        return bool(visible_slots(frame)[self.movement_slots].all())

    def _watch_for_start(self, points, now):
        super()._watch_for_start(points, now)
        if self.moving:
            self.movement_slots = visible_slots(points)
            self.blip_since = None

    def _update_speed(self, points, now):
        """Like recipe 5, but measure only hands present at both ends of the interval."""
        cutoff = now - self.lag_seconds
        while len(self.history) > 1 and self.history[1][1] <= cutoff:
            self.history.popleft()
        if self.history:
            before, started = self.history[0]
            shared = visible_slots(points) & visible_slots(before)
            if shared.any():
                moved = max(MotionSegmenter._distance(points[slot], before[slot])
                            for slot in np.flatnonzero(shared))
                self.speed = moved / (now - started)
        self.previous = points, now
        self.history.append(self.previous)

    def _finish(self):
        kept_slots = self.movement_slots
        segment = super()._finish()
        if segment is None:
            return None
        filled = fill_tracking_gaps(segment, kept_slots)
        if filled is None:
            self.last_rejection = "tracking_lost"
        return filled


def sign_segmenter(recipe):
    if recipe == BRIDGED_PAIR_RECIPE_VERSION:
        return BridgedPairSegmenter()
    if recipe == LAGGED_PAIR_RECIPE_VERSION:
        return LaggedPairSegmenter()
    return PairMotionSegmenter() if recipe == PAIR_RECIPE_VERSION else MotionSegmenter()


def check_exercise_labels(enabled, model_labels):
    if not isinstance(enabled, list) or any(
        not isinstance(label, str) or label == NO_SIGN or label not in model_labels
        for label in enabled
    ):
        raise ValueError("Exercise labels must be supported words in the sign model.")


def check_sign_bundle(bundle):
    """Raise an error if a saved sign model doesn't match the current sequence recipe."""
    if not isinstance(bundle, dict) or bundle.get("recipe_version") not in (
        SIGN_RECIPE_VERSION, *PAIR_RECIPES
    ):
        raise ValueError("This sign model uses an old recipe. Rerun 7_train_signs.py.")
    if bundle.get("sequence_frames") != SEQUENCE_FRAMES:
        raise ValueError("This sign model expects a different length. Rerun 7_train_signs.py.")
    paired = bundle["recipe_version"] in PAIR_RECIPES
    width = PAIR_FEATURE_COUNT if paired else SIGN_FEATURE_COUNT
    if bundle.get("feature_count") != width:
        raise ValueError("This sign model expects different features. Rerun 7_train_signs.py.")
    model = bundle.get("model")
    labels = bundle.get("labels", [])
    if (
        not isinstance(labels, list)
        or not all(isinstance(label, str) and label for label in labels)
        or len(set(labels)) != len(labels)
        or NO_SIGN not in labels
        or len(labels) < MIN_SIGN_CLASSES
        or list(getattr(model, "classes_", [])) != labels
        or not callable(getattr(model, "predict_proba", None))
    ):
        raise ValueError("Sign model labels must match its classes and include no_sign.")
    check_exercise_labels(bundle.get("exercise_labels", []), labels)
    if getattr(model, "n_features_in_", width) != width:
        raise ValueError("Sign model input width does not match the sequence recipe.")
    if paired:
        check_hand_counts(bundle, labels)
    expected = {"min_confidence": MIN_SIGN_CONFIDENCE, "min_margin": MIN_SIGN_MARGIN}
    if bundle.get("rejection_policy") != expected:
        raise ValueError("Sign model rejection policy differs. Rerun 7_train_signs.py.")


def sign_probabilities(bundle, segment):
    """Validate model output before treating it as a recognition decision."""
    paired = bundle.get("recipe_version") in PAIR_RECIPES
    features = pair_sequence_features(segment) if paired else sequence_features(segment)
    if features is None:
        return None
    labels = bundle["labels"]
    probabilities = np.asarray(bundle["model"].predict_proba(features.reshape(1, -1)))
    if (
        probabilities.shape != (1, len(labels))
        or not np.isfinite(probabilities).all()
        or np.any(probabilities < 0)
        or np.any(probabilities > 1)
        or not np.isclose(probabilities.sum(), 1.0)
    ):
        raise ValueError("Sign model returned invalid probabilities.")
    return probabilities[0]


def predict_sign(bundle, segment):
    """Return the most likely (sign, probability) for one movement, or None if unusable."""
    probabilities = sign_probabilities(bundle, segment)
    if probabilities is None:
        return None
    best = int(np.argmax(probabilities))
    return bundle["labels"][best], float(probabilities[best])


@dataclass(frozen=True)
class SignResult:
    status: str
    label: str | None = None
    confidence: float | None = None
    reason: str | None = None
    candidates: tuple = ()


def ranked_sign_candidates(bundle, segment, order, probabilities):
    labels = bundle["labels"]
    counts = bundle.get("hand_counts", {})
    paired = bundle.get("recipe_version") in PAIR_RECIPES
    visible = int(np.isfinite(segment[0]).all(axis=(-2, -1)).sum()) if paired else 0
    return tuple((labels[i], float(probabilities[i])) for i in order[:3]
                 if not paired or labels[i] == NO_SIGN or visible in counts[labels[i]])


def recognize_sign(bundle, segment):
    """Recognize one completed attempt; confidence never evaluates technique."""
    if bundle is None:
        return SignResult("unavailable", reason="no_model")
    try:
        probabilities = sign_probabilities(bundle, segment)
        if probabilities is None:
            return SignResult("invalid", reason="invalid_segment")
        order = np.argsort(probabilities)[::-1]
        best = int(order[0])
        chance = float(probabilities[best])
        margin = chance - float(probabilities[order[1]]) if len(order) > 1 else 0.0
        label = bundle["labels"][best]
        if bundle.get("recipe_version") in PAIR_RECIPES and label != NO_SIGN:
            visible = np.isfinite(segment[0]).all(axis=(-2, -1))
            if int(visible.sum()) not in bundle["hand_counts"][label]:
                return SignResult("uncertain", label, chance, "untrained_hand_count")
        if chance < MIN_SIGN_CONFIDENCE or margin < MIN_SIGN_MARGIN:
            candidates = ranked_sign_candidates(bundle, segment, order, probabilities)
            return SignResult("uncertain", label, chance, "ambiguous_prediction", candidates)
        status = "no_sign" if label == NO_SIGN else "recognized"
        return SignResult(status, label, chance, candidates=ranked_sign_candidates(
            bundle, segment, order, probabilities))
    except Exception as problem:
        # An optional dynamic classifier must not stop static-letter recognition.
        return SignResult("model_error", reason=str(problem))


@dataclass(frozen=True)
class CompletedAttempt:
    attempt_id: int
    recognition: SignResult


@dataclass(frozen=True)
class ExerciseVerification:
    attempt_id: int
    target: str
    outcome: str
    technique_feedback: None = None


class ExerciseVerifier:
    """Consume each completed attempt once, independently of transcript polling."""

    def __init__(self, supported_signs, after_attempt_id=0):
        if not isinstance(after_attempt_id, int) or after_attempt_id < 0:
            raise ValueError("Attempt cursor must be a nonnegative integer.")
        self.supported_signs = set(supported_signs) - {NO_SIGN}
        self.last_consumed_id = after_attempt_id

    def verify(self, target, attempt):
        if target not in self.supported_signs:
            raise ValueError("Unsupported exercise target.")
        if attempt.attempt_id <= self.last_consumed_id:
            return ExerciseVerification(attempt.attempt_id, target, "duplicate")
        self.last_consumed_id = attempt.attempt_id
        result = attempt.recognition
        outcome = result.status
        if result.status == "recognized":
            outcome = "match" if result.label == target else "mismatch"
        return ExerciseVerification(attempt.attempt_id, target, outcome)


class PhraseVerifier:
    """Verify an ordered exercise from consecutive completed, isolated word attempts."""

    def __init__(self, targets, supported_signs, after_attempt_id=0):
        self.targets = tuple(targets)
        self.verifier = ExerciseVerifier(supported_signs, after_attempt_id)
        if not self.targets or not set(self.targets) <= self.verifier.supported_signs:
            raise ValueError("Every word in a phrase must be a supported target.")
        self.position = 0

    def verify(self, attempt):
        phrase = " ".join(self.targets)
        if self.position == len(self.targets):
            return ExerciseVerification(attempt.attempt_id, phrase, "already_complete")
        if attempt.attempt_id > self.verifier.last_consumed_id + 1:
            self.position = 0  # An unseen attempt breaks the sequence.
        result = self.verifier.verify(self.targets[self.position], attempt)
        outcome = result.outcome
        if outcome == "match":
            self.position += 1
            if self.position < len(self.targets):
                outcome = "in_progress"
        elif outcome != "duplicate":
            self.position = 0
        return ExerciseVerification(attempt.attempt_id, phrase, outcome)


def display_name(sign):
    return sign.replace("_", " ").upper()


class Transcript:
    """The running text: letters join into words, and signed words are separated by spaces."""

    def __init__(self):
        self.text = ""

    def add_letter(self, letter):
        self.text += letter

    def add_word(self, word):
        self.space()
        self.text += word + " "

    def space(self):
        if self.text and not self.text.endswith(" "):
            self.text += " "

    def backspace(self):
        self.text = self.text[:-1]

    def clear(self):
        self.text = ""


class HybridRecognizer:
    """Reads letters while the hand is still and signs when it moves.

    Call update() once per frame. The latest results are in `state`, and the text in
    `transcript`. Without a sign model it still reads letters, and ignores movements.
    """

    def __init__(self, letter_bundle, sign_bundle=None):
        self.letter_bundle = letter_bundle
        self.sign_bundle = sign_bundle
        self.segmenter = sign_segmenter((sign_bundle or {}).get("recipe_version"))
        self.smoother = VoteSmoother()
        self.transcript = Transcript()
        self.last_letter = None
        self.letters_paused_until = 0.0
        self.last_sign = None
        self.last_attempt = None
        self.attempt_count = 0
        self.dynamic_error = None
        self.state = {}

    def update(self, landmarks, width, height, now):
        pair = isinstance(landmarks, HandPair)
        motion = landmarks.pixels(width, height) if pair else None
        if pair:
            visible = [hand for hand in landmarks.slots if hand]
            landmarks = visible[0] if len(visible) == 1 else None
        points = landmarks_to_pixels(landmarks, width, height) if landmarks else None
        segment = self.segmenter.update(motion if pair else points, now)
        if self.segmenter.last_rejection is not None:
            self._record_attempt(SignResult("invalid", reason=self.segmenter.last_rejection))
            self.last_sign = None
        if segment is not None:
            self._read_sign(segment, now)
        predictions = []
        if points is not None and not usable_hand(points):
            points = None
        if (
            points is None
            or self.segmenter.moving
            or self.segmenter.speed >= MOTION_STOP_SPEED
            or now < self.letters_paused_until
        ):
            self._forget_letter()
        else:
            model, letters = self.letter_bundle["model"], self.letter_bundle["labels"]
            predictions = predict_top3(model, letters, landmarks, width, height)
            self._read_letter(self.smoother.update(confident_letter(predictions)))
        observed = motion if pair and np.isfinite(motion).any() else points
        self._save_state(observed, predictions)

    def _read_letter(self, stable_letter):
        """Add a letter once when it becomes steady; the same letter again needs a pause."""
        if stable_letter and stable_letter != self.last_letter:
            self.transcript.add_letter(stable_letter)
        self.last_letter = stable_letter

    def _forget_letter(self):
        self.smoother = VoteSmoother()
        self.last_letter = None

    def reset_tracking(self):
        """Cancel tracking on camera failure while preserving the learner's transcript."""
        was_moving = self.segmenter.moving
        self.segmenter.cancel("camera_disconnected")
        if was_moving:
            self._record_attempt(SignResult("invalid", reason="camera_disconnected"))
        self.segmenter.last_time = None
        self._forget_letter()
        self.last_sign = None
        self._save_state(None, [])

    def _record_attempt(self, result):
        self.attempt_count += 1
        self.last_attempt = CompletedAttempt(self.attempt_count, result)

    def _read_sign(self, segment, now):
        self.letters_paused_until = now + LETTERS_PAUSE_AFTER_SIGN_SECONDS
        result = recognize_sign(self.sign_bundle, segment)
        self._record_attempt(result)
        self.dynamic_error = result.reason if result.status == "model_error" else None
        self.last_sign = (
            (result.label, result.confidence) if result.label is not None else None
        )
        if result.status == "recognized":
            self.transcript.add_word(display_name(result.label))

    def _save_state(self, points, predictions):
        if points is None:
            mode = "no_hand"
        elif self.segmenter.moving:
            mode = "moving"
        else:
            mode = "letter"
        self.state = {
            "mode": mode,
            "text": self.transcript.text,
            "letter": self.last_letter,
            "guesses": [{"label": label, "chance": chance} for label, chance in predictions],
            "last_sign": None,
            "speed": round(float(self.segmenter.speed), 2),  # plain float, so JSON can send it
            "signs_enabled": self.sign_bundle is not None,
        }
        if self.last_sign is not None:
            sign, chance = self.last_sign
            self.state["last_sign"] = {"label": display_name(sign), "chance": chance}
