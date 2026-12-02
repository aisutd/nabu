"""Turn ASL Citizen videos into two-hand landmark sessions that 7_train_signs.py can read.

Only landmark numbers are saved, never video frames. Each participant becomes one session,
so training can hold out whole signers with --test-signers.

Usage (from the asl folder; the dataset stays outside OneDrive):
python 9_import_asl_citizen.py C:/datasets/asl_citizen --signs mother father drink
python 9_import_asl_citizen.py C:/datasets/asl_citizen --find mother
"""

import argparse
import csv
import re
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from asl_core import DYNAMIC_SIGNS, NO_SIGN
from sign_recordings import PAIR_RECORDING_VERSION, recording_identifier, session_path

BASE_DIR = Path(__file__).resolve().parent
OUTPUT_DIR = BASE_DIR / "my_signs"
HAND_MODEL = BASE_DIR / "hand_landmarker.task"
SPLIT_FILES = ("train.csv", "val.csv", "test.csv")
PARTICIPANT_COLUMN = "Participant ID"
VIDEO_COLUMN = "Video file"
GLOSS_COLUMN = "Gloss"
SESSION_PREFIX = "citizen_"
DEFAULT_WORKERS = 4
FALLBACK_FPS = 30.0
START_REST, SIGNING, END_REST = 0, 1, 2
# Longer than the motion detector's 0.25 s rest, so it is ready before the sign starts.
HOLD_SECONDS = 0.5
MIN_SIGN_FRAMES = 3
# Glosses can carry a variant number, such as DRINK2 for a second, different way to sign it.
VARIANT_SUFFIX = re.compile(r"(\d+)\Z")
# One movement per label: a second variant would teach the model two signs under one name.
KEPT_VARIANTS = ("", "1")
GLOSS_ALIASES = {"thankyou": "thank_you"}


def gloss_word(gloss):
    """MOTHER, mother and MOTHER2 all name our label 'mother'; THANKYOU names 'thank_you'."""
    word = VARIANT_SUFFIX.sub("", gloss.strip()).lower().replace(" ", "_").replace("-", "_")
    return GLOSS_ALIASES.get(word, word)


def gloss_variant(gloss):
    match = VARIANT_SUFFIX.search(gloss.strip())
    return match.group(1) if match else ""


def read_index(dataset_dir):
    """Return one row per video from the split files, checking the columns we rely on."""
    split_dir = Path(dataset_dir) / "splits"
    rows = []
    for name in SPLIT_FILES:
        path = split_dir / name
        if not path.exists():
            raise FileNotFoundError(f"Missing {path}. Unzip the dataset's splits folder first.")
        with path.open(newline="", encoding="utf-8-sig") as file:
            reader = csv.DictReader(file)
            needed = {PARTICIPANT_COLUMN, VIDEO_COLUMN, GLOSS_COLUMN}
            if not needed <= set(reader.fieldnames or ()):
                raise ValueError(f"{path} has columns {reader.fieldnames}; expected {needed}.")
            rows.extend(reader)
    return rows


def select_videos(rows, signs):
    """Group the wanted videos by participant: {participant: [(sign, video name), ...]}."""
    chosen = defaultdict(list)
    for row in rows:
        sign = gloss_word(row[GLOSS_COLUMN])
        if sign in signs and gloss_variant(row[GLOSS_COLUMN]) in KEPT_VARIANTS:
            chosen[row[PARTICIPANT_COLUMN].strip()].append((sign, row[VIDEO_COLUMN].strip()))
    return dict(chosen)


def visible_slots(pixels):
    """Which of the two hand slots shows a hand, per frame: shape (frames, 2)."""
    return ~np.isnan(pixels).all(axis=(2, 3))


def steady_hand_slots(pixels):
    """Keep a one-handed sign in one slot when the detector's left/right label flickers.

    A flip would otherwise look like the hand set changing, which cancels the movement.
    Two-handed signs are left as they are.
    """
    shown = visible_slots(pixels)
    sets = Counter(tuple(row) for row in shown if row.any())
    if not sets:
        return pixels
    dominant = sets.most_common(1)[0][0]
    if all(dominant):
        return pixels
    keep = dominant.index(True)
    other = 1 - keep
    steady = pixels.copy()
    for index, row in enumerate(shown):
        if row[other]:
            if not row[keep]:
                steady[index, keep] = pixels[index, other]
            steady[index, other] = np.nan
    return steady


def held_clip(pixels, seconds):
    """Trim to the signing hands and hold the first and last pose still at each end.

    Dataset signers start and finish with their hands out of view, so the hand enters
    already moving. The live motion detector only starts a sign after a still hand, as
    our recorder's "Hold still" phases provide. Returns (pixels, seconds, phases) or None.
    """
    steady = steady_hand_slots(pixels)
    shown = visible_slots(steady)
    sets = Counter(tuple(row) for row in shown if row.any())
    if not sets:
        return None
    dominant = np.array(sets.most_common(1)[0][0])
    matching = np.flatnonzero((shown == dominant).all(axis=1))
    if len(matching) < MIN_SIGN_FRAMES:
        return None
    span = steady[matching[0]:matching[-1] + 1]
    step = float(np.median(np.diff(seconds))) if len(seconds) > 1 else 1 / FALLBACK_FPS
    hold = max(1, round(HOLD_SECONDS / step))
    frames = np.concatenate([np.repeat(span[:1], hold, axis=0), span,
                             np.repeat(span[-1:], hold, axis=0)])
    phases = np.concatenate([np.full(hold, START_REST), np.full(len(span), SIGNING),
                             np.full(hold, END_REST)])
    return frames, np.arange(len(frames)) * step, phases


