import importlib

import numpy as np
import pytest

from asl_core import DYNAMIC_SIGNS
from sign_recordings import validate_recording

citizen = importlib.import_module("9_import_asl_citizen")


def pair_frames(visible):
    """Two-hand frames where only the listed frame indexes show a right hand."""
    frames = np.full((len(visible), 2, 21, 3), np.nan, dtype=np.float32)
    rng = np.random.default_rng(0)
    for index, shown in enumerate(visible):
        if shown:
            frames[index, 1] = rng.uniform(100, 200, (21, 3))
    return frames


@pytest.mark.parametrize(("gloss", "label"), [
    ("MOTHER", "mother"), ("Apple2", "apple"),
    ("THANK YOU", "thank_you"), ("thank-you1", "thank_you"),
])
def test_gloss_names_map_to_our_labels(gloss, label):
    assert citizen.gloss_word(gloss) == label


def test_phases_follow_the_visible_hand_and_always_include_rest():
    assert citizen.clip_phases(pair_frames([0, 0, 1, 1, 1, 0])).tolist() == [0, 0, 1, 1, 1, 2]
    # A hand visible from the first frame still leaves one rest frame at each end.
    assert citizen.clip_phases(pair_frames([1, 1, 1, 1])).tolist() == [0, 1, 1, 2]


def test_participant_session_passes_the_recording_validator():
    clip = pair_frames([0, 1, 1, 1, 0])
    seconds = np.arange(5) / 30
    session = citizen.participant_session("P 7", [
        ("mother", clip, seconds), ("father", clip, seconds), ("apple", clip[:2], seconds[:2]),
    ], ["mother", "father", "apple"])
    validate_recording(session, DYNAMIC_SIGNS)
    assert session["clip_signs"].tolist() == ["mother", "father"]
    assert str(session["signer_id"]) == "citizen_P_7"


def test_only_wanted_signs_are_selected_per_participant():
    rows = [
        {"Participant ID": "1", "Video file": "a.mp4", "Gloss": "MOTHER"},
        {"Participant ID": "1", "Video file": "b.mp4", "Gloss": "TREE"},
        {"Participant ID": "2", "Video file": "c.mp4", "Gloss": "FATHER2"},
    ]
    chosen = citizen.select_videos(rows, {"mother", "father"})
    assert chosen == {"1": [("mother", "a.mp4")], "2": [("father", "c.mp4")]}
