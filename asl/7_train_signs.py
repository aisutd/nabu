"""Train a small sign vocabulary and evaluate complete clips in held-out sessions.

Recordings contain landmarks only. Evaluation clips, including segmentation misses,
stay outside training and augmentation. No camera is opened by this tool.
"""

import argparse
import json
import pickle
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from asl_core import (
    DYNAMIC_SIGNS,
    MIN_SIGN_CLASSES,
    MIN_SIGN_CONFIDENCE,
    MIN_SIGN_MARGIN,
    NO_SIGN,
    PAIR_FEATURE_COUNT,
    PAIR_FRAME_WIDTH,
    PAIR_RECIPE_VERSION,
    PAIR_SHAPE,
    PRE_ROLL_FRAMES,
    SEED,
    SEQUENCE_FRAMES,
    SIGN_FEATURE_COUNT,
    SIGN_RECIPE_VERSION,
    MotionSegmenter,
    PairMotionSegmenter,
    check_sign_bundle,
    mirror_pair_features,
    mirror_sequence_features,
    pair_sequence_features,
    recognize_sign,
    sequence_features,
)
from sign_recordings import load_recording, recording_identifier, recording_metadata, session_path

BASE_DIR = Path(__file__).resolve().parent
SESSION_DIR = BASE_DIR / "my_signs"
OUTPUT_FILE = BASE_DIR / "asl_sign_model.p"
NOISE_COPIES = 2
NOISE_SIZE = 0.03
SIGN_PHASE = 1
MIN_PHASE_OVERLAP = 0.5


@dataclass
class Clip:
    session_id: str
    clip_id: int
    sign: str
    segments: list
    eligible: list
    rejections: list


def segment_clip(pixels, seconds, phases=None):
    """Run the live segmenter without turning a truncated clip into a completed sign."""
    paired = np.shape(pixels)[1:] == PAIR_SHAPE
    segmenter = PairMotionSegmenter() if paired else MotionSegmenter()
    segments, eligible, rejections = [], [], []
    start_index = None
    for index, (points, now) in enumerate(zip(pixels, seconds, strict=True)):
        was_moving = segmenter.moving
        hand = points if paired or np.isfinite(points).all() else None
        segment = segmenter.update(hand, float(now))
        if not was_moving and segmenter.moving:
            start_index = max(0, index - PRE_ROLL_FRAMES + 1)
        if segment is not None:
            segments.append(segment)
            first = start_index if start_index is not None else index
            overlap = phases[first:first + len(segment)] if phases is not None else []
            eligible.append(
                bool(len(overlap) and np.mean(overlap == SIGN_PHASE) > MIN_PHASE_OVERLAP)
            )
        if segmenter.last_rejection:
            rejections.append(segmenter.last_rejection)
    if segmenter.moving:
        rejections.append("incomplete")
    return segments, eligible, rejections


def load_session(directory, name, signs):
    session = load_recording(session_path(directory, name), DYNAMIC_SIGNS, allow_legacy=True)
    metadata = recording_metadata(session)
    if metadata["session_id"] not in (None, name):
        raise ValueError(f"Session filename and metadata disagree for {name}.")
    clips = []
    for clip_id, sign in enumerate(session["clip_signs"]):
        if sign not in signs:
            continue
        frames = session["clip"] == clip_id
        segments, eligible, rejections = segment_clip(
            session["pixels"][frames], session["seconds"][frames], session["phase"][frames]
        )
        clips.append(Clip(name, clip_id, str(sign), segments, eligible, rejections))
    if not clips:
        raise ValueError(f"Session {name} has no clips in the selected vocabulary.")
    return {"metadata": metadata, "clips": clips, "layout": session["pixels"].shape[1:]}


