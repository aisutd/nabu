"""Turn ASL Citizen videos into two-hand landmark sessions that 7_train_signs.py can read.

Only landmark numbers are saved, never video frames. Each participant becomes one session,
so training can hold out whole signers with --test-signers.

Usage (from the asl folder; the dataset stays outside OneDrive):
python 9_import_asl_citizen.py C:/datasets/ASL_Citizen --fetch --signs mother father drink
python 9_import_asl_citizen.py C:/datasets/ASL_Citizen --fetch --find mother

--fetch downloads only the split lists and the chosen words' videos from Microsoft's
42.8 GB zip (a few hundred MB for 25 words), so the whole archive is never needed.
Read and accept the dataset licence on Microsoft's download page first.
"""

import argparse
import csv
import io
import os
import re
import urllib.request
import zipfile
import zlib
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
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
DATASET_URL = ("https://download.microsoft.com/download/b/8/8/"
               "b88c0bae-e6c1-43e1-8726-98cf5af36ca4/ASL_Citizen.zip")
ZIP_ROOT = "ASL_Citizen/"
LICENCE_FILE = "use.txt"
FETCH_WORKERS = 8  # downloads wait mostly on network round trips, not bandwidth
FETCH_TIMEOUT_SECONDS = 60
READ_CHUNK_BYTES = 1 << 20
# A zip's local file header is 30 bytes; the name and extra-field lengths sit at its end.
LOCAL_HEADER_BYTES = 30
NAME_LENGTH_AT = slice(26, 28)
EXTRA_LENGTH_AT = slice(28, 30)


def http_range(url):
    """Return a function that downloads bytes start..end (inclusive) of the file at url."""
    def fetch(start, end):
        request = urllib.request.Request(url, headers={"Range": f"bytes={start}-{end}"})
        with urllib.request.urlopen(request, timeout=FETCH_TIMEOUT_SECONDS) as response:
            return response.read()
    return fetch


def remote_size(url):
    request = urllib.request.Request(url, method="HEAD")
    with urllib.request.urlopen(request, timeout=FETCH_TIMEOUT_SECONDS) as response:
        return int(response.headers["Content-Length"])


class RangeReader(io.RawIOBase):
    """A read-only, seekable view of a remote file, so zipfile can read its table of contents."""

    def __init__(self, fetch, size):
        self.fetch = fetch
        self.size = size
        self.position = 0
        self.cache_start = 0
        self.cache = b""

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.position

    def seek(self, offset, whence=io.SEEK_SET):
        origins = {io.SEEK_SET: 0, io.SEEK_CUR: self.position, io.SEEK_END: self.size}
        self.position = origins[whence] + offset
        return self.position

    def readinto(self, buffer):
        wanted = min(len(buffer), self.size - self.position)
        if wanted <= 0:
            return 0
        cached_end = self.cache_start + len(self.cache)
        if not self.cache_start <= self.position <= self.position + wanted <= cached_end:
            # Read ahead, since zipfile asks for many small pieces of the table of contents.
            end = min(self.position + max(wanted, READ_CHUNK_BYTES), self.size) - 1
            self.cache_start, self.cache = self.position, self.fetch(self.position, end)
        offset = self.position - self.cache_start
        data = self.cache[offset:offset + wanted]
        buffer[:len(data)] = data
        self.position += len(data)
        return len(data)


def zip_entries(fetch, size):
    with zipfile.ZipFile(io.BufferedReader(RangeReader(fetch, size))) as archive:
        return {info.filename: info for info in archive.infolist()}


def entry_bytes(fetch, info):
    """Download one file from inside the remote zip with two range requests."""
    header = fetch(info.header_offset, info.header_offset + LOCAL_HEADER_BYTES - 1)
    name_length = int.from_bytes(header[NAME_LENGTH_AT], "little")
    extra_length = int.from_bytes(header[EXTRA_LENGTH_AT], "little")
    start = info.header_offset + LOCAL_HEADER_BYTES + name_length + extra_length
    data = fetch(start, start + info.compress_size - 1) if info.compress_size else b""
    if info.compress_type == zipfile.ZIP_DEFLATED:
        data = zlib.decompress(data, -zlib.MAX_WBITS)
    elif info.compress_type != zipfile.ZIP_STORED:
        raise ValueError(f"{info.filename} uses an unsupported compression method.")
    if zlib.crc32(data) != info.CRC:
        raise ValueError(f"{info.filename} arrived damaged. Run the command again.")
    return data


def local_path(dataset_dir, name):
    """Where a zip entry goes, refusing names that would escape the dataset folder."""
    root = os.path.abspath(dataset_dir)
    target = os.path.abspath(os.path.join(root, name.removeprefix(ZIP_ROOT)))
    if os.path.commonpath([root, target]) != root or target == root:
        raise ValueError(f"Refusing to write {name} outside {root}.")
    return Path(target)


def fetch_entries(fetch, entries, names, dataset_dir):
    """Download the named entries that are not already complete on disk."""
    missing = [name for name in names if not (
        local_path(dataset_dir, name).exists()
        and local_path(dataset_dir, name).stat().st_size == entries[name].file_size)]

    def save(name):
        target = local_path(dataset_dir, name)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(entry_bytes(fetch, entries[name]))

    with ThreadPoolExecutor(max_workers=FETCH_WORKERS) as pool:
        for done, _ in enumerate(pool.map(save, missing), 1):
            if done % 100 == 0 or done == len(missing):
                print(f"Downloaded {done}/{len(missing)} files.")
    return len(missing)


def fetch_dataset(dataset_dir, signs, fetch=None, size=None):
    """Download the split lists, the licence text and the chosen words' videos only."""
    fetch = fetch or http_range(DATASET_URL)
    size = size or remote_size(DATASET_URL)
    entries = zip_entries(fetch, size)
    index = [f"{ZIP_ROOT}splits/{name}" for name in SPLIT_FILES] + [ZIP_ROOT + LICENCE_FILE]
    fetch_entries(fetch, entries, index, dataset_dir)
    chosen = select_videos(read_index(dataset_dir), signs)
    videos = [f"{ZIP_ROOT}videos/{name}" for clips in chosen.values() for _, name in clips]
    absent = [name for name in videos if name not in entries]
    if absent:
        print(f"{len(absent)} listed videos are not in the zip and will be skipped.")
    fetch_entries(fetch, entries, [name for name in videos if name in entries], dataset_dir)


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
    parser.add_argument("dataset_dir", type=Path, help="ASL Citizen folder, outside OneDrive")
    parser.add_argument("--fetch", action="store_true",
                        help="Download only the needed files from Microsoft first")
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
    if args.fetch:
        print("Using ASL Citizen means accepting its licence; it is saved as "
              f"{Path(args.dataset_dir) / LICENCE_FILE}.")
        fetch_dataset(args.dataset_dir, set(args.signs or ()))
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
