# ASL backend development

The static letter model remains recipe version 2. Dynamic recognition uses a separate
version 3 contract for completed, isolated movements. It remains an experimental,
single-hand, landmark-only pipeline. No dynamic vocabulary is enabled without a trained
compatible model. The collection labels in `DYNAMIC_SIGNS` are candidates, not a claim
that those signs are supported reliably.

## Current audit (2026-11-29)

- `asl_static_model.p` and `hand_landmarker.task` are present and tracked.
- No labeled dynamic recordings or `asl_sign_model.p` were found in either this worktree
  or the original checkout. No dynamic performance has been measured.
- Training already used scikit-learn. This change keeps it and adds no dependencies.
- `dynamic_ASL` contains camera-reconnect work in `ebc44ec`, adapted here to the current
  stopping event. Its other ASL work is already represented in this checkout.
- `hand-signs` contains an older, incompatible static feature recipe, not a dynamic
  implementation to reuse. Neither branch was merged.
- The unified server imports `asl.live_demo`; `8_demo_server.py` delegates to that server.
  The service uses the backend host's camera. No browser-camera migration is included.

## Recognition, exercise verification, and technique

`recognize_sign()` returns a `SignResult` with one of these statuses:

| Status | Meaning |
| --- | --- |
| `recognized` | A completed movement passes the current classifier rejection rules. |
| `uncertain` | Probability or the gap between the top two classes is too small. |
| `no_sign` | The trained negative class wins. |
| `invalid` | The movement's input features are unusable. |
| `unavailable` | No dynamic model is loaded. |
| `model_error` | The classifier fails or produces malformed probabilities. |

`HybridRecognizer.last_attempt` contains a monotonically increasing attempt ID and the
result. Interrupted motion also produces an `invalid` attempt with a cancellation reason.
The transcript receives words only for `recognized` results.

`ExerciseVerifier` is an internal Python component. Give it the approved vocabulary and
one recognizer's attempts. It compares a completed attempt to a target, returns `match`
or `mismatch` for recognized results, and preserves other outcome statuses. It consumes
IDs once in increasing order; polling an old result returns `duplicate`. Keep the verifier
paired with its recognizer for their shared lifetime; restart both together. To start a
new exercise, pass the recognizer's current `attempt_count` as `after_attempt_id` so
earlier attempts cannot satisfy the new target.

Technique feedback is always `None`. A confident match does not establish correct
handshape, location, orientation, timing, or use of both hands. General two-hand and
body-relative signing cannot be observed adequately with this detector.

## Attempt boundaries and shared features

An attempt needs a visible, usable hand at rest for at least 0.25 seconds, movement above
the start threshold, then at least 0.25 seconds below the stop threshold. Very short or
overlong movement is rejected. Missing/invalid hands, non-increasing timestamps, frame
gaps over 0.5 seconds, and camera disconnects cancel incomplete motion. A timeout cannot
rearm until a fresh quiet interval; continuous motion cannot become repeated words.

The recorder and live detector see unflipped frames. Only the preview is mirrored.
`sequence_features()` is shared by training and live inference: wrist-relative handshape,
hand-size-normalized XY wrist travel, and interpolation to 20 frames. Resampling uses
frame order, not elapsed time, and discards absolute duration. Variable camera frame
rates and signs that depend on absolute speed therefore need further evaluation.
All frames in a completed segment must be usable; missing frames are not interpolated.

The existing confidence cutoff (0.6), additional top-two margin (0.15), motion thresholds,
and timing limits are provisional engineering values, not calibrated reliability or
technique scores. The sign bundle records the rejection policy and feature width; older
dynamic bundles must be retrained. Static bundle validation and normalization are unchanged.

## Data needed before a dynamic pilot

First agree on a small target vocabulary and have the sign definitions reviewed by an
ASL-competent person. Include `no_sign` recordings with letter transitions, reaching,
scratching, unrelated gestures, partial attempts, and entering/leaving the camera view.
Negative examples reduce false accepts but cannot cover every unknown movement.

Collect only landmark arrays with opaque signer and session IDs, never webcam video.
Use separate recording occasions with varied framing, backgrounds, lighting, speed,
and left/right hands. Start with the recorder's 20 clips per label per session, review
segmentation misses, and collect more based on observed errors. This is an initial
collection budget, not a sufficient sample size for a reliability claim.