def training_examples(clips, signs, require_both=()):
    """Ambiguous positive clips cannot teach the model which movement was the word."""
    features, labels = [], []
    excluded = Counter()
    for clip in clips:
        unambiguous = len(clip.segments) == 1 and clip.eligible == [True] and not clip.rejections
        chosen = clip.segments if clip.sign == NO_SIGN or unambiguous else []
        if clip.sign in require_both:
            chosen = [s for s in chosen if s.shape[1:] == PAIR_SHAPE and np.isfinite(s).all()]
        vectors = [
            pair_sequence_features(s) if s.shape[1:] == PAIR_SHAPE else sequence_features(s)
            for s in chosen
        ]
        usable = [vector for vector in vectors if vector is not None]
        features.extend(usable)
        labels.extend([clip.sign] * len(usable))
        if not usable:
            excluded[clip.sign] += 1
    missing = set(signs) - set(labels)
    if missing:
        raise ValueError(f"No usable training segments for: {', '.join(sorted(missing))}.")
    return np.asarray(features), np.asarray(labels), dict(excluded)


def make_training_set(features, labels):
    """Augment only the training partition, after sessions/signers are separated."""
    rng = np.random.default_rng(SEED)
    if features.shape[1] == PAIR_FEATURE_COUNT:
        # Keep absence flags and absent hands exact; do not jitter those columns.
        return np.concatenate([features, mirror_pair_features(features)]), np.tile(labels, 2)
    copies = [features, mirror_sequence_features(features)]
    for index in range(NOISE_COPIES):
        copies.append(copies[index] + rng.normal(0, NOISE_SIZE, features.shape))
    return np.concatenate(copies), np.tile(labels, len(copies))


def train(features, labels):
    train_x, train_y = make_training_set(features, labels)
    network = MLPClassifier(
        hidden_layer_sizes=(128,), alpha=1e-3, max_iter=500, random_state=SEED
    )
    model = make_pipeline(StandardScaler(), network)
    model.fit(train_x, train_y)
    return model


def make_bundle(model, train_names, signs, hand_counts=None):
    bundle = {
        "model": model,
        "recipe_version": SIGN_RECIPE_VERSION,
        "sequence_frames": SEQUENCE_FRAMES,
        "feature_count": SIGN_FEATURE_COUNT,
        "labels": list(model.classes_),
        "rejection_policy": {
            "min_confidence": MIN_SIGN_CONFIDENCE,
            "min_margin": MIN_SIGN_MARGIN,
        },
        "training_sessions": list(train_names),
        "selected_vocabulary": list(signs),
    }
    if hand_counts is not None:
        bundle.update(recipe_version=PAIR_RECIPE_VERSION, feature_count=PAIR_FEATURE_COUNT,
                      hand_counts=hand_counts)
    return bundle


def _clip_outcome(clip, results):
    if not results:
        return "missed"
    if len(results) > 1:
        return "multiple_segments"
    if clip.rejections:
        return "segmentation_rejected"
    if clip.sign != NO_SIGN and clip.eligible != [True]:
        return "outside_sign_phase"
    result = results[0]
    return result.label if result.status == "recognized" else result.status


def score(bundle, clips):
    """Report per-clip outcomes; absent/multiple segments remain in every denominator."""
    counts = Counter()
    statuses = Counter()
    outcomes, per_sign = {}, {}
    details = []
    for clip in clips:
        results = [recognize_sign(bundle, segment) for segment in clip.segments]
        accepted = [result for result in results if result.status == "recognized"]
        statuses.update(result.status for result in results)
        outcome = _clip_outcome(clip, results)
        correct = len(results) == 1 and outcome == clip.sign
        _count_clip(counts, clip, results, accepted, correct)
        row = outcomes.setdefault(clip.sign, Counter())
        row[outcome] += 1
        row_counts = per_sign.setdefault(clip.sign, {"clips": 0, "correct": 0})
        row_counts["clips"] += 1
        row_counts["correct"] += int(correct)
        details.append({
            "session": clip.session_id, "clip": clip.clip_id, "target": clip.sign,
            "outcome": outcome, "segments": len(results), "accepted_events": len(accepted),
            "segmentation_rejections": clip.rejections,
        })
    return {
        "counts": dict(counts),
        "recognition_statuses": dict(statuses),
        "positive_clip_success_rate": _rate(
            counts["correct_positive_clips"], counts["positive_clips"]
        ),
        "negative_clip_false_accept_rate": _rate(
            counts["negative_false_accept_clips"], counts["negative_clips"]
        ),
        "outcomes": {label: dict(row) for label, row in outcomes.items()},
        "per_sign": per_sign,
        "clips": details,
    }


