import json
import pickle

import pytest
from test_paired_words import clip, word_bundle
from test_sign_recording import recorder
from test_sign_training import trainer

from asl_core import LAGGED_PAIR_RECIPE_VERSION, LaggedPairSegmenter, sign_segmenter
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


def test_replay_uses_frozen_paired_recipe_and_protects_existing_report(tmp_path):
    bundle = word_bundle()
    bundle.update(recipe_version=LAGGED_PAIR_RECIPE_VERSION, training_signers=["first"])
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
    assert result["recipe_version"] == LAGGED_PAIR_RECIPE_VERSION
    with pytest.raises(FileExistsError):
        trainer.replay(args)
    with pytest.raises(SystemExit):
        trainer.replay([*args[:5], "day1"])
    assert model.read_bytes() == payload