def video_landmarks(path):
    """Run the same two-hand detector as the live app on every frame of one video."""
    import cv2

    from asl_core import HandPair, detect_frame, make_video_detector

    capture = cv2.VideoCapture(str(path))
    fps = capture.get(cv2.CAP_PROP_FPS) or FALLBACK_FPS
    pixels, seconds = [], []
    with make_video_detector(HAND_MODEL, num_hands=2) as detector:
        while True:
            success, frame = capture.read()
            if not success:
                break
            index = len(pixels)
            result = detect_frame(detector, frame, round(index * 1000 / fps))
            height, width = frame.shape[:2]
            pixels.append(HandPair.from_result(result).pixels(width, height))
            seconds.append(index / fps)
    capture.release()
    return np.asarray(pixels, dtype=np.float32), np.asarray(seconds)


def participant_session(participant, clips, signs):
    """Build one recording in the same format 6_record_signs.py writes with --two-hands.

    `clips` is a list of (sign, pixels, seconds). Clips too short for three phases are skipped.
    """
    safe_participant = re.sub(r"[^A-Za-z0-9_-]", "_", participant)
    session_id = recording_identifier(SESSION_PREFIX + safe_participant)
    arrays = {"pixels": [], "seconds": [], "phase": [], "clip": []}
    labels = []
    for sign, raw_pixels, raw_seconds in clips:
        held = held_clip(raw_pixels, raw_seconds)
        if held is None:
            continue
        pixels, seconds, phases = held
        arrays["pixels"].append(pixels)
        arrays["seconds"].append(seconds)
        arrays["phase"].append(phases)
        arrays["clip"].append(np.full(len(pixels), len(labels)))
        labels.append(sign)
    if not labels:
        return None
    return {
        "pixels": np.concatenate(arrays["pixels"]).astype(np.float32),
        "seconds": np.concatenate(arrays["seconds"]),
        "phase": np.concatenate(arrays["phase"]).astype(int),
        "clip": np.concatenate(arrays["clip"]).astype(int),
        "clip_signs": np.asarray(labels, dtype="<U64"),
        "recording_version": np.array(PAIR_RECORDING_VERSION),
        "session_id": np.array(session_id),
        "signer_id": np.array(session_id),
        "requested_signs": np.asarray(sorted(set(labels) & set(signs)), dtype="<U64"),
    }


def import_participant(job):
    """Worker entry point: read one participant's videos and save their session."""
    dataset_dir, output_dir, participant, videos, signs = job
    clips = []
    for sign, name in videos:
        path = Path(dataset_dir) / "videos" / name
        if path.exists():
            clips.append((sign, *video_landmarks(path)))
    session = participant_session(participant, clips, signs)
    if session is None:
        return participant, 0
    path = session_path(output_dir, str(session["session_id"]))
    np.savez_compressed(path, **session)
    return participant, len(session["clip_signs"])


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset_dir", type=Path, help="Unzipped ASL Citizen folder")
    parser.add_argument("--signs", nargs="+", choices=[s for s in DYNAMIC_SIGNS if s != NO_SIGN])
    parser.add_argument("--find", help="List dataset glosses containing this text, then stop")
    parser.add_argument("--output-dir", type=Path, default=OUTPUT_DIR)
    parser.add_argument("--workers", type=int, default=DEFAULT_WORKERS)
    args = parser.parse_args()
    if not args.find and not args.signs:
        parser.error("Give --signs to import, or --find to search the glosses.")
    return args


def print_matching_glosses(rows, text):
    counts = defaultdict(int)
    for row in rows:
        if text.lower() in row[GLOSS_COLUMN].lower():
            counts[row[GLOSS_COLUMN]] += 1
    for gloss, count in sorted(counts.items()):
        print(f"{gloss}: {count} videos -> label '{gloss_word(gloss)}'")
    if not counts:
        print(f"No gloss contains '{text}'.")


def main():
    args = parse_args()
    rows = read_index(args.dataset_dir)
    if args.find:
        print_matching_glosses(rows, args.find)
        return
    by_participant = select_videos(rows, set(args.signs))
    missing = set(args.signs) - {sign for videos in by_participant.values() for sign, _ in videos}
    if missing:
        print(f"No videos found for: {', '.join(sorted(missing))}. Try --find to check names.")
    args.output_dir.mkdir(parents=True, exist_ok=True)
    jobs = [(args.dataset_dir, args.output_dir, participant, videos, args.signs)
            for participant, videos in sorted(by_participant.items())]
    print(f"Importing {sum(len(j[3]) for j in jobs)} videos from {len(jobs)} participants.")
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        for done, (participant, count) in enumerate(pool.map(import_participant, jobs), 1):
            print(f"[{done}/{len(jobs)}] participant {participant}: {count} clips saved")


if __name__ == "__main__":
    main()
