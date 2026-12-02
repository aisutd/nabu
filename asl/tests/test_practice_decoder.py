import asyncio
from types import SimpleNamespace
from uuid import uuid4

import numpy as np
import pytest
from asl.asl_core import CompletedAttempt, SignResult
from asl.practice_bank import PRACTICE, course_catalog
from asl.practice_decoder import Reading, SpellingAttempt, rank_readings, visual_column
from asl.word_exercises import WordExercises
from test_hybrid import FixedModel
from test_paired_words import clip
from test_sign_training import trainer


def test_context_reranks_only_observed_words_and_keeps_tied_interpretations():
    columns = [visual_column(row) for row in [
        [("my", .95)], [("sour", .53), ("mother", .47)], [("drinks", .89)],
        [("onion", .51), ("apple", .49)], [("juice", .92)],
    ]]
    def reading(parent, fruit, weight):
        return Reading(("my", parent, "drinks", fruit, "juice"), weight)

    apple = reading("mother", "apple", 2)
    onion = reading("mother", "onion", 1)
    father = reading("father", "apple", 2)
    raw = reading("sour", "onion", .5)
    ranked = rank_readings(columns, [onion, father, apple, raw])
    assert [r for r, _ in ranked] == [apple, onion, raw]
    columns[1] = visual_column([("father", .5), ("mother", .5)])
    scores = rank_readings(columns, [father, apple])
    assert scores[0][1] == scores[1][1]
    assert rank_readings(columns[:-1], [apple]) == []


def word(index, *scores, status="uncertain", reason="ambiguous_prediction"):
    return CompletedAttempt(index, SignResult(status, scores[0][0], scores[0][1], reason, scores))


def test_ranked_credit_retry_order_duplicates_and_submission():
    store = WordExercises()
    path = "celebrations-birthday-greeting"
    store.start("a", path, ("happy", "birthday"), 0)
    store.observe(word(1, ("no_sign", .51), ("birthday", .49)))
    store.observe(word(2, ("other", .98), ("birthday", .02)))
    assert not store.active.matched
    e = word(3, ("other", .51), ("birthday", .49))
    store.observe(e)
    store.observe(e)
    assert store.active.matched == {1}
    store.observe(word(4, ("happy", .9), status="invalid", reason="hand_set_changed"))
    assert store.active.matched == {1}
    store.observe(word(5, ("other", .51), ("happy", .49)))
    assert store.submit("a")["result"] == "complete"
    assert store.submit("a")["result"] == "complete"


def test_classifier_exposes_only_candidates_with_a_trained_hand_count():
    from asl.asl_core import recognize_sign

    labels = ["hello", "more", "happy", "no_sign"]
    model = FixedModel([.45, .30, .24, .01])
    model.classes_ = labels
    counts = {"hello": [1], "more": [2], "happy": [1], "no_sign": [1, 2]}
    bundle = trainer.make_bundle(model, ["train"], labels, counts)
    pixels = clip(both=False)[0]
    result = recognize_sign(bundle, pixels)
    assert [label for label, _ in result.candidates] == ["hello", "happy"]


def test_legacy_prompt_ignores_rank_two():
    store = WordExercises()
    store.start("old", "happy-birthday", ("happy", "birthday"), 0)
    store.observe(word(1, ("other", .51), ("happy", .49)))
    assert not store.active.matched


def test_single_word_uses_recognized_label_and_allows_ambiguous_retry():
    store = WordExercises()
    store.start("one", "celebrations-happy", ("happy",), 0)
    store.observe(word(1, ("birthday", .65), ("happy", .35), status="recognized", reason=None))
    assert not store.active.matched
    store.observe(word(2, ("birthday", .51), ("happy", .49)))
    assert store.submit("one")["result"] == "complete"


def test_flickering_letter_rank_is_one_ambiguous_observation():
    spelling = SpellingAttempt("U")
    for i in range(12):
        a, b = ("U", "R") if i % 2 else ("R", "U")
        spelling.observe([{"label": a, "chance": .51}, {"label": b, "chance": .49}])
    assert spelling.columns == [{"U", "R"}]
    assert spelling.accepts(0)


