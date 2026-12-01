import importlib.util
import json
import pickle
import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from test_sign_motion import FPS, still, sweep
from test_sign_recording import populated_session, recorded_clip

from asl_core import (
    NO_SIGN,
    SIGN_FEATURE_COUNT,
    SignResult,
    check_sign_bundle,
    recognize_sign,
    sequence_features,
)

SPEC = importlib.util.spec_from_file_location(
    "sign_trainer", Path(__file__).resolve().parents[1] / "7_train_signs.py"
)
trainer = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = trainer
SPEC.loader.exec_module(trainer)
SIGNS = ["hello", NO_SIGN]


class FixedModel:
    classes_ = np.array(SIGNS)
    n_features_in_ = SIGN_FEATURE_COUNT

    def predict_proba(self, features):
        return np.tile([0.9, 0.1], (len(features), 1))


def clip(sign="hello", segments=None, eligible=None, rejections=None):
    if segments is None:
        segments = [np.stack(sweep(12))]
    if eligible is None:
        eligible = [True] * len(segments)
    return trainer.Clip("day1", 0, sign, segments, eligible, rejections or [])


def sessions():
    return {
        "a1": {"metadata": {"signer_id": "a"}},
        "a2": {"metadata": {"signer_id": "a"}},
        "b1": {"metadata": {"signer_id": "b"}},
    }


def test_training_and_live_preprocessing_are_the_same():
    pixels, seconds, phases = recorded_clip()
    segments, eligible, rejections = trainer.segment_clip(pixels, seconds, np.array(phases))
    assert len(segments) == 1
    assert eligible == [True]
    assert rejections == []
    features, labels, excluded = trainer.training_examples(
        [clip(segments=segments), clip(NO_SIGN, segments=segments)], SIGNS
    )
    assert features[0] == pytest.approx(sequence_features(segments[0]))
    assert labels.tolist() == SIGNS
    assert excluded == {}


def test_truncated_movement_is_not_flushed_as_a_successful_clip():
    pixels = np.stack(still(20) + sweep(20))
    segments, _, rejections = trainer.segment_clip(pixels, np.arange(len(pixels)) / FPS)
    assert segments == []
    assert "incomplete" in rejections


@pytest.mark.parametrize("bad_clip", [
    clip(segments=[]), clip(eligible=[False]), clip(rejections=["missing_hand"]),
    clip(segments=[np.stack(sweep(12)), np.stack(sweep(12))]),
])
def test_ambiguous_positive_training_clips_are_excluded(bad_clip):
    features, labels, excluded = trainer.training_examples(
        [bad_clip, clip(), clip(NO_SIGN)], SIGNS
    )
    assert features.shape == (2, SIGN_FEATURE_COUNT)
    assert labels.tolist() == SIGNS
    assert excluded == {"hello": 1}


def test_training_requires_a_usable_negative_class():
    with pytest.raises(ValueError, match="no_sign"):
        trainer.training_examples([clip()], SIGNS)


def test_held_out_session_selection_rejects_overlap_and_tracks_signer_scope():
    with pytest.raises(ValueError, match="disjoint"):
        trainer.select_split(sessions(), ["a1"], ["a1"], None)
    assert trainer.select_split(sessions(), ["a1"], ["a2"], None)[2] is False
    assert trainer.select_split(sessions(), None, None, ["b"]) == (["a1", "a2"], ["b1"], True)


def test_signer_holdout_rejects_unknown_ids_and_missing_identity():
    with pytest.raises(ValueError, match="not found"):
        trainer.select_split(sessions(), None, None, ["b", "missing"])
    missing = sessions()
    missing["a1"]["metadata"]["signer_id"] = None
    with pytest.raises(ValueError, match="metadata"):
        trainer.select_split(missing, None, None, ["b"])


def test_clip_metrics_count_misses_duplicates_negatives_and_uncertainty(monkeypatch):
    results = iter([
        SignResult("recognized", "hello", 0.9),
        SignResult("uncertain", "hello", 0.5),
        SignResult("recognized", "hello", 0.9),
        SignResult("recognized", "hello", 0.9),
        SignResult("recognized", "hello", 0.9),
        SignResult("no_sign", NO_SIGN, 0.9),
        SignResult("model_error", reason="failed"),
    ])
    monkeypatch.setattr(trainer, "recognize_sign", lambda *args: next(results))
    clips = [
        clip(), clip(segments=[]), clip(),
        clip(segments=[np.stack(sweep(12))] * 2),
        clip(NO_SIGN), clip(NO_SIGN), clip(NO_SIGN, segments=[]), clip(),
    ]
    report = trainer.score({}, clips)
    assert report["positive_clip_success_rate"] == pytest.approx(1 / 5)
    assert report["negative_clip_false_accept_rate"] == pytest.approx(1 / 3)
    assert report["counts"]["clips"] == 8
    assert report["counts"]["clips_without_segments"] == 2
    assert report["counts"]["extra_acceptances"] == 1
    assert report["counts"]["model_error_events"] == 1
    assert report["counts"]["uncertain_events"] == 1


