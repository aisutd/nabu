"""Record moving signs as short clips: rest, sign, rest.

Saves hand landmark numbers only, never video frames. Rerunning a session skips finished signs.

Usage (after vocabulary approval, from the asl folder):
python 6_record_signs.py day1 --signer learner1 --signs hello no_sign
"""

import argparse
import time
from pathlib import Path

import cv2
import numpy as np

from asl_core import (
    DYNAMIC_SIGNS,
    HandPair,
    HandReader,
    PairHandReader,
    landmarks_to_pixels,
    make_video_detector,
)
from sign_recordings import (
    empty_recording,
    load_recording,
    recording_identifier,
    recording_metadata,
    session_path,
    validate_recording,
)

BASE_DIR = Path(__file__).resolve().parent
OUTPUT_DIR = BASE_DIR / "my_signs"
WINDOW_TITLE = "Record signs"
CLIPS_PER_SIGN = 20
# Each clip is a still start, the sign, then a still end, like signing for real.
PHASES = [("Hold still", 1.0), ("SIGN NOW", 2.5), ("Hold still", 0.8)]
NO_SIGN_HINT = "change letters, scratch, reach, wave"
KEY_START = ord(" ")
KEY_REDO = ord("r")
KEY_QUIT = ord("q")
GREEN = (0, 255, 0)
RED = (0, 0, 255)


class StopClip(Exception):
    """Raised when the owner presses redo or quit in the middle of a clip."""


def show_frame(frame, landmarks, lines, color):
    """Draw a mirrored preview and return the key pressed. The detector saw the unflipped frame."""
    preview = cv2.flip(frame, 1)
    height, width = preview.shape[:2]
    if isinstance(landmarks, HandPair):
        count = sum(hand is not None for hand in landmarks.slots)
        lines = [*lines, f"Hands tracked: {count}/2"]
    for landmark in landmarks or []:
        x = int(round((1 - landmark.x) * (width - 1)))
        y = int(round(landmark.y * (height - 1)))
        cv2.circle(preview, (x, y), 4, GREEN, -1)
    for row, line in enumerate(lines):
        position = (20, 40 + row * 35)
        cv2.putText(preview, line, position, cv2.FONT_HERSHEY_SIMPLEX, 0.8, color, 2, cv2.LINE_AA)
    cv2.imshow(WINDOW_TITLE, preview)
    return cv2.waitKey(1) & 0xFF


def wait_for_start(reader, sign, position, total):
    """Show the next sign until the owner presses start. Returns False if they quit."""
    while True:
        frame, landmarks = reader.read()
        lines = [f"Next: {sign} ({position}/{total})", "SPACE start, q quit"]
        if sign == "no_sign":
            lines.insert(1, NO_SIGN_HINT)
        key = show_frame(frame, landmarks, lines, GREEN)
        if key == KEY_START:
            return True
        if key == KEY_QUIT:
            return False


def record_clip(reader, sign, clip_number):
    """Record one clip. Returns its frames as (pixels, seconds, phases) lists."""
    pixels, seconds, phases = [], [], []
    clip_start = time.monotonic()
    for phase_index, (label, duration) in enumerate(PHASES):
        phase_end = time.monotonic() + duration
        while time.monotonic() < phase_end:
            frame, landmarks = reader.read()
            height, width = frame.shape[:2]
            if isinstance(landmarks, HandPair):
                points = landmarks.pixels(width, height)
            else:
                points = landmarks_to_pixels(landmarks, width, height) if landmarks else None
            # A missing hand is stored as NaN so every frame keeps its place in time.
            pixels.append(points if points is not None else np.full((21, 3), np.nan))
            seconds.append(time.monotonic() - clip_start)
            phases.append(phase_index)
            lines = [f"{sign}: clip {clip_number}/{CLIPS_PER_SIGN}", label, "r redo sign, q quit"]
            color = GREEN if phase_index == 1 else RED
            key = show_frame(frame, landmarks, lines, color)
            if key in (KEY_REDO, KEY_QUIT):
                raise StopClip(key)
    return pixels, seconds, phases