@pytest.mark.parametrize(("text", "expected"), [
    ("NABU", True), ("NABR", True), ("NAXR", True), ("NAB", True), ("NABBU", True),
    ("XXXX", False), ("", False), ("NNNNNNNNNABU", False),
])
def test_spelling_submission(text, expected):
    store = WordExercises()
    store.start("id", "names-spell-nabu", (), 0, "NABU")
    for letter in text:
        store.observe_letters({"mode": "no_hand"})
        for _ in range(8):
            store.observe_letters({"mode": "letter", "guesses": [{"label": letter, "chance": .9}]})
    assert (store.submit("id")["result"] == "complete") is expected


def test_http_catalog_and_spelling_use_the_static_model_only():
    api = pytest.importorskip("fastapi")
    httpx = pytest.importorskip("httpx")
    from asl.exercise_api import router
    from asl.live_demo import LiveDemo

    recognizer = SimpleNamespace(
        letter_bundle={"labels": list("NAMBUY")}, sign_bundle=None, state={},
        attempt_count=0, segmenter=SimpleNamespace(moving=False), dynamic_error=None,
        last_attempt=None,
    )
    demo = LiveDemo(recognizer, model_error="optional word model unavailable")
    app = api.FastAPI()
    app.include_router(router)
    app.state.asl_demo = demo

    async def exercise():
        transport = httpx.ASGITransport(app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            path = "/asl-api/exercises"
            data = (await c.get(path)).json()
            items = [q for unit in data["units"] for q in unit["questions"]]
            assert {q["exercise_id"] for q in items} == set(PRACTICE)
            assert len({q["id"] for q in items}) == len(items)
            assert all(q["model_supports_targets"] == (q["kind"] == "fingerspelling")
                       for q in items)
            body = {"exercise_id": "names-spell-nabu", "session_id": str(uuid4())}
            url = path + "/" + body["session_id"]
            assert (await c.post(path, json=body)).json()["capture_error"]
            assert (await c.post(url + "/submit")).status_code == 503
            frame = np.zeros((8, 8, 3), dtype=np.uint8)
            for letter in "NABR":
                scores = [(letter, .53), ("U", .47)] if letter == "R" else [(letter, 1)]
                recognizer.state = {"mode": "letter", "guesses": [
                    {"label": token, "chance": score} for token, score in scores]}
                recognizer.update = lambda *args: None
                for _ in range(8):
                    demo._process_frame(frame, None)
            draft = (await c.get(url)).json()
            assert draft["words"][0]["matched"] and draft["result"] is None
            assert (await c.post(url + "/submit")).json()["result"] == "complete"
    asyncio.run(exercise())


def test_catalog_can_be_read_with_all_models_offline():
    assert not any(q["model_supports_targets"] for unit in course_catalog((), ())["units"]
                   for q in unit["questions"])


def test_catalog_and_draft_require_all_pilot_words_to_be_enabled():
    from asl.exercise_api import router
    from asl.live_demo import LiveDemo
    from fastapi import FastAPI
    from httpx import ASGITransport, AsyncClient

    recognizer = SimpleNamespace(
        letter_bundle={"labels": []},
        sign_bundle={"labels": ["more", "thank_you", "no_sign"], "exercise_labels": ["more"]},
        attempt_count=0, segmenter=SimpleNamespace(moving=False), dynamic_error=None,
    )
    app = FastAPI()
    app.state.asl_demo = LiveDemo(recognizer)
    app.include_router(router)
    async def check():
        async with AsyncClient(transport=ASGITransport(app), base_url="http://test") as client:
            path = "/asl-api/exercises"
            questions = {q["exercise_id"]: q for unit in (await client.get(path)).json()["units"]
                         for q in unit["questions"]}
            for key in ("greetings-thanks", "review-request-then-thank", "requests-more"):
                ready = key == "requests-more"
                assert questions[key]["model_supports_targets"] is ready
                body = {"exercise_id": key, "session_id": str(uuid4())}
                result = await client.post(path, json=body)
                assert result.status_code == (200 if ready else 503)
    asyncio.run(check())