@pytest.mark.parametrize("bad_clip", [clip(eligible=[False]), clip(rejections=["incomplete"])])
def test_wrong_phase_or_interrupted_motion_cannot_score_as_target_success(bad_clip):
    bundle = trainer.make_bundle(FixedModel(), ["train"], SIGNS)
    report = trainer.score(bundle, [bad_clip])
    assert report["positive_clip_success_rate"] == 0


@pytest.mark.parametrize("split_arguments", [
    ["--train-sessions", "train", "--test-sessions", "test"], ["--test-signers", "b"],
])
def test_saved_bundle_keeps_test_and_partial_sessions_out(tmp_path, monkeypatch, split_arguments):
    for name, signer in (("train", "a"), ("test", "b")):
        np.savez(tmp_path / f"session_{name}.npz", **populated_session(name, signer))
    (tmp_path / ".session_interrupted.pending.npz").write_text("incomplete")
    output, report_path = tmp_path / "model.p", tmp_path / "evaluation.json"
    trained_labels = []

    def fake_train(features, labels):
        trained_labels.extend(labels.tolist())
        assert len(features) == 2
        return FixedModel()

    monkeypatch.setattr(trainer, "train", fake_train)
    monkeypatch.setattr(sys, "argv", [
        "7_train_signs.py", "--session-dir", str(tmp_path), "--signs", *SIGNS,
        *split_arguments, "--output", str(output),
        "--report", str(report_path),
    ])
    trainer.main()
    with output.open("rb") as file:
        bundle = pickle.load(file)
    check_sign_bundle(bundle)
    assert bundle["training_sessions"] == ["train"]
    assert trained_labels == SIGNS
    report = json.loads(report_path.read_text())
    assert report["held_out_sessions"] == ["test"]
    assert report["held_out_signers"] is True
    assert report["counts"]["clips"] == 2


def test_actual_sklearn_training_bundle_roundtrip(tmp_path):
    horizontal = np.stack(sweep(12))
    vertical = horizontal.copy()
    vertical[:, :, 0] -= np.arange(12)[:, None] * 15
    vertical[:, :, 1] += np.arange(12)[:, None] * 15
    features = np.stack([
        sequence_features(horizontal), sequence_features(horizontal * 1.2),
        sequence_features(vertical), sequence_features(vertical * 1.2),
    ])
    model = trainer.train(features, np.array(["hello", "hello", NO_SIGN, NO_SIGN]))
    bundle = trainer.make_bundle(model, ["synthetic_train"], SIGNS)
    path = tmp_path / "synthetic_model.p"
    with path.open("wb") as file:
        pickle.dump(bundle, file)
    with path.open("rb") as file:
        restored = pickle.load(file)
    check_sign_bundle(restored)
    assert restored["model"].n_features_in_ == SIGN_FEATURE_COUNT
    assert recognize_sign(restored, horizontal).status in {"recognized", "uncertain", "no_sign"}


def test_outputs_cannot_replace_recordings_even_with_overwrite(tmp_path):
    source = tmp_path / "session_original.p"
    args = SimpleNamespace(output=source, report=None, overwrite=True)
    with pytest.raises(ValueError, match="input recordings"):
        trainer._check_outputs(args, [source])


def test_empty_category_rates_are_explicitly_unavailable():
    report = trainer.score({}, [])
    assert report["positive_clip_success_rate"] is None
    assert report["negative_clip_false_accept_rate"] is None


def test_split_requires_actual_session_names_even_on_case_insensitive_filesystems(tmp_path):
    path = tmp_path / "session_day1.npz"
    path.touch()
    args = SimpleNamespace(train_sessions=["day1"], test_sessions=["DAY1"], test_signers=None)
    with pytest.raises(ValueError, match="Unknown session ID"):
        trainer.selected_session_files([path], args)


def test_two_names_for_one_recording_cannot_enter_the_split(tmp_path):
    path = tmp_path / "session_day1.npz"
    path.touch()
    alias = tmp_path / "session_day2.npz"
    try:
        alias.hardlink_to(path)
    except OSError as exc:
        pytest.skip(f"Filesystem cannot create a hard link: {exc}")
    args = SimpleNamespace(train_sessions=["day1"], test_sessions=["day2"], test_signers=None)
    with pytest.raises(ValueError, match="same recording file"):
        trainer.selected_session_files([path, alias], args)
