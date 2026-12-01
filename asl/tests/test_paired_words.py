import json
import sys
from types import SimpleNamespace

import numpy as np
import pytest
from asl import live_demo
from test_hybrid import HEIGHT, WIDTH, FixedModel, as_landmarks, letter_bundle
from test_sign_motion import fake_hand
from test_sign_recording import recorded_clip, recorder
from test_sign_training import trainer

from asl_core import (
    DYNAMIC_SIGNS,
    NO_SIGN,
    PAIR_FEATURE_COUNT,
    PAIR_RECIPE_VERSION,
    CompletedAttempt,
    HandPair,
    HybridRecognizer,
    PhraseVerifier,
    SignResult,
    mirror_pair_features,
    pair_sequence_features,
    recognize_sign,
)
from sign_recordings import empty_recording, load_recording


def clip(both=True):
    moving, seconds, phases = recorded_clip()
    other = np.stack([fake_hand(x=120)] * len(moving))
    if not both:
        other[:] = np.nan
    return np.stack([other, moving], axis=1), seconds, phases


def word_bundle():
    model = FixedModel([0.99, 0.01])
    model.classes_ = ["more", NO_SIGN]
    return trainer.make_bundle(model, ["day1"], model.classes_, {"more": [2], NO_SIGN: [1, 2]})


def detection(hands, labels):
    return SimpleNamespace(hand_landmarks=hands, handedness=[
        [SimpleNamespace(category_name=label)] for label in labels
    ])


def test_reordered_detections_keep_slots_and_ambiguous_identity_is_rejected():
    left, right = as_landmarks(fake_hand()), as_landmarks(fake_hand(x=120))
    first = HandPair.from_result(detection([left, right], ["Left", "Right"]))
    second = HandPair.from_result(detection([right, left], ["Right", "Left"]))
    np.testing.assert_array_equal(first.pixels(WIDTH, HEIGHT), second.pixels(WIDTH, HEIGHT))
    bad = HandPair.from_result(detection([left, right], ["Left", "Left"]))
    assert np.isnan(bad.pixels(WIDTH, HEIGHT)).all()


@pytest.mark.parametrize("both", [True, False])
def test_pair_mirroring_matches_reflected_pixels_with_exchanged_slots(both):
    pixels = clip(both)[0]
    features = pair_sequence_features(pixels)
    raw_mirror = pixels[:, ::-1].copy()
    raw_mirror[..., 0] = WIDTH - raw_mirror[..., 0]
    assert features.shape == (PAIR_FEATURE_COUNT,)
    assert mirror_pair_features(features[None])[0] == pytest.approx(
        pair_sequence_features(raw_mirror), abs=1e-5
    )
    assert pair_sequence_features(pixels * 1.5 + 60) == pytest.approx(features, abs=1e-5)
    if both:
        pixels[:, 1, :, 1] += 50
        assert not np.allclose(features, pair_sequence_features(pixels))


@pytest.mark.parametrize("interrupt", ["lost_hand", "slot_swap"])
def test_hand_discontinuity_cancels_the_joint_attempt(interrupt):
    pixels, seconds, phases = clip()
    if interrupt == "lost_hand":
        pixels[32:, 0] = np.nan
    else:
        pixels[32:] = pixels[32:, ::-1].copy()
    segments, _, rejected = trainer.segment_clip(pixels, seconds, np.array(phases))
    assert segments == []
    assert len(rejected) == 1


def test_replay_live_and_trainer_share_one_completed_word():
    pixels, seconds, phases = clip()
    segments, eligible, rejected = trainer.segment_clip(pixels, seconds, np.array(phases))
    assert eligible == [True] and not rejected
    recognizer = HybridRecognizer(letter_bundle(), word_bundle())
    for pair, now in zip(pixels, seconds, strict=True):
        recognizer.update(HandPair(tuple(map(as_landmarks, pair))), WIDTH, HEIGHT, now)
    assert recognizer.attempt_count == 1
    assert recognizer.last_attempt.recognition == recognize_sign(word_bundle(), segments[0])
    assert recognizer.transcript.text.strip() == "MORE"
    one_hand = clip(False)[0]
    assert recognize_sign(word_bundle(), one_hand).reason == "untrained_hand_count"


def test_versioned_recording_to_held_out_training_to_live_model(tmp_path, monkeypatch):
    signs = ["hello", "more", NO_SIGN]
    for name in ("train", "test"):
        session = empty_recording(name, name, signs, paired=True)
        for sign in signs:
            recorder.add_clips(session, sign, [clip(both=sign == "more")])
        recorder.add_clips(session, "more", [clip(False)])
        path = tmp_path / f"session_{name}.npz"
        np.savez(path, **session)
        assert load_recording(path, DYNAMIC_SIGNS)["pixels"].shape[1:] == (2, 21, 3)
        with pytest.raises(ValueError, match="hand layout"):
            recorder.load_session(path, name, name, signs)
    output, report = tmp_path / "model.p", tmp_path / "report.json"
    monkeypatch.setattr(sys, "argv", [
        "7_train_signs.py", "--session-dir", str(tmp_path), "--train-sessions", "train",
        "--test-sessions", "test", "--signs", *signs, "--require-both", "more",
        "--report", str(report), "--output", str(output),
    ])
    trainer.main()
    data = json.loads(report.read_text())
    assert data["recipe_version"] == PAIR_RECIPE_VERSION
    assert data["counts"]["clips"] == 4
    assert data["training_hand_counts"]["more"] == [2]
    assert data["excluded_training_clips"]["more"] == 1
    monkeypatch.setattr(live_demo, "SIGN_MODEL", output)
    demo = live_demo.create_demo()
    assert demo.paired and demo.snapshot()["signs_enabled"]
    assert demo.snapshot()["error"] is None


def test_phrase_needs_ordered_distinct_consecutive_word_attempts():
    phrase = PhraseVerifier(["happy", "birthday"], ["happy", "birthday"], after_attempt_id=5)

    def verify(number, word):
        return phrase.verify(CompletedAttempt(number, SignResult("recognized", word))).outcome

    assert verify(5, "happy") == "duplicate"
    assert verify(6, "birthday") == "mismatch"
    assert verify(7, "happy") == "in_progress"
    assert verify(7, "happy") == "duplicate"
    assert verify(9, "birthday") == "mismatch"
    assert verify(10, "happy") == "in_progress"
    assert phrase.verify(CompletedAttempt(11, SignResult("uncertain"))).outcome == "uncertain"
    assert verify(12, "birthday") == "mismatch"
    assert verify(13, "happy") == "in_progress"
    assert verify(14, "birthday") == "match"
    assert verify(14, "birthday") == "already_complete"