def _count_clip(counts, clip, results, accepted, correct):
    counts["clips"] += 1
    counts["positive_clips" if clip.sign != NO_SIGN else "negative_clips"] += 1
    counts["correct_positive_clips"] += int(correct and clip.sign != NO_SIGN)
    counts["negative_false_accept_clips"] += int(bool(accepted) and clip.sign == NO_SIGN)
    counts["accepted_events"] += len(accepted)
    counts["extra_acceptances"] += max(0, len(accepted) - 1)
    counts["clips_without_segments"] += int(not results)
    counts["clips_with_multiple_segments"] += int(len(results) > 1)
    counts["clips_with_segmentation_rejections"] += int(bool(clip.rejections))
    counts["model_error_events"] += sum(result.status == "model_error" for result in results)
    counts["uncertain_events"] += sum(result.status == "uncertain" for result in results)


def _rate(numerator, denominator):
    return numerator / denominator if denominator else None


def select_split(sessions, train_names, test_names, test_signers):
    if test_signers:
        unknown = [
            name for name, session in sessions.items() if not session["metadata"]["signer_id"]
        ]
        if unknown:
            raise ValueError("Signer holdout requires signer metadata in every session.")
        available_signers = {session["metadata"]["signer_id"] for session in sessions.values()}
        if set(test_signers) - available_signers:
            raise ValueError("A selected held-out signer was not found.")
        test_names = [
            name for name, session in sessions.items()
            if session["metadata"]["signer_id"] in test_signers
        ]
        train_names = [name for name in sessions if name not in test_names]
    _validate_split(sessions, train_names, test_names)
    train_signers = {sessions[name]["metadata"]["signer_id"] for name in train_names}
    test_signer_ids = {sessions[name]["metadata"]["signer_id"] for name in test_names}
    signer_disjoint = None not in (train_signers | test_signer_ids) and not (
        train_signers & test_signer_ids
    )
    return list(train_names), list(test_names), signer_disjoint


def _validate_split(sessions, train_names, test_names):
    if not train_names or not test_names:
        raise ValueError("Choose nonempty, separate training and held-out test sessions.")
    if len(set(train_names)) != len(train_names) or len(set(test_names)) != len(test_names):
        raise ValueError("Session selections contain duplicates.")
    if set(train_names) & set(test_names):
        raise ValueError("Training and held-out test sessions must be disjoint.")
    if not (set(train_names) | set(test_names)).issubset(sessions):
        raise ValueError("A selected session was not found.")


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session-dir", type=Path, default=SESSION_DIR)
    parser.add_argument("--signs", nargs="+", required=True, choices=DYNAMIC_SIGNS)
    parser.add_argument("--require-both", nargs="+", default=[], choices=DYNAMIC_SIGNS,
                        help="Positive labels whose chosen variant requires two visible hands.")
    parser.add_argument("--train-sessions", nargs="+", type=recording_identifier)
    holdout = parser.add_mutually_exclusive_group(required=True)
    holdout.add_argument("--test-sessions", nargs="+", type=recording_identifier)
    holdout.add_argument("--test-signers", nargs="+", type=recording_identifier)
    parser.add_argument("--output", type=Path, default=OUTPUT_FILE)
    parser.add_argument(
        "--report", type=Path, help="Optional evaluation JSON; no landmarks included"
    )
    parser.add_argument("--overwrite", action="store_true", help="Replace an existing model/report")
    args = parser.parse_args()
    if not set(args.require_both) <= set(args.signs) - {NO_SIGN}:
        parser.error("--require-both must name selected positive labels.")
    if (
        len(args.signs) != len(set(args.signs))
        or NO_SIGN not in args.signs
        or len(args.signs) < MIN_SIGN_CLASSES
    ):
        parser.error("--signs needs no_sign and at least one word, without duplicates.")
    if args.test_signers and args.train_sessions:
        parser.error("--test-signers uses other signers for training; omit --train-sessions.")
    if args.test_sessions and not args.train_sessions:
        parser.error("--test-sessions requires explicit --train-sessions.")
    return args


