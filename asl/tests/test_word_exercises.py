from uuid import uuid4

import pytest
from asl.asl_core import CompletedAttempt, SignResult
from asl.word_exercises import IDLE_SECONDS, ExerciseError, WordExercise, WordExercises


def event(index, word, status="recognized"):
    return CompletedAttempt(index, SignResult(status, word))


def test_one_completed_attempt_marks_only_one_repeated_target():
    exercise = WordExercise("id", "sample", ("happy", "happy"), 5, 0.0)
    for attempt_id in [4, 6, 6]:
        exercise.observe(event(attempt_id, "happy"))
    assert exercise.matched == {0}
    exercise.observe(event(7, "happy"))
    assert exercise.matched == {0, 1}
    assert exercise.snapshot()["result"] is None


def test_session_exclusion_expiry_and_prompt_validation():
    clock = [0.0]
    store = WordExercises(lambda: clock[0])
    labels = ["happy", "birthday"]
    with pytest.raises(ExerciseError) as unavailable:
        store.start("a", "happy-birthday", ["happy"], 0)
    assert unavailable.value.status == 503
    store.start("a", "happy-birthday", labels, 0)
    with pytest.raises(ExerciseError) as busy:
        store.start("b", "happy-birthday", labels, 0)
    assert busy.value.status == 409
    clock[0] = IDLE_SECONDS + 1
    store.start("b", "happy-birthday", labels, 0)
    with pytest.raises(ExerciseError) as expired:
        store.get("a")
    assert expired.value.status == 404
    store.cancel("a")
    assert store.active.session_id == "b"


def test_cancelled_exercise_cannot_submit_and_submitted_result_is_frozen():
    store = WordExercises()
    store.start("first", "happy-birthday", ["happy", "birthday"], 0)
    store.cancel("first")
    with pytest.raises(ExerciseError):
        store.submit("first")
    store.start("second", "happy-birthday", ["happy", "birthday"], 4)
    store.observe(event(5, "happy"))
    submitted = store.submit("second")
    store.start("third", "happy-birthday", ["happy", "birthday"], 5)
    store.observe(event(6, "birthday"))
    assert store.submit("second") == submitted
    assert submitted["result"] == "incomplete"
    assert store.active.session_id == "third"


def test_http_draft_accumulates_between_polls_and_submit_is_explicit():
    import asyncio
    from types import SimpleNamespace

    import httpx
    import numpy as np

    api = pytest.importorskip("fastapi")
    from asl.exercise_api import router
    from asl.live_demo import LiveDemo

    async def exercise():
        recognizer = SimpleNamespace(
            sign_bundle={"labels": ["happy", "birthday"]}, attempt_count=3,
            segmenter=SimpleNamespace(moving=True), dynamic_error=None, last_attempt=None,
        )
        demo = LiveDemo(recognizer)
        app = api.FastAPI()
        app.include_router(router)
        app.state.asl_demo = demo
        # Use the production locked frame-to-progress path with deterministic classifier output.
        events = iter([event(4, "happy"), event(5, "birthday"), event(6, "happy", "uncertain"),
                       event(7, "other"), event(8, "happy", "no_sign"), event(9, "happy")])

        def update(*args):
            recognizer.last_attempt = next(events)
            recognizer.attempt_count = recognizer.last_attempt.attempt_id

        recognizer.update = update
        frame = np.zeros((12, 16, 3), dtype=np.uint8)
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            path = "/asl-api/exercises"
            body = {"session_id": str(uuid4()), "exercise_id": "happy-birthday"}
            url = path + "/" + body["session_id"]
            initial = await client.post(path, json=body)
            assert initial.status_code == 200 and initial.json()["result"] is None
            assert initial.json()["capture_error"]
            assert (await client.post(url + "/submit")).status_code == 503
            for _ in range(5):
                demo._process_frame(frame, None)
            draft = (await client.get(url)).json()
            assert draft["words"] == [
                {"index": 0, "sign": "happy", "text": "happy", "matched": False},
                {"index": 1, "sign": "birthday", "text": "birthday", "matched": True},
            ]
            assert draft["result"] is None and draft["capture_error"] is None
            assert (await client.post(path, json=body)).json() == draft
            demo._process_frame(frame, None)
            assert (await client.get(url)).json()["phase"] == "signing"
            submitted = await client.post(url + "/submit")
            assert submitted.json()["result"] == "complete"
            assert (await client.post(url + "/submit")).json() == submitted.json()
            assert (await client.post(url + "/cancel")).status_code == 200
            assert (await client.get(url)).status_code == 404

    asyncio.run(exercise())
