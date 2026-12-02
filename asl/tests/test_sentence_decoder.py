import pytest
from asl.practice_decoder import visual_column
from asl.sentence_decoder import NoLanguageModel, decode_sentence, sentence_text

# Word pairs a tiny stand-in for the language model finds unlikely in English.
UNLIKELY_PAIRS = {("my", "sour"), ("sour", "drink"), ("onion", "juice"), ("drink", "onion")}
UNLIKELY = -8.0


class PairLanguageModel:
    """Scores text by penalising unlikely word pairs; 'she' earlier makes 'mother' likelier."""

    available = True

    def score(self, texts, context=""):
        return [self._score(text, context) for text in texts]

    def _score(self, text, context):
        words = text.lower().split()
        score = sum(UNLIKELY for pair in zip(words, words[1:], strict=False)
                    if pair in UNLIKELY_PAIRS)
        if "she" in context.lower().split() and "father" in words:
            score += UNLIKELY
        if "he" in context.lower().split() and "mother" in words:
            score += UNLIKELY
        return score


def grid(*rows):
    return [visual_column(row) for row in rows]


MOTHER_GRID = grid(
    [("my", .95), ("me", .04), ("mine", .01)],
    [("sour", .53), ("mother", .47), ("cute", .0)],
    [("drink", .89), ("water", .08), ("coffee", .03)],
    [("onion", .51), ("apple", .49), ("candy", .0)],
    [("juice", .92), ("soda", .05), ("milk", .03)],
)
PARENT_GRID = grid(
    [("my", .95)], [("father", .5), ("mother", .5)], [("drink", .9)],
    [("apple", .9)], [("juice", .92)],
)


def test_case1_context_fixes_visual_mix_ups():
    result = decode_sentence(MOTHER_GRID, PairLanguageModel())
    assert result["text"] == "My mother drink apple juice"
    assert not result["ambiguous"]


def test_without_a_language_model_the_camera_order_wins():
    result = decode_sentence(MOTHER_GRID, NoLanguageModel())
    assert result["text"] == "My sour drink onion juice"
    assert result["language_model"] is False


def test_case2_equally_sensible_readings_are_both_kept():
    result = decode_sentence(PARENT_GRID, PairLanguageModel())
    assert result["ambiguous"]
    texts = {result["text"], *result["alternatives"]}
    assert texts == {"My father drink apple juice", "My mother drink apple juice"}
    assert sorted(result["words"][1]["options"]) == ["father", "mother"]
    assert result["words"][0]["options"] == ["my"]


@pytest.mark.parametrize(("earlier", "parent"), [("She is tired.", "mother"),
                                                 ("He is tired.", "father")])
def test_case2_earlier_sentences_break_the_tie(earlier, parent):
    result = decode_sentence(PARENT_GRID, PairLanguageModel(), [earlier])
    assert result["labels"][1] == parent
    assert not result["ambiguous"]


def test_blank_columns_are_skipped_and_an_empty_grid_decodes_to_nothing():
    assert decode_sentence([{}, *MOTHER_GRID], PairLanguageModel())["labels"][0] == "my"
    assert decode_sentence([], PairLanguageModel())["text"] == ""


def test_sentence_text_reads_naturally():
    assert sentence_text(("thank_you", "mother")) == "Thank you mother"


def spell(attempt, letters):
    for letter, alternative in letters:
        attempt.release()
        guesses = [{"label": letter, "chance": .53}]
        if alternative:
            guesses.append({"label": alternative, "chance": .47})
        for _ in range(8):
            attempt.observe(guesses)


@pytest.mark.parametrize(("letters", "primary", "suggestion"), [
    ([("N", None), ("A", None), ("B", None), ("R", "U")], "NABR", "NABU"),
    ([("N", None), ("A", None), ("B", None), ("R", None)], "NABR", "NABU"),
    ([("N", None), ("A", None), ("B", None), ("U", None)], "NABU", None),
    ([("X", None), ("Y", None), ("Z", None), ("W", None)], "XYZW", None),
])
def test_case3_spelling_reports_what_was_read_and_a_close_name(letters, primary, suggestion):
    from asl.practice_decoder import SpellingAttempt

    attempt = SpellingAttempt("NABU")
    spell(attempt, letters)
    assert attempt.suggestion() == {"primary": primary, "did_you_mean": suggestion}


def test_decode_route_returns_the_sentence_and_its_alternatives():
    api = pytest.importorskip("fastapi")
    pytest.importorskip("httpx")
    from asl.exercise_api import router
    from fastapi.testclient import TestClient

    app = api.FastAPI()
    app.include_router(router)
    app.state.asl_language = PairLanguageModel()
    client = TestClient(app)
    columns = [[{"label": label, "score": score} for label, score in column.items()]
               for column in PARENT_GRID]
    body = {"columns": columns, "previous_sentences": ["She is tired."]}
    answer = client.post("/asl-api/exercises/decode", json=body).json()
    assert answer["text"] == "My mother drink apple juice"
    bad = {"columns": [[{"label": "../x", "score": 1}]]}
    assert client.post("/asl-api/exercises/decode", json=bad).status_code == 422


def attempt(attempt_id, *candidates, status="uncertain"):
    from asl.asl_core import CompletedAttempt, SignResult

    top, score = candidates[0]
    return CompletedAttempt(attempt_id, SignResult(status, top, score, None, candidates))


def test_live_signs_build_a_sentence_and_a_long_pause_starts_the_next():
    from asl.sentence_decoder import SentenceBuilder, decode_live_sentence

    builder = SentenceBuilder()
    builder.observe(attempt(1, ("he", .9)), now=0.0)
    builder.observe(attempt(2, ("tired", .9)), now=1.0)
    builder.observe(attempt(3, ("my", .95)), now=5.0)  # after a pause: a new sentence
    builder.observe(attempt(3, ("my", .95)), now=5.1)  # the same attempt is counted once
    builder.observe(attempt(4, ("no_sign", .9)), now=5.5)  # not a sign
    builder.observe(attempt(5, ("x", .9), status="invalid"), now=5.6)
    for index, column in enumerate(PARENT_GRID[1:], 6):
        builder.observe(attempt(index, *column.items()), now=6.0 + index / 10)
    columns, previous = builder.snapshot()
    assert len(columns) == 5 and len(previous) == 1
    result = decode_live_sentence(columns, previous, PairLanguageModel())
    assert result["previous_sentences"] == ["He tired"]
    assert result["text"] == "My father drink apple juice"
    builder.clear()
    assert builder.snapshot() == ([], [])


def test_recent_attempts_keep_raw_guesses_even_when_unusable():
    from asl.sentence_decoder import SentenceBuilder, decode_live_sentence

    builder = SentenceBuilder()
    builder.observe(attempt(1, ("onion", .4), ("apple", .35), ("sour", .25)), now=0.0)
    builder.observe(attempt(2, ("hello", .9), status="invalid"), now=1.0)
    recent = builder.recent_attempts()
    assert [a["attempt"] for a in recent] == [1, 2]
    assert recent[0]["guesses"][1] == {"label": "apple", "score": .35}
    columns, previous = builder.snapshot()
    grid = decode_live_sentence(columns, previous, NoLanguageModel())["grid"]
    assert [g["label"] for g in grid[0]] == ["onion", "apple", "sour"]
