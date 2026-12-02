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


def test_clip_is_trimmed_to_the_hand_and_held_still_at_both_ends():
    frames = pair_frames([0, 0, 1, 1, 1, 0])
    pixels, seconds, phases = citizen.held_clip(frames, np.arange(6) / 30)
    hold = round(citizen.HOLD_SECONDS * 30)
    assert phases.tolist() == [0] * hold + [1] * 3 + [2] * hold
    np.testing.assert_array_equal(pixels[0], frames[2])
    np.testing.assert_array_equal(pixels[-1], frames[4])
    assert np.allclose(np.diff(seconds), 1 / 30)
    assert citizen.held_clip(pair_frames([0, 1, 0]), np.arange(3) / 30) is None


def test_a_flickering_hand_label_stays_in_one_slot():
    frames = pair_frames([1, 1, 1, 1])
    frames[1] = frames[1][::-1]  # the detector called the same hand "Left" for one frame
    steady = citizen.steady_hand_slots(frames)
    assert citizen.visible_slots(steady).tolist() == [[False, True]] * 4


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
        {"Participant ID": "2", "Video file": "c.mp4", "Gloss": "DRINK1"},
        {"Participant ID": "2", "Video file": "d.mp4", "Gloss": "DRINK2"},
        {"Participant ID": "2", "Video file": "e.mp4", "Gloss": "THANKYOU"},
    ]
    chosen = citizen.select_videos(rows, {"mother", "drink", "thank_you"})
    assert chosen == {"1": [("mother", "a.mp4")],
                      "2": [("drink", "c.mp4"), ("thank_you", "e.mp4")]}


def fake_archive(extra_entries=()):
    """A tiny ASL Citizen-shaped zip in memory, plus a range reader over its bytes."""
    import io
    import zipfile

    header = "Participant ID,Video file,Gloss,ASL-LEX Code\n"
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("ASL_Citizen/splits/train.csv",
                         header + "P1,1-MOTHER.mp4,MOTHER,x\nP1,2-TREE.mp4,TREE,x\n",
                         compress_type=zipfile.ZIP_DEFLATED)
        archive.writestr("ASL_Citizen/splits/val.csv", header + "P2,3-MOTHER.mp4,MOTHER,x\n")
        archive.writestr("ASL_Citizen/splits/test.csv", header)
        archive.writestr("ASL_Citizen/use.txt", "LICENCE TERMS")
        archive.writestr("ASL_Citizen/videos/1-MOTHER.mp4", b"video one" * 500,
                         compress_type=zipfile.ZIP_DEFLATED)
        archive.writestr("ASL_Citizen/videos/2-TREE.mp4", b"not wanted")
        archive.writestr("ASL_Citizen/videos/3-MOTHER.mp4", b"video three")
        for name, data in extra_entries:
            archive.writestr(name, data)
    data = buffer.getvalue()
    requests = []

    def fetch(start, end):
        requests.append((start, end))
        return data[start:end + 1]

    return fetch, len(data), requests


def test_fetch_downloads_only_the_index_and_wanted_videos(tmp_path):
    fetch, size, requests = fake_archive()
    citizen.fetch_dataset(tmp_path, {"mother"}, fetch=fetch, size=size)
    videos = sorted(path.name for path in (tmp_path / "videos").iterdir())
    assert videos == ["1-MOTHER.mp4", "3-MOTHER.mp4"]
    assert (tmp_path / "videos" / "1-MOTHER.mp4").read_bytes() == b"video one" * 500
    assert (tmp_path / "use.txt").read_text() == "LICENCE TERMS"
    assert len(citizen.read_index(tmp_path)) == 3
    # A second run finds everything already on disk: it reads the table of contents only.
    before = len(requests)
    citizen.zip_entries(fetch, size)
    contents_only = len(requests) - before
    before = len(requests)
    citizen.fetch_dataset(tmp_path, {"mother"}, fetch=fetch, size=size)
    assert len(requests) - before == contents_only


def test_fetch_refuses_entries_that_would_escape_the_dataset_folder(tmp_path):
    with pytest.raises(ValueError, match="outside"):
        citizen.local_path(tmp_path, "ASL_Citizen/../../evil.txt")
