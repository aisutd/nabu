"""Choose the sentence a signer most likely meant from each sign's top camera guesses.

The camera ranks a few candidates per signed word. Visually similar signs (SOUR and MOTHER
at the chin) can swap places, so each path through those candidates is scored by camera
confidence plus how plausible its words are as English. Sentences that stay too close to
call are all returned, rather than guessing between equally sensible readings.
"""

from dataclasses import dataclass
from math import log

from .asl_core import DECODER_BEAM_WIDTH, DECODER_TIE_MARGIN, LANGUAGE_MODEL_NAME, LANGUAGE_WEIGHT


def sentence_text(labels):
    """Turn sign labels into a readable sentence: ['my', 'thank_you'] -> 'My thank you'."""
    text = " ".join(label.replace("_", " ") for label in labels)
    return text[:1].upper() + text[1:]


@dataclass(frozen=True)
class Path:
    labels: tuple[str, ...]
    visual: float  # sum of log camera scores
    english: float  # log probability of the words, given any earlier sentences

    @property
    def score(self):
        return self.visual + LANGUAGE_WEIGHT * self.english


class NoLanguageModel:
    """Fallback when the language model is not installed: every sentence is equally English."""

    available = False

    def score(self, texts, context=""):
        return [0.0 for _ in texts]


class SmallLanguageModel:
    """A pretrained open-source model that scores how likely a piece of English text is.

    Loading takes a few seconds, so it happens on first use rather than at server start.
    """

    available = True

    def __init__(self, name=LANGUAGE_MODEL_NAME):
        self.name = name
        self.model = None
        self.tokenizer = None

    def _load(self):
        from transformers import AutoModelForCausalLM, AutoTokenizer

        self.tokenizer = AutoTokenizer.from_pretrained(self.name)
        self.model = AutoModelForCausalLM.from_pretrained(self.name)
        self.model.eval()

    def score(self, texts, context=""):
        """Log probability of each text, counting only its own words, not the context."""
        if self.model is None:
            self._load()
        return [self._text_log_probability(text, context) for text in texts]

    def _text_log_probability(self, text, context):
        import torch

        start = self.tokenizer.bos_token or self.tokenizer.eos_token
        prefix = self.tokenizer(start + context.strip(), return_tensors="pt").input_ids
        full_text = start + (context.strip() + " " if context.strip() else "") + text
        tokens = self.tokenizer(full_text, return_tensors="pt").input_ids
        with torch.no_grad():
            logits = self.model(tokens).logits
        log_probs = torch.log_softmax(logits[0, :-1], dim=-1)
        targets = tokens[0, 1:]
        per_token = log_probs[torch.arange(len(targets)), targets]
        return float(per_token[prefix.shape[1] - 1:].sum())


def load_language_model():
    """Use the small language model when its libraries are installed, else the fallback."""
    try:
        import torch  # noqa: F401
        import transformers  # noqa: F401
    except ImportError:
        return NoLanguageModel()
    return SmallLanguageModel()


def extend_paths(paths, column, language, context):
    """Add each candidate sign in this column to each kept path, then rescore as English."""
    grown = [(path, label, score) for path in paths for label, score in column.items()]
    texts = [sentence_text((*path.labels, label)) for path, label, _ in grown]
    english = language.score(texts, context)
    return [
        Path((*path.labels, label), path.visual + log(score), fit)
        for (path, label, score), fit in zip(grown, english, strict=True)
    ]


def decode_columns(columns, language, previous_sentences=()):
    """Return sentence paths best first; columns are {label: camera score} per signed word."""
    context = " ".join(previous_sentences)
    paths = [Path((), 0.0, 0.0)]
    for column in columns:
        if not column:
            continue
        paths = extend_paths(paths, column, language, context)
        paths = sorted(paths, key=lambda path: -path.score)[:DECODER_BEAM_WIDTH]
    return [path for path in paths if path.labels]


def close_alternatives(paths):
    """Paths whose score is within the tie margin of the best one, best first."""
    if not paths:
        return []
    best = paths[0].score
    return [path for path in paths if best - path.score <= DECODER_TIE_MARGIN]


def word_options(paths):
    """For each position, every sign that appears there in one of the kept readings."""
    options = []
    for index in range(len(paths[0].labels)):
        seen = []
        for path in paths:
            if path.labels[index] not in seen:
                seen.append(path.labels[index])
        options.append(seen)
    return options


def decode_sentence(columns, language, previous_sentences=()):
    """The API answer: the best sentence, close alternatives, and the uncertain positions."""
    paths = decode_columns(columns, language, previous_sentences)
    if not paths:
        return {"text": "", "labels": [], "alternatives": [], "words": [],
                "ambiguous": False, "language_model": language.available}
    kept = close_alternatives(paths)
    options = word_options(kept)
    return {
        "text": sentence_text(paths[0].labels),
        "labels": list(paths[0].labels),
        "alternatives": [sentence_text(path.labels) for path in kept[1:]],
        "words": [{"index": i, "label": label, "options": choices}
                  for i, (label, choices) in enumerate(zip(paths[0].labels, options,
                                                           strict=True))],
        "ambiguous": len(kept) > 1,
        "language_model": language.available,
    }