At least separate training and evaluation sessions are needed for session-level results.
For claims about new users, reserve all sessions from separate signers for evaluation;
one person's different sessions cannot establish new-user performance. Use more than one
held-out signer to examine user variation. Keep validation sessions for threshold/model
tuning separate from the final evaluation set, which should stay untouched until final
evaluation. Include every target label and varied negatives in each evaluation partition.

The following commands illustrate a possible one-word experiment, **not an approved
vocabulary or instruction to start collection**. Run collection only after agreeing on
data collection, and stop the existing backend before using its camera:

```powershell
# From the repository root, using a working environment with the existing dependencies:
python asl/6_record_signs.py day1 --signer signer01 --signs hello no_sign --session-dir D:/NabuData/signs
```

The recorder requires explicit labels and signer identity. Resume must match the saved
session identity and vocabulary. Files store versioned arrays: `pixels`, per-clip
`seconds`, `phase`, `clip`, `clip_signs`, and opaque session/signer metadata. A missing
hand is a whole NaN landmark frame. Shapes, phases, IDs and timestamps are validated;
saves replace a temporary NPZ after a complete label. Keep data outside OneDrive.
Legacy arrays can be evaluated by session but cannot support signer claims or be resumed
without metadata.

## Training and evaluation

After collecting and reviewing suitable recordings:

```powershell
# Explicit session holdout. Both partitions must contain the selected labels.
python asl/7_train_signs.py --session-dir D:/NabuData/signs --signs hello no_sign --train-sessions day1 day2 --test-sessions day3 --output D:/NabuData/candidate_sign_model.p --report D:/NabuData/evaluation.json

# Alternatively, reserve all sessions from a signer; every input session needs signer metadata.
python asl/7_train_signs.py --session-dir D:/NabuData/signs --signs hello no_sign --test-signers signer03 --output D:/NabuData/candidate_sign_model.p --report D:/NabuData/evaluation.json
```

Training positives require exactly one completed movement, mostly inside the prompted
sign phase, with no cancellation events. Ambiguous clips are excluded and counted.
All completed negative movements are training examples. Every selected label must have
usable training examples. Mirroring and noise augmentation happen only after the split.
The saved model uses training sessions only. Existing model/report files require an
explicit `--overwrite`; recording inputs cannot be overwritten by these outputs.

Evaluation reports the positive clip success rate, per-label outcome counts, negative
clip false-accept rate, extra accepted events, segmentation misses/rejections, uncertainty,
and model errors. Missed or multiple segments stay in the denominator. These are
end-to-end clip results, not only accuracy on segments that happened to be detected.
A zero denominator is reported as `null`. JSON includes the split and whether signer
identities are disjoint. Synthetic tests validate accounting and behavior, not recognition
quality. Inspect results before choosing whether to install a candidate model as
`asl/asl_sign_model.p` and restart the existing unified backend.

## Existing HTTP contract and proposed extension

No routes or response fields were added. `/asl-api/state`, `/asl-api/stream`, and
`/asl-api/text/*` remain on the unified server at port 8000. State retains `mode`, `letter`,
`speed`, `guesses`, `last_sign`, `signs_enabled`, `text`, and `error`. `last_sign` remains
the latest classifier guess with its chance; it is not an exercise acceptance event and
can remain visible across polling. A missing sign model is normal static-only mode.
A present but invalid dynamic model now disables only dynamic recognition and reports
the problem through `error`, preserving letters. Runtime dynamic errors also use `error`.
Camera disconnects clear stale frame/recognition state, preserve text, and retry until
shutdown. Existing transcript commands still operate independently of frame arrival.

Proposed for a later, approved contract: a separate exercise start operation would return
an exercise ID plus an attempt cursor; a verification operation would consume only a
new completed attempt belonging to that exercise and return its target-match outcome,
recognition status, and `technique_feedback: null`. Define vocabulary, client/session
ownership, exercise cancellation, duplicate requests and camera deployment before exposing
it. The current shared host-camera recognizer cannot isolate independent learners.
No HTTP implementation of this proposal or ASL-page change is included.

## Checks

With the existing dependencies and ASL dev tools installed in a working environment:

```powershell
python -B -m pytest -p no:cacheprovider asl/tests
python -m ruff check --no-cache asl
git diff --check
```

Tests use synthetic landmarks and mocked camera/model failures. They include a prediction
smoke test with the tracked static model. They do not open a camera or bind a port.
Hardware behavior, live accuracy, and the full unified service still need separate
verification in a working application environment.