def selected_session_files(paths, args):
    files = {path.stem.removeprefix("session_"): path for path in paths}
    names = list(files)
    if not names:
        raise FileNotFoundError(f"No landmark recordings in {args.session_dir}.")
    selected = names if args.test_signers else sorted(set(args.train_sessions + args.test_sessions))
    # Match names from the directory listing before Windows resolves case-insensitive paths.
    unknown = set(selected) - files.keys()
    if unknown:
        raise ValueError(f"Unknown session ID(s): {', '.join(sorted(unknown))}. Check spelling.")
    identities = set()
    for name in selected:
        info = files[name].stat()
        identity = (info.st_dev, info.st_ino)
        if identity in identities:
            raise ValueError("Different session IDs refer to the same recording file.")
        identities.add(identity)
    return selected


def main():
    args = parse_args()
    paths = sorted(args.session_dir.glob("session_*.npz"))
    selected = selected_session_files(paths, args)
    sessions = {name: load_session(args.session_dir, name, args.signs) for name in selected}
    if len({session["layout"] for session in sessions.values()}) != 1:
        raise ValueError("Choose sessions with the same hand layout for training and evaluation.")
    if args.require_both and sessions[selected[0]]["layout"] != PAIR_SHAPE:
        raise ValueError("--require-both needs sessions recorded with --two-hands.")
    train_names, test_names, signer_disjoint = select_split(
        sessions, args.train_sessions, args.test_sessions, args.test_signers
    )
    _check_outputs(args, paths)
    train_clips = [clip for name in train_names for clip in sessions[name]["clips"]]
    test_clips = [clip for name in test_names for clip in sessions[name]["clips"]]
    if set(args.signs) - {clip.sign for clip in test_clips}:
        raise ValueError("Held-out recordings must contain clips for every selected label.")
    features, labels, excluded = training_examples(train_clips, args.signs, args.require_both)
    hand_counts = None
    if features.shape[1] == PAIR_FEATURE_COUNT:
        flags = features.reshape(-1, SEQUENCE_FRAMES, PAIR_FRAME_WIDTH)[:, 0, -4:-2]
        counts = flags.sum(axis=1).astype(int)
        hand_counts = {label: sorted(set(counts[labels == label].tolist())) for label in args.signs}
    bundle = make_bundle(train(features, labels), train_names, args.signs, hand_counts)
    check_sign_bundle(bundle)
    report = score(bundle, test_clips)
    report.update(
        _report_metadata(args, train_names, test_names, signer_disjoint, labels, excluded)
    )
    report["recipe_version"] = bundle["recipe_version"]
    report["training_hand_counts"] = hand_counts
    report["require_both"] = args.require_both
    print(json.dumps(report, indent=2))
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("wb") as file:
        pickle.dump(bundle, file)
    print(f"Saved {args.output}; held-out recordings were not used for training.")


def _report_metadata(args, train_names, test_names, signer_disjoint, labels, excluded):
    return {
        "training_sessions": train_names, "held_out_sessions": test_names,
        "held_out_signers": signer_disjoint,
        "claim_scope": "held-out signers" if signer_disjoint else "held-out sessions only",
        "selected_vocabulary": args.signs, "excluded_training_clips": excluded,
        "training_segments": dict(Counter(labels)), "recipe_version": SIGN_RECIPE_VERSION,
        "limitations": [
            "Classifier confidence does not assess signing technique.",
            "Hand landmarks alone do not measure face or body-relative placement.",
            "These results apply to the supplied recordings, not untested users or settings.",
        ],
    }


def _check_outputs(args, input_paths=()):
    if args.output.suffix.lower() not in (".p", ".pkl", ".pickle"):
        raise ValueError("Model output must have a .p, .pkl or .pickle suffix.")
    if args.report and args.report.suffix.lower() != ".json":
        raise ValueError("Evaluation report must have a .json suffix.")
    destinations = [args.output] + ([args.report] if args.report else [])
    if len({path.resolve() for path in destinations}) != len(destinations):
        raise ValueError("Model and report destinations must differ.")
    if {path.resolve() for path in destinations} & {path.resolve() for path in input_paths}:
        raise ValueError("Outputs must not replace input recordings.")
    for path in destinations:
        if path.exists() and not args.overwrite:
            raise FileExistsError(f"{path} exists. Choose another path or use --overwrite.")


if __name__ == "__main__":
    main()
