"""Server-owned guided exercises. Each ID selects the evidence and submission policy."""

from dataclasses import dataclass

from .practice_decoder import Reading


@dataclass(frozen=True)
class Practice:
    targets: tuple[str, ...]
    readings: tuple[Reading, ...] = ()
    spelling: str = ""


def signs(*tokens):
    return Practice(tokens, (Reading(tokens),))


PRACTICE = {
    "greetings-hello": signs("hello"),
    "greetings-thanks": signs("thank_you"),
    "requests-more": signs("more"),
    "celebrations-happy": signs("happy"),
    "celebrations-birthday": signs("birthday"),
    # Two consecutive role-play cues, rather than a translation of an English sentence.
    "review-greet-then-thank": signs("hello", "thank_you"),
    "review-request-then-thank": signs("more", "thank_you"),
    "celebrations-birthday-greeting": Practice(
        ("happy", "birthday"),
        (Reading(("happy", "birthday")), Reading(("birthday", "happy"), positions=(1, 0))),
    ),
    "names-spell-nabu": Practice(("NABU",), spelling="NABU"),
    "names-spell-maya": Practice(("MAYA",), spelling="MAYA"),
}


@dataclass(frozen=True)
class Question:
    id: str
    exercise_id: str
    cue: str


# The same skill returns under a different cue. Order is instructional, not a lock.
UNITS = (
    ("Greetings", (
        Question("hello-intro", "greetings-hello", "Sign HELLO."),
        Question("thanks-intro", "greetings-thanks", "Sign THANK YOU."),
        Question("friend-arrives", "greetings-hello", "A friend has just arrived. Sign HELLO."),
    )),
    ("Names", (
        Question("maya-intro", "names-spell-maya", "Introduce a character by spelling M-A-Y-A."),
        Question("app-name", "names-spell-nabu", "Fingerspell the name of this app."),
    )),
    ("Requests", (
        Question("more-intro", "requests-more", "Sign MORE."),
        Question("refill-thanks", "greetings-thanks", "Someone refills your cup. Thank them."),
        Question("request-and-thank", "review-request-then-thank",
                 "First request MORE. Pause, then thank the person who helped."),
    )),
    ("Celebrations", (
        Question("happy-intro", "celebrations-happy", "Sign HAPPY."),
        Question("birthday-intro", "celebrations-birthday", "Sign BIRTHDAY."),
        Question("birthday-wish", "celebrations-birthday-greeting",
                 "Sign both words in Happy birthday."),
    )),
    ("Mixed review", (
        Question("guest-arrives", "review-greet-then-thank",
                 "Greet a guest with HELLO. Pause, then thank them for coming."),
        Question("guest-name", "names-spell-maya", "Your guest's name is Maya. Fingerspell it."),
        Question("guest-birthday", "celebrations-birthday-greeting",
                 "Wish your guest a happy birthday."),
    )),
)


def course_catalog(words, letters):
    """Report vocabulary support at load time. Starting a draft checks the camera."""
    units = []
    for unit, questions in UNITS:
        items = []
        for question in questions:
            practice = PRACTICE[question.exercise_id]
            required = set(practice.spelling or practice.targets)
            supported = letters if practice.spelling else words
            items.append({"id": question.id, "exercise_id": question.exercise_id,
                          "prompt": question.cue,
                          "kind": "fingerspelling" if practice.spelling else "word-signing",
                          "model_supports_targets": required.issubset(supported)})
        units.append({"title": unit, "questions": items})
    return {"units": units}
