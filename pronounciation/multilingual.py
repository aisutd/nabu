"""Shared language registry, Unicode-safe word labels and leakage-safe split rules.

Everything multilingual (preprocessing, training, evaluation, API, webcam) imports
these definitions so that a word label, a language code or a train/validation
assignment means exactly the same thing everywhere.

Facts below were measured on our local MultiVSR copy (see MULTILINGUAL_README.md):
  * MultiVSR metadata covers en, pt, es, ja, ru, de, fr, it, zh, pl (major) and
    nl, tr, ca (minor). It contains NO Hindi rows at all.
  * The local 42-GB metadata TAR contains face tracks for every en/es/fr row.
  * Only English source videos have been downloaded and processed so far.
"""
from __future__ import annotations

import hashlib
import unicodedata
from dataclasses import dataclass
from pathlib import Path

# ---------------------------------------------------------------------------
# Languages
# ---------------------------------------------------------------------------

#: Every language code that occurs in the official MultiVSR CSVs.
MULTIVSR_LANGUAGES = frozenset({"en", "pt", "es", "ja", "ru", "de", "fr", "it", "zh", "pl", "nl", "tr", "ca"})


@dataclass(frozen=True)
class LanguageInfo:
    code: str
    name: str
    in_multivsr: bool
    whisper_code: str
    note: str = ""


#: Languages that Nabu exposes to learners.
NABU_LANGUAGES = {
    "en": LanguageInfo("en", "English", True, "en"),
    "hi": LanguageInfo("hi", "Hindi", False, "hi",
                       "MultiVSR contains no Hindi recordings (0 rows in train_major, train_minor, "
                       "val_major and val_minor), so no Hindi visual model can be trained from MultiVSR alone."),
    "es": LanguageInfo("es", "Spanish", True, "es"),
    "fr": LanguageInfo("fr", "French", True, "fr"),
    "de": LanguageInfo("de", "German", True, "de"),
    "ja": LanguageInfo("ja", "Japanese", True, "ja"),
    "zh": LanguageInfo("zh", "Chinese", True, "zh"),
    "tr": LanguageInfo("tr", "Turkish", True, "tr"),
}

DEFAULT_LANGUAGE = "en"


def language_info(code: str) -> LanguageInfo:
    """Validate a Nabu language code (case-insensitive) and return its registry entry."""
    key = str(code or "").strip().lower()
    if key not in NABU_LANGUAGES:
        raise ValueError(f"Unsupported language {code!r}; choose one of {', '.join(sorted(NABU_LANGUAGES))}")
    return NABU_LANGUAGES[key]


def parse_language_list(text: str) -> list[str]:
    """'en,es, fr' -> ['en', 'es', 'fr'] with validation and de-duplication (order preserved)."""
    codes = []
    for part in str(text).split(","):
        part = part.strip().lower()
        if part and part not in codes:
            codes.append(language_info(part).code)
    if not codes:
        raise ValueError("No languages given")
    return codes


# ---------------------------------------------------------------------------
# Storage layout
# ---------------------------------------------------------------------------

NABU_DATA = Path(r"C:\NabuData")
#: Legacy English location. Unchanged so the existing English pipeline keeps working.
LEGACY_ENGLISH_ROOT = NABU_DATA / "processed_multivsr"
#: New languages live outside the legacy folder so the English trainer never mixes them in.
MULTILINGUAL_ROOT = NABU_DATA / "processed_multivsr_ml"
MODELS_ROOT = NABU_DATA / "models"
MULTILINGUAL_MODELS_ROOT = MODELS_ROOT / "multilingual"


def processed_root(language: str, base: Path | None = None) -> Path:
    """Directory holding <split>/*_processed.npz for a language (any MultiVSR code)."""
    code = str(language).strip().lower()
    if code not in MULTIVSR_LANGUAGES:
        raise ValueError(f"{code!r} has no MultiVSR data; available: {', '.join(sorted(MULTIVSR_LANGUAGES))}")
    if code == "en" and base is None:
        return LEGACY_ENGLISH_ROOT
    return (base or MULTILINGUAL_ROOT) / code


# ---------------------------------------------------------------------------
# Unicode-safe labels
# ---------------------------------------------------------------------------

#: Exactly the characters multivsr_batch.parse_word_timings stripped before multilingual support.
LEGACY_STRIP = "\"'.,;:!?()[]{}"
_APOSTROPHES = {"\u2019": "'", "\u2018": "'", "\u02bc": "'", "\u0060": "'", "\u00b4": "'"}
# Edge characters to drop: punctuation (P*), symbols (S*), separators (Z*), controls/format (C*).
# Combining marks (M*) are NEVER stripped: Devanagari vowel signs and virama are M* characters.
_EDGE_CATEGORIES = ("P", "S", "Z", "C")


def legacy_word(raw: str) -> str:
    """The pre-multilingual English cleaning; also feeds output filenames, so keep it byte-identical."""
    return str(raw).strip().strip(LEGACY_STRIP)


