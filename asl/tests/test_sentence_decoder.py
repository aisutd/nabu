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
