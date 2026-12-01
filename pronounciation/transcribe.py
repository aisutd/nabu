import os
import wave
import numpy as np
from faster_whisper import WhisperModel

_model = None
# English keeps the original small.en model. Other Nabu languages need a multilingual
# Whisper model; large-v3 is already in the local Hugging Face cache (no new download).
MULTILINGUAL_MODEL = os.environ.get("NABU_WHISPER_MULTILINGUAL_MODEL", "large-v3")
WHISPER_DEVICE = os.environ.get("NABU_WHISPER_DEVICE", "cpu")
_multilingual = {}

def _get_model(language="en"):
  global _model
  if language != "en":
    if MULTILINGUAL_MODEL not in _multilingual:
      compute = "int8" if WHISPER_DEVICE == "cpu" else "float16"
      _multilingual[MULTILINGUAL_MODEL] = WhisperModel(MULTILINGUAL_MODEL, device=WHISPER_DEVICE, compute_type=compute)
    return _multilingual[MULTILINGUAL_MODEL]
  # Load once on first use; reuse the model for later recordings.
  if _model is None:
        _model = WhisperModel("small.en", device="cpu", compute_type="int8")
  return _model

def _load_wav(path):
  with wave.open(str(path), "rb") as w:
    # Raw samples must match the format expected by the transcription model.
    if w.getnchannels() != 1 or w.getsampwidth() != 2 or w.getframerate() != 16000:
      raise ValueError("expected a 16 kHz mono 16-bit WAV")
    raw = w.readframes(w.getnframes())
  # Convert signed 16-bit PCM samples to floating-point audio near [-1, 1].
  return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0

def _normalize_word(word, language):
  if language == "en":
    return word.strip().lower().strip(".,!?")
  # Unicode-safe: NFC, casefold, strip ¿ ¡ « » … । etc. from the edges, keep accents.
  from .multilingual import normalize_label
  return normalize_label(word)

def transcribe(wav_path, language="en"):
  from .multilingual import language_info
  language = language_info(language).code
  audio = _load_wav(wav_path)
  # Filter out silence and request word timing for each independent recording.
  segments, _ = _get_model(language).transcribe(
    audio,
    language=language_info(language).whisper_code,
    word_timestamps=True,
    vad_filter=True,
    condition_on_previous_text=False
  )
  # Flatten segment words, normalize their text, and convert seconds to milliseconds.
  words = []
  for seg in segments:
    for w in seg.words:
      words.append({
        "word": _normalize_word(w.word, language),
        "start_ms": int(w.start * 1000),
        "end_ms": int(w.end * 1000),
        "prob": round(w.probability, 2),
      })
  return words

def check(wav_path, label, language="en"):
  words = transcribe(wav_path, language)
  if language == "en":
    heard = " ".join(w["word"] for w in words)
    # Compare the complete phrase with the typed label after trimming and lowercasing it.
    return heard, heard == label.strip().lower()
  heard = " ".join(w["word"] for w in words if w["word"])
  expected = " ".join(t for t in (_normalize_word(p, language) for p in label.split()) if t)
  return heard, heard == expected
