import pickle
from pathlib import Path

import numpy as np
import pytest
from test_hybrid import FixedModel, letter_bundle, rest_sign_rest, run, sign_bundle
from test_sign_motion import FPS, fake_hand, feed, still, sweep

from asl_core import (
    MIN_SIGN_CONFIDENCE,
    MIN_SIGN_MARGIN,
    NO_SIGN,
    SEQUENCE_FRAMES,
    SIGN_FEATURE_COUNT,
    SIGN_RECIPE_VERSION,
    CompletedAttempt,
    ExerciseVerifier,
    HybridRecognizer,
    MotionSegmenter,
    SignResult,
    check_model_bundle,
    check_sign_bundle,
    normalize_pixels,
    recognize_sign,
    sequence_features,
)


class BrokenModel:
    def predict_proba(self, features):
        raise RuntimeError("test classifier failure")


def valid_bundle():
    bundle = sign_bundle("hello")
    bundle["model"].classes_ = np.array(bundle["labels"])
    bundle.update(
        recipe_version=SIGN_RECIPE_VERSION,
        feature_count=SIGN_FEATURE_COUNT,
        sequence_frames=SEQUENCE_FRAMES,
        rejection_policy={"min_confidence": MIN_SIGN_CONFIDENCE, "min_margin": MIN_SIGN_MARGIN},
    )
    return bundle


@pytest.mark.parametrize("kind", ["nan", "inf", "degenerate", "shape"])
def test_bad_dynamic_features_are_rejected(kind):
    pixels = np.stack(sweep(10))
    if kind == "nan":
        pixels[3, 0, 0] = np.nan
    elif kind == "inf":
        pixels[3, 9, 1] = np.inf
    elif kind == "degenerate":
        pixels[3] = 0
    else:
        pixels = pixels[:, :20]
    assert sequence_features(pixels) is None


@pytest.mark.parametrize("pixels", [
    [[1], [1, 2]], np.ones((3, 21, 3), dtype=complex),
    np.full((3, 21, 3), 1e100), np.full((3, 21, 3), "a"),
])
def test_nonreal_ragged_or_overflowing_pixels_are_unusable(pixels):
    assert sequence_features(pixels) is None


@pytest.mark.parametrize("bad", [[np.nan, 0.1], [np.inf, 0], [-0.1, 1.1], [0.7, 0.7]])
def test_malformed_probabilities_never_accept(bad):
    bundle = {"labels": ["hello", NO_SIGN], "model": FixedModel(bad)}
    assert recognize_sign(bundle, np.stack(sweep(10))).status == "model_error"


@pytest.mark.parametrize("probabilities", [[[0.9]], [[0.9, 0.1], [0.9, 0.1]]])
def test_wrong_model_output_dimensions_never_accept(probabilities):
    bundle = sign_bundle("hello")
    bundle["model"].probabilities = np.array(probabilities)
    assert recognize_sign(bundle, np.stack(sweep(10))).status == "model_error"


def test_internal_recognition_distinguishes_negative_uncertain_and_missing_model():
    pixels = np.stack(sweep(10))
    assert recognize_sign(sign_bundle(NO_SIGN), pixels).status == "no_sign"
    assert recognize_sign(sign_bundle("hello", 0.5), pixels).status == "uncertain"
    assert recognize_sign(None, pixels).status == "unavailable"
    assert recognize_sign(sign_bundle("hello"), []).status == "invalid"


def test_bundle_validation_keeps_static_version_independent():
    bundle = valid_bundle()
    check_sign_bundle(bundle)
    bundle["recipe_version"] = 2
    with pytest.raises(ValueError, match="old recipe"):
        check_sign_bundle(bundle)


@pytest.mark.parametrize("field,value", [
    ("labels", [NO_SIGN, "hello"]),
    ("labels", ["hello", "hello"]),
    ("feature_count", 63),
    ("rejection_policy", {}),
    ("model", BrokenModel()),
])
def test_sign_bundle_rejects_incompatible_metadata(field, value):
    bundle = valid_bundle()
    bundle[field] = value
    with pytest.raises(ValueError):
        check_sign_bundle(bundle)


def test_timeout_does_not_split_continuous_movement_into_words():
    segmenter = MotionSegmenter()
    frames = still(20) + sweep(300) + still(30, x=300 + 15 * 299)
    assert feed(segmenter, frames) == []
    assert not segmenter.moving
    # A deliberate new attempt after a quiet end can be recognized.
    assert len(feed(segmenter, sweep(20, start_x=300 + 15 * 299)
                    + still(30, x=300 + 15 * 318), start=len(frames) / FPS)) == 1


