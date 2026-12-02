import json
import pickle

import numpy as np
import pytest
from test_paired_words import clip, word_bundle
from test_sign_recording import recorder
from test_sign_training import trainer

from asl_core import (
    BRIDGED_PAIR_RECIPE_VERSION,
    LAGGED_PAIR_RECIPE_VERSION,
    BridgedPairSegmenter,
    LaggedPairSegmenter,
    check_sign_bundle,
    sign_segmenter,
)
from sign_recordings import empty_recording


def test_lagged_motion_resets_history_and_rejects_duplicate_times():
    tracker = sign_segmenter(LAGGED_PAIR_RECIPE_VERSION)
    assert isinstance(tracker, LaggedPairSegmenter)
    pixels, times, _ = clip()
    for frame, now in zip(pixels[:10], times[:10], strict=True):
        tracker.update(frame, now)
    tracker.update(pixels[9], times[9])
    assert len(tracker.history) == 1
    tracker.cancel("camera_disconnected")
    assert not tracker.history and not tracker.moving and tracker.speed == 0


@pytest.mark.parametrize("recipe", [LAGGED_PAIR_RECIPE_VERSION, BRIDGED_PAIR_RECIPE_VERSION])
def test_replay_uses_frozen_paired_recipe_and_protects_existing_report(tmp_path, recipe):
    bundle = word_bundle()
    bundle.update(recipe_version=recipe, training_signers=["first"])
    model = tmp_path / "candidate.p"
    payload = pickle.dumps(bundle)
    model.write_bytes(payload)
    session = empty_recording("day3", "second", bundle["labels"], paired=True)
    for sign in bundle["labels"]:
        recorder.add_clips(session, sign, [clip()])
    recorder.save_session(tmp_path / "session_day3.npz", session)
    report = tmp_path / "evaluation.json"
    args = ["--model", str(model), "--session-dir", str(tmp_path), "--test-sessions",
            "day3", "--report", str(report)]
    trainer.replay(args)
    result = json.loads(report.read_text())
    assert result["counts"]["clips"] == 2 and result["held_out_signers"]
    assert result["missing_test_labels"] == []
    assert result["recipe_version"] == recipe
    with pytest.raises(FileExistsError):
        trainer.replay(args)
    with pytest.raises(SystemExit):
        trainer.replay([*args[:5], "day1"])
    assert model.read_bytes() == payload


def one_hand_clip():
    """The moving hand is in slot 1; slot 0 is empty. Movement runs from frame 20 to 39."""
    pixels, seconds, phases = clip(both=False)
    return pixels, seconds, np.array(phases)


def segment_with(recipe, pixels, seconds, phases):
    return trainer.segment_clip(pixels, seconds, phases, paired_recipe=recipe)


@pytest.mark.parametrize("blip", ["dropout", "relabelled", "extra_hand"])
def test_bridged_motion_survives_brief_tracking_blips_that_cancel_recipe_5(blip):
    pixels, seconds, phases = one_hand_clip()
    blip_frames = slice(28, 31)  # 0.1 s at 30 frames per second
    if blip == "dropout":
        pixels[blip_frames, 1] = np.nan
    elif blip == "relabelled":
        pixels[blip_frames] = pixels[blip_frames, ::-1].copy()
    else:
        pixels[blip_frames, 0] = pixels[blip_frames, 1] + 200
    lagged, _, rejected = segment_with(LAGGED_PAIR_RECIPE_VERSION, pixels, seconds, phases)
    assert lagged == [] and rejected
    bridged, eligible, rejected = segment_with(BRIDGED_PAIR_RECIPE_VERSION, pixels, seconds, phases)
    assert len(bridged) == 1 and eligible == [True] and rejected == []
    segment = bridged[0]
    assert np.isnan(segment[:, 0]).all()
    assert np.isfinite(segment[:, 1]).all()


def test_bridged_motion_fills_a_dropout_between_its_neighbours():
    pixels, seconds, phases = one_hand_clip()
    original = pixels.copy()
    pixels[29, 1] = np.nan
    plain = segment_with(BRIDGED_PAIR_RECIPE_VERSION, original, seconds, phases)[0][0]
    filled = segment_with(BRIDGED_PAIR_RECIPE_VERSION, pixels, seconds, phases)[0][0]
    assert filled.shape == plain.shape
    # The test hand sweeps at constant speed, so the straight-line guess is exact.
    np.testing.assert_allclose(filled, plain, atol=1e-3)


def test_bridged_motion_still_cancels_a_long_tracking_loss():
    pixels, seconds, phases = one_hand_clip()
    pixels[28:, 1] = np.nan
    segments, _, rejected = segment_with(BRIDGED_PAIR_RECIPE_VERSION, pixels, seconds, phases)
    assert segments == []
    assert rejected == ["tracking_lost"]


def test_bridged_segmenter_is_chosen_for_recipe_6_only():
    assert isinstance(sign_segmenter(BRIDGED_PAIR_RECIPE_VERSION), BridgedPairSegmenter)
    assert not isinstance(sign_segmenter(LAGGED_PAIR_RECIPE_VERSION), BridgedPairSegmenter)


@pytest.mark.parametrize("enabled", [None, "hello", ["no_sign"], ["unknown"]])
def test_pilot_exercises_can_only_enable_supported_words(enabled):
    bundle = word_bundle()
    check_sign_bundle(dict(bundle, exercise_labels=[]))
    with pytest.raises(ValueError, match="Exercise labels"):
        check_sign_bundle(dict(bundle, exercise_labels=enabled))
