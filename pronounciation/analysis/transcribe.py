import os
import wave
from threading import Lock

import numpy as np
from faster_whisper import WhisperModel
from huggingface_hub.errors import LocalEntryNotFoundError

from ..multilingual import DEFAULT_LANGUAGE, language_info, normalize_label


class ShortClipWhisperModel(WhisperModel):
  def encode(self, features):
    # faster-whisper zero-pads every segment to 30 seconds. CTranslate2 can
    # encode shorter inputs, so keep the speech and some trailing context.
    if features.ndim == 2:
      active = np.flatnonzero(np.any(features != 0, axis=0))
      if active.size:
        frames = max(300, int(active[-1]) + 51)
        if frames <= 600:
          features = np.ascontiguousarray(features[:, :frames + frames % 2])
    return super().encode(features)


MULTILINGUAL_MODEL = os.environ.get("NABU_WHISPER_MULTILINGUAL_MODEL", "large-v3")
WHISPER_DEVICE = os.environ.get("NABU_WHISPER_DEVICE", "cpu")

_model = None
_multilingual_model = None
_model_lock = Lock()

def _get_model(language=DEFAULT_LANGUAGE, *, local_only=False):
  global _model, _multilingual_model
  with _model_lock:
    if language != DEFAULT_LANGUAGE:
      if _multilingual_model is None:
        compute_type = "int8" if WHISPER_DEVICE == "cpu" else "float16"
        _multilingual_model = WhisperModel(
          MULTILINGUAL_MODEL, device=WHISPER_DEVICE, compute_type=compute_type, local_files_only=local_only,
        )
      return _multilingual_model
    if _model is None:
      options = {"device": "cpu", "compute_type": "int8"}
      try:
        _model = ShortClipWhisperModel("small.en", local_files_only=True, **options)
      except LocalEntryNotFoundError:
        if local_only:
          raise
        _model = ShortClipWhisperModel("small.en", **options)
    return _model

def warm_speech_model():
  # Preload only installed weights. A review can download missing weights.
  try:
    _get_model(local_only=True)
  except (OSError, RuntimeError, LocalEntryNotFoundError):
    pass


def _load_wav(path):
  with wave.open(str(path), "rb") as w:
    # Raw samples must match the format expected by the transcription model.
    if w.getnchannels() != 1 or w.getsampwidth() != 2 or w.getframerate() != 16000:
      raise ValueError("expected a 16 kHz mono 16-bit WAV")
    raw = w.readframes(w.getnframes())
  # Convert signed 16-bit PCM samples to floating-point audio near [-1, 1].
  return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0

def _normalize_word(word, language):
  if language == DEFAULT_LANGUAGE:
    return word.strip().lower().strip(".,!?")
  return normalize_label(word)


def _transcribe_words(audio, language):
  # Filter out silence and request word timing for each independent recording.
  segments, _ = _get_model(language.code).transcribe(
    audio,
    language=language.whisper_code,
    word_timestamps=True,
    vad_filter=True,
    condition_on_previous_text=False,
  )
  # Flatten segment words, normalize their text, and convert seconds to milliseconds.
  words = []
  for seg in segments:
    for w in seg.words:
      words.append({
        "word": _normalize_word(w.word, language.code),
        "start_ms": int(w.start * 1000),
        "end_ms": int(w.end * 1000),
        "prob": round(w.probability, 2),
      })
  return words

def transcribe(wav_path, language=DEFAULT_LANGUAGE):
  return _transcribe_words(_load_wav(wav_path), language_info(language))


def check(wav_path, label, language=DEFAULT_LANGUAGE):
  info = language_info(language)
  audio = _load_wav(wav_path)
  if len(audio) <= 5 * 16000:
    # The review only needs text. Decode once so uncertain audio cannot trigger
    # repeated sampling or word-by-word alignment.
    segments, _ = _get_model(info.code).transcribe(
      audio,
      language=info.whisper_code,
      vad_filter=True,
      without_timestamps=True,
      condition_on_previous_text=False,
      beam_size=1,
      temperature=0.0,
      max_new_tokens=32,
    )
    words = (_normalize_word(word, info.code) for segment in segments for word in segment.text.split())
  else:
    words = (word["word"] for word in _transcribe_words(audio, info))
  if info.code == DEFAULT_LANGUAGE:
    heard = " ".join(words)
    return heard, heard == label.strip().lower()
  heard = " ".join(filter(None, words))
  expected = " ".join(filter(None, (_normalize_word(word, info.code) for word in label.split())))
  # Whisper can segment Japanese and Chinese differently from the prompt.
  if info.whisper_code in {"ja", "zh"}:
    return heard, heard.replace(" ", "") == expected.replace(" ", "")
  return heard, heard == expected