@pytest.mark.parametrize("interruption", [None, np.full((21, 3), np.nan)])
def test_incomplete_hand_tracking_never_completes_an_attempt(interruption):
    segmenter = MotionSegmenter()
    frames = still(20) + sweep(12) + [interruption] + sweep(20, start_x=500)
    frames += still(30, x=500 + 15 * 19)
    assert feed(segmenter, frames) == []


@pytest.mark.parametrize("now", [0.0, 5.0, np.nan])
def test_bad_frame_time_cancels_motion(now):
    segmenter = MotionSegmenter()
    feed(segmenter, still(20) + sweep(12))
    assert segmenter.moving
    assert segmenter.update(fake_hand(x=500), now) is None
    assert not segmenter.moving
    assert segmenter.last_rejection in {"interrupted", "invalid_time"}


def test_model_exception_leaves_letters_usable_and_reports_internal_failure():
    bundle = sign_bundle("hello")
    bundle["model"] = BrokenModel()
    recognizer = HybridRecognizer(letter_bundle(), bundle)
    resting_after_sign = still(40, x=300.0 + 15 * 19)
    run(recognizer, rest_sign_rest())
    assert recognizer.last_attempt.recognition.status == "model_error"
    assert recognizer.dynamic_error == "test classifier failure"
    assert "HELLO" not in recognizer.transcript.text
    # A rest shorter than the sentence pause is a gap between words, not a letter.
    assert recognizer.state["letter"] is None
    run(recognizer, resting_after_sign, start=90 / FPS)
    assert recognizer.state["letter"] == "A"


def test_repeated_camera_failures_do_not_create_duplicate_attempts():
    recognizer = HybridRecognizer(letter_bundle(), sign_bundle("hello"))
    run(recognizer, still(20) + sweep(12))
    recognizer.reset_tracking()
    assert recognizer.last_attempt.recognition.status == "invalid"
    recognizer.reset_tracking()
    recognizer.reset_tracking()
    assert recognizer.attempt_count == 1
    assert recognizer.state["mode"] == "no_hand"


def test_each_completed_movement_produces_one_distinct_attempt():
    recognizer = HybridRecognizer(letter_bundle(), sign_bundle("hello"))
    frames = rest_sign_rest()
    run(recognizer, frames)
    assert recognizer.attempt_count == 1
    assert recognizer.transcript.text.count("HELLO") == 1
    verifier = ExerciseVerifier(["hello"])
    attempt = recognizer.last_attempt
    assert verifier.verify("hello", attempt).outcome == "match"
    assert verifier.verify("hello", attempt).outcome == "duplicate"
    run(recognizer, [None] * 10 + frames, start=len(frames) / FPS)
    assert recognizer.attempt_count == 2
    assert verifier.verify("hello", recognizer.last_attempt).outcome == "match"


@pytest.mark.parametrize("status,expected", [
    ("recognized", "mismatch"), ("uncertain", "uncertain"), ("no_sign", "no_sign"),
    ("invalid", "invalid"), ("model_error", "model_error"), ("unavailable", "unavailable"),
])
def test_exercise_match_is_separate_from_technique(status, expected):
    attempt = CompletedAttempt(1, SignResult(status, "yes", 0.99))
    result = ExerciseVerifier(["hello", "yes"]).verify("hello", attempt)
    assert result.outcome == expected
    assert result.technique_feedback is None


def test_unsupported_target_is_not_consumed():
    verifier = ExerciseVerifier(["hello"])
    attempt = CompletedAttempt(1, SignResult("recognized", "hello", 0.99))
    with pytest.raises(ValueError, match="Unsupported"):
        verifier.verify("birthday", attempt)
    assert verifier.verify("hello", attempt).outcome == "match"


def test_exercise_cursor_rejects_attempts_from_before_the_exercise_started():
    verifier = ExerciseVerifier(["hello"], after_attempt_id=4)
    previous = CompletedAttempt(4, SignResult("recognized", "hello", 0.99))
    current = CompletedAttempt(5, previous.recognition)
    assert verifier.verify("hello", previous).outcome == "duplicate"
    assert verifier.verify("hello", current).outcome == "match"


@pytest.mark.parametrize("cursor", [-1, 0.5, "1"])
def test_exercise_cursor_must_be_a_valid_attempt_id(cursor):
    with pytest.raises(ValueError, match="cursor"):
        ExerciseVerifier(["hello"], after_attempt_id=cursor)


def test_bundled_static_model_still_predicts_with_unchanged_recipe():
    path = Path(__file__).resolve().parents[1] / "asl_static_model.p"
    with path.open("rb") as stream:
        bundle = pickle.load(stream)
    check_model_bundle(bundle)
    features = normalize_pixels(fake_hand()).reshape(1, -1)
    probabilities = bundle["model"].predict_proba(features)
    assert probabilities.shape == (1, len(bundle["labels"]))
    assert np.isfinite(probabilities).all()
    assert probabilities.sum() == pytest.approx(1)