def record_sign(reader, sign):
    """Record every clip of one sign, restarting on redo. Returns None if the owner quits."""
    while True:
        try:
            return [record_clip(reader, sign, number) for number in range(1, CLIPS_PER_SIGN + 1)]
        except StopClip as stop:
            if stop.args[0] == KEY_QUIT:
                return None


def load_session(path, session_id, signer_id, signs, paired=False):
    """Return a saved session as a dict of arrays, or empty arrays for a new session."""
    if not path.exists():
        return empty_recording(session_id, signer_id, signs, paired)
    session = load_recording(path, DYNAMIC_SIGNS)
    if (session["pixels"].ndim == 4) != paired:  # noqa: PLR2004 - frames, slots, points, xyz
        raise ValueError("Resume with the original hand layout or choose a new session ID.")
    metadata = recording_metadata(session)
    if metadata["session_id"] != session_id or metadata["signer_id"] != signer_id:
        raise ValueError("Session/signer identity differs from the saved recording.")
    if set(session["requested_signs"]) != set(signs):
        raise ValueError("Resume with the original --signs selection or choose a new session ID.")
    return session


def add_clips(session, sign, clips):
    """Append one sign's clips to the session, numbering each clip."""
    next_clip = len(session["clip_signs"])
    for offset, (pixels, seconds, phases) in enumerate(clips):
        session["pixels"] = np.concatenate([session["pixels"], np.asarray(pixels, np.float32)])
        session["seconds"] = np.concatenate([session["seconds"], seconds])
        session["phase"] = np.concatenate([session["phase"], phases])
        session["clip"] = np.concatenate([session["clip"], [next_clip + offset] * len(phases)])
    session["clip_signs"] = np.concatenate([session["clip_signs"], [sign] * len(clips)])


def record_session(reader, path, signs, session_id, signer_id, paired=False):
    """Record every unfinished sign, saving after each so quitting loses at most one sign."""
    session = load_session(path, session_id, signer_id, signs, paired)
    for position, sign in enumerate(signs, start=1):
        if sign in session["clip_signs"]:
            continue
        if not wait_for_start(reader, sign, position, len(signs)):
            return
        clips = record_sign(reader, sign)
        if clips is None:
            return
        add_clips(session, sign, clips)
        validate_recording(session, DYNAMIC_SIGNS)
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_name(f".{path.stem}.pending.npz")
        np.savez(temporary, **session)
        temporary.replace(path)
        print(f"Saved {sign} to {path}")
    print("Session complete.")


def main():
    parser = argparse.ArgumentParser(description="Record moving signs for one session.")
    parser.add_argument(
        "session", type=recording_identifier, help="Opaque session ID, such as day1"
    )
    parser.add_argument(
        "--signer", required=True, type=recording_identifier, help="Opaque signer ID"
    )
    parser.add_argument("--session-dir", type=Path, default=OUTPUT_DIR)
    parser.add_argument("--two-hands", action="store_true", help="Track one or both hand slots.")
    parser.add_argument(
        "--signs", nargs="+", choices=DYNAMIC_SIGNS, required=True,
        help="Record only these signs, such as: --signs thank_you no_sign",
    )
    args = parser.parse_args()
    if len(set(args.signs)) != len(args.signs):
        parser.error("--signs must not contain duplicate labels.")
    path = session_path(args.session_dir, args.session)
    # Validate resume metadata before opening a camera.
    load_session(path, args.session, args.signer, args.signs, args.two_hands)

    cap = cv2.VideoCapture(0)
    try:
        if not cap.isOpened():
            raise RuntimeError("Could not open webcam 0.")
        count = 2 if args.two_hands else 1
        with make_video_detector(BASE_DIR / "hand_landmarker.task", count) as detector:
            reader = PairHandReader(cap, detector) if args.two_hands else HandReader(cap, detector)
            record_session(reader, path, args.signs, args.session, args.signer, args.two_hands)
    finally:
        cap.release()
        cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
