"""In-memory word coverage for the shared host camera. LiveDemo serializes access."""

from dataclasses import dataclass, field
from time import monotonic

from .practice_bank import PRACTICE
from .practice_decoder import MAX_SPELLING_EDITS, SpellingAttempt, rank_readings, visual_column

PROMPTS = {"happy-birthday": ("happy", "birthday")}
IDLE_SECONDS = 120
MAX_SESSIONS = 64


class ExerciseError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def exercise_targets(prompt, words, letters):
    practice = PRACTICE.get(prompt)
    if not practice and prompt not in PROMPTS:
        raise ExerciseError(404, "Unknown ASL exercise.")
    targets = practice.targets if practice else PROMPTS[prompt]
    spelling = practice.spelling if practice else ""
    if spelling and not set(spelling).issubset(letters):
        raise ExerciseError(503, "This exercise needs a letter model that supports the name.")
    if not spelling and not set(targets).issubset(words):
        raise ExerciseError(503, "This exercise needs a word model that supports its signs.")
    return targets, spelling


@dataclass
class WordExercise:
    session_id: str
    exercise_id: str
    targets: tuple
    cursor: int
    touched: float
    matched: set = field(default_factory=set)
    result: str | None = None
    columns: list = field(default_factory=list)
    spelling: SpellingAttempt | None = None

    def observe(self, attempt):
        if self.result is not None or attempt.attempt_id <= self.cursor:
            return
        self.cursor = attempt.attempt_id
        result = attempt.recognition
        if self.exercise_id in PRACTICE:
            self._observe_ranked(result)
            return
        if result.status == "recognized":
            for index, sign in enumerate(self.targets):
                if sign == result.label and index not in self.matched:
                    self.matched.add(index)
                    break

    def _observe_ranked(self, result):
        if self.spelling or len(self.columns) == len(self.targets):
            return
        if result.status != "recognized" and result.reason != "ambiguous_prediction":
            return
        candidates = result.candidates
        # An isolated prompt supplies no sentence context to override a recognized word.
        if len(self.targets) == 1 and result.status == "recognized":
            candidates = tuple(entry for entry in candidates if entry[0] == result.label)
        column = visual_column(candidates)
        columns = [*self.columns, column]
        # Ignore a wrong attempt so the learner can retry the first missing sign.
        readings = PRACTICE[self.exercise_id].readings
        for reading, _ in rank_readings(columns, readings, prefix=True):
            positions = reading.positions or tuple(range(len(self.targets)))
            matched = set(positions[:len(columns)])
            if self.matched <= matched:
                self.columns.append(column)
                self.matched = matched
                break

    def observe_letters(self, guesses, released):
        if self.spelling is None or self.result is not None:
            return
        if released:
            self.spelling.release()
        else:
            self.spelling.observe(guesses)
        self.matched = {0} if self.spelling.accepts(0) else set()

    def submit(self):
        if self.result is None:
            if self.spelling and self.spelling.accepts(MAX_SPELLING_EDITS):
                self.matched.add(0)
            self.result = "complete" if len(self.matched) == len(self.targets) else "incomplete"

    def snapshot(self):
        # Fingerspelling drafts also report what was read and a "Did you mean" name.
        spelling = self.spelling.suggestion() if self.spelling else None
        return {
            "spelling": spelling,
            "session_id": self.session_id, "exercise_id": self.exercise_id,
            "phase": "submitted" if self.result is not None else "signing",
            "words": [
                {"index": i, "sign": sign, "text": sign.replace("_", " "),
                 "matched": i in self.matched}
                for i, sign in enumerate(self.targets)
            ],
            "result": self.result,
        }


class WordExercises:
    def __init__(self, clock=monotonic):
        self.clock = clock
        self.sessions = {}
        self.active = None

    def _expire(self):
        cutoff = self.clock() - IDLE_SECONDS
        for key in [key for key, value in self.sessions.items() if value.touched <= cutoff]:
            self.cancel(key)

    def start(self, key, prompt, labels, cursor, letter_labels=(), already_held=None):
        self._expire()
        if key in self.sessions:
            session = self.get(key)
            if session.exercise_id != prompt:
                raise ExerciseError(409, "Use a new session ID for a different exercise.")
            return session.snapshot()
        targets, spelling = exercise_targets(prompt, labels, letter_labels)
        if self.active is not None:
            raise ExerciseError(409, "Another exercise is using the host camera.")
        if len(self.sessions) >= MAX_SESSIONS:
            oldest = min(self.sessions, key=lambda k: self.sessions[k].touched)
            self.cancel(oldest)
        self.active = WordExercise(key, prompt, targets, cursor, self.clock())
        if spelling:
            self.active.spelling = SpellingAttempt(spelling, already_held)
        self.sessions[key] = self.active
        return self.active.snapshot()

    def observe(self, attempt):
        if self.active is None or attempt is None or attempt.attempt_id <= self.active.cursor:
            return
        self._expire()
        if self.active is not None:
            self.active.observe(attempt)

    def get(self, key):
        self._expire()
        if key not in self.sessions:
            raise ExerciseError(404, "Exercise expired or closed. Select Sign now to restart.")
        session = self.sessions[key]
        session.touched = self.clock()
        return session

    def observe_letters(self, state):
        if self.active and self.active.spelling:
            self._expire()
            if self.active:
                self.active.observe_letters(state.get("guesses", ()), state.get("mode") != "letter")

    def submit(self, key):
        session = self.get(key)
        session.submit()
        if session is self.active:
            self.active = None
        return session.snapshot()

    def cancel(self, key):
        session = self.sessions.pop(key, None)
        if session is self.active:
            self.active = None