def _strip_edges(text: str) -> str:
    start, end = 0, len(text)
    while start < end and unicodedata.category(text[start])[0] in _EDGE_CATEGORIES:
        start += 1
    while end > start and unicodedata.category(text[end - 1])[0] in _EDGE_CATEGORIES:
        end -= 1
    return text[start:end]


def display_label(raw: str) -> str:
    """NFC, unified apostrophes, punctuation stripped from the edges; case and accents preserved.

    '¿Qué'  -> 'Qué'     '«Bonjour»' -> 'Bonjour'    "l’été," -> "l'été"    'नमस्ते।' -> 'नमस्ते'
    """
    text = unicodedata.normalize("NFC", str(raw))
    for old, new in _APOSTROPHES.items():
        text = text.replace(old, new)
    return _strip_edges(text.strip())


def normalize_label(raw: str) -> str:
    """Comparison key: display_label + Unicode casefold, renormalized to NFC. Accents are kept ('si' != 'sí')."""
    return unicodedata.normalize("NFC", display_label(raw).casefold())


def is_word_token(label: str, max_chars: int = 40) -> bool:
    """One whitespace-free token with at least one letter or digit (in any script)."""
    return bool(label) and len(label) <= max_chars and not any(ch.isspace() for ch in label) \
        and any(ch.isalnum() for ch in label)


def ascii_slug(label: str, max_len: int = 100) -> str:
    """Filename-safe slug; non-ASCII labels get a stable hash suffix so they never collapse to ''."""
    import re
    lowered = str(label).strip().lower()
    slug = re.sub(r"[^a-z0-9_-]+", "_", lowered).strip("_")
    if slug and lowered.isascii():
        return slug[:max_len]
    digest = hashlib.sha1(unicodedata.normalize("NFC", lowered).encode("utf-8")).hexdigest()[:10]
    return f"{(slug or 'label')[:max_len - 11]}_{digest}"


# ---------------------------------------------------------------------------
# Leakage-safe splitting
# ---------------------------------------------------------------------------

def hash_split(group_key: str, val_mod: int = 5) -> str:
    """Legacy rule used for all existing English data: sha1(group)[:8] % 5 == 0 -> val."""
    return "val" if int(hashlib.sha1(str(group_key).encode("utf-8")).hexdigest()[:8], 16) % val_mod == 0 else "train"


def speaker_group(source_video_id: str, channel_id: str | None) -> tuple[str, str]:
    """Best available speaker proxy.

    MultiVSR ships no speaker IDs. A YouTube channel usually has one or a few recurring
    presenters, so the channel is the safest grouping; without it we fall back to the video.
    Returns (group_key, kind).
    """
    if channel_id:
        return f"channel:{channel_id}", "youtube_channel"
    return f"video:{source_video_id}", "youtube_video"


def terminate_process(code: int):
    """Exit immediately, skipping DLL unload handlers.

    On this Windows + torch 2.11/cu128 + RTX 5080 stack, any backward pass through a cuDNN
    GRU with inter-layer dropout (MouthEncoder uses dropout=0.1) makes the process crash
    with 0xC0000409 while DLLs unload at exit, AFTER all work is done. os._exit still runs
    DLL detach code; TerminateProcess does not. Call only after every file is closed.
    """
    import os
    import sys
    sys.stdout.flush()
    sys.stderr.flush()
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.GetCurrentProcess.restype = wintypes.HANDLE
        kernel32.TerminateProcess.argtypes = (wintypes.HANDLE, wintypes.UINT)
        kernel32.TerminateProcess.restype = wintypes.BOOL
        kernel32.TerminateProcess(kernel32.GetCurrentProcess(), int(code) & 0xFFFFFFFF)
    os._exit(int(code))


def evaluation_subset(group_key: str) -> str:
    """Splits a validation set into 'dev' (model selection) and 'test' (reporting), by speaker group."""
    return "dev" if int(hashlib.sha1(f"nabu-eval|{group_key}".encode("utf-8")).hexdigest()[:8], 16) % 2 == 0 else "test"


#: Fraction of TRAINING speaker groups held out as the development set when
#: train_multilingual runs with --dev-source train-groups.
DEV_HOLDOUT_FRACTION = 0.15


def train_dev_subset(group_key: str, fraction: float = DEV_HOLDOUT_FRACTION) -> str:
    """'dev' or 'train' for a speaker group from the TRAIN folder (--dev-source train-groups).

    A whole speaker group goes to one side, the salt is independent of hash_split and
    evaluation_subset, and the rule depends only on the group key, so it is reproducible
    and unaffected by how many clips or groups exist. The val folder is never touched:
    it stays the protected test set.
    """
    if not 0 < fraction < 1:
        raise ValueError("fraction must be in (0, 1)")
    bucket = int(hashlib.sha1(f"nabu-train-dev|{group_key}".encode("utf-8")).hexdigest()[:8], 16) / 0xFFFFFFFF
    return "dev" if bucket < fraction else "train"
