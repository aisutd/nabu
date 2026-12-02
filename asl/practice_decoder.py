"""Verification of observed candidates against lesson-authored readings."""

from collections import deque
from dataclasses import dataclass
from math import isfinite, log

# Initial policy for guided practice. These are relative classifier scores, not
# calibrated probabilities that a learner performed the sign correctly.
MIN_SCORE = 0.20
MIN_RELATIVE_SCORE = 0.50
MAX_CANDIDATES = 3
MAX_SPELLING_EDITS = 2
LETTER_HOLD_FRAMES = 4


def visual_column(ranked):
    """Exclude blanks, weak alternatives and corrupt observations before using context."""
    ranked = tuple(ranked)[:MAX_CANDIDATES]
    if not ranked or any(not isfinite(score) or not 0 <= score <= 1 for _, score in ranked):
        return {}
    best_label, best = max(ranked, key=lambda entry: entry[1])
    if best_label == "no_sign":
        return {}
    floor = max(MIN_SCORE, best * MIN_RELATIVE_SCORE)
    return {label: score for label, score in ranked if label != "no_sign" and score >= floor}


@dataclass(frozen=True)
class Reading:
    tokens: tuple[str, ...]
    weight: float = 1.0
    positions: tuple[int, ...] = ()


def rank_readings(columns, readings, *, prefix=False):
    """Rank authored interpretations of the same observations, preserving plausible alternatives.

    Weights express the exercise or dialogue context. Each token consumes one
    observed column, including a multiword gloss such as thank_you.
    """
    ranked = []
    for reading in readings:
        if not isfinite(reading.weight) or reading.weight <= 0:
            raise ValueError("Reading weight must be positive and finite.")
        tokens = reading.tokens[:len(columns)] if prefix else reading.tokens
        if len(columns) != len(tokens) or not columns:
            continue
        scores = [column.get(token, 0) for column, token in zip(columns, tokens, strict=True)]
        if all(scores):
            ranked.append((reading, log(reading.weight) + sum(map(log, scores))))
    return sorted(ranked, key=lambda item: -item[1])


def spelling_distance(columns, target):
    """Minimum edits from an observed candidate spelling to the prompted name."""
    previous = list(range(len(target) + 1))
    for index, column in enumerate(columns, 1):
        current = [index]
        for j, letter in enumerate(target, 1):
            current.append(min(previous[j] + 1, current[-1] + 1,
                               previous[j - 1] + int(letter not in column)))
        previous = current
    return previous[-1]


class SpellingAttempt:
    """Collect distinct held letters during this draft, without editing the transcript."""

    def __init__(self, target, already_held=None):
        self.target = target
        self.columns = []
        self.best_letters = []
        self.held = already_held
        self.frames = deque(maxlen=LETTER_HOLD_FRAMES)
        self.overflow = False

    def observe(self, guesses):
        column = visual_column((g["label"], g["chance"]) for g in guesses)
        if not column:
            self.frames.clear()
            return
        self.frames.append(column)
        if len(self.frames) < LETTER_HOLD_FRAMES:
            return
        stable = set.intersection(*(set(frame) for frame in self.frames))
        if not stable or self.held in column:
            return
        self.held = max(sorted(stable), key=lambda s: sum(frame[s] for frame in self.frames))
        self.frames.clear()
        if len(self.columns) < len(self.target) + MAX_SPELLING_EDITS:
            self.columns.append(stable)
            self.best_letters.append(self.held)
        else:
            self.overflow = True

    def release(self):
        self.held = None
        self.frames.clear()

    def suggestion(self):
        """What the camera read, plus the prompted name when the reading is close but not it.

        A letter that only looked like the target (R for U) still shows as read, so the
        learner can see why the app suggests the name.
        """
        primary = "".join(self.best_letters)
        close = bool(self.columns) and spelling_distance(self.columns, self.target) <= (
            MAX_SPELLING_EDITS)
        did_you_mean = self.target if close and primary != self.target else None
        return {"primary": primary, "did_you_mean": did_you_mean}

    def accepts(self, allowance):
        return (bool(self.columns) and not self.overflow
                and spelling_distance(self.columns, self.target) <= allowance)
