# ASL backend development

Static letters use recipe version 2. Dynamic words use version 3 for single-hand models
or version 4 for models trained on one or two visible hands. The trainer infers the
recipe from the recording format. The live server selects the matching detector when
it loads the model. Collection labels are pilot targets. Accuracy needs real recordings.

## Dynamic word pilot

For supplemental **training** recordings, add `--two-hands --guided-training`.
Press Space and put the signing hands in view. The recorder waits for 0.6 seconds
of visible stillness before the movement cue. After the ending hold, it checks the
clip with the trainer's segmentation and feature rules. It saves each usable clip
immediately and asks for another try when necessary. The goal is eight saved clips
per selected label. Repeat the same command to resume. Use a fresh session ID for
each new batch. The hand count describes tracker visibility, not signing technique.

For a consistent two-hand variant, pass `--require-both happy more` to both collection
and training. ASL University demonstrates [HAPPY](https://www.lifeprint.com/asl101/pages-signs/h/happy.htm)
and describes its one-handed variant. For `no_sign`, include unrelated movements
starting and ending in view, with a mixture of one and two visible hands.
Guided sessions contain only usable examples, so the trainer allows them only in
the training partition. Use the ordinary recorder for a fresh evaluation session,
where missed attempts belong in the results.

Record `hello`, `thank_you`, `happy`, and `birthday` as individual signs. For a two-hand
example the recorder also accepts `more`. Confirm the variants with an ASL signer.
For the “happy birthday” exercise use the ordered targets `["happy", "birthday"]`.
Each word needs its own quiet start and end. The internal `PhraseVerifier` consumes new
attempt IDs from one recognizer, resets progress on mismatch, uncertainty, interruption
or skipped attempts, and returns a single match when both words are completed in order.
Start it with `PhraseVerifier(targets, model_labels, after_attempt_id=recognizer.attempt_count)`.
Feed each newly completed attempt to `verify`. Continuous phrase recognition and HTTP
exercise delivery are separate work.

Stop the host-camera server before recording. Use a local folder outside OneDrive.
Select the same vocabulary for each of at least two independent sessions. The following
commands illustrate one session and a subsequent session holdout:

```powershell
$words = @('hello', 'thank_you', 'happy', 'birthday', 'more', 'no_sign')
python -B asl/6_record_signs.py day1 --two-hands --signer signer01 --session-dir D:/NabuData/pilot --signs $words
# On a separate occasion, record again with session ID day2.
python -B asl/7_train_signs.py --session-dir D:/NabuData/pilot --signs $words --require-both more --train-sessions day1 --test-sessions day2 --output D:/NabuData/pilot/candidate.p --report D:/NabuData/pilot/report.json
```

Keep the participating hand(s) visible through both rests. The preview shows how many
hands the detector can assign to slots. Include examples of unrelated motion with one
and two hands in `no_sign`. With `--require-both more`, positive training clips for
that label need two consistently visible hands. Held-out single-hand attempts remain in
evaluation. Models reject a word if the number of visible hands was never observed for
that label during training. Hand count alone cannot establish that both hands performed
the sign correctly.

Paired NPZ recordings have shape `(frames, 2, 21, 3)`. Slots follow the detector's Left
and Right labels on the original camera image. A missing slot contains NaNs. An ambiguous
assignment, a change in the visible slots, or a likely identity swap interrupts the
attempt. Occlusion and crossed hands can therefore increase misses. Paired models see
each hand's normalized shape and wrist travel, both visibility flags, and signed XY
wrist separation. Training mirrors both hands together and exchanges slots. Version 3
sessions and bundles retain their original layout. Use one recording layout per run.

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
| `uncertain` | Low confidence, a small class margin, or an untrained visible-hand count. |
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
handshape, location, orientation, timing, or use of both hands. Face and body anchors
are outside the recorded hand landmarks.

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

For a legacy single-hand experiment, omit `--two-hands`:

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

## HTTP contract

`/asl-api/state`, `/asl-api/stream`, and
`/asl-api/text/*` remain on the unified server at port 8000. State retains `mode`, `letter`,
`speed`, `guesses`, `last_sign`, `signs_enabled`, `text`, and `error`. `last_sign` remains
the latest classifier guess with its chance; it is not an exercise acceptance event and
can remain visible across polling. A missing sign model is normal static-only mode.
A present but invalid dynamic model now disables only dynamic recognition and reports
the problem through `error`, preserving letters. Runtime dynamic errors also use `error`.
Camera disconnects clear stale frame/recognition state, preserve text, and retry until
shutdown. Existing transcript commands still operate independently of frame arrival.

The pilot sentence activity uses the exercise catalog and draft routes under
`/asl-api/exercises`. Draft word matches survive retries. Only Submit finalizes a response. The unified
backend shares one host camera and gives one signing exercise at a time access to its events.

## Offline word replay

Use `--lagged-motion` when training to try the opt-in paired recipe 5. It measures
movement over 120 ms to reduce the effect of frame-to-frame landmark jitter.
Use `--bridged-motion` to train paired recipe 6, which uses the same timing and bridges brief gaps in hand tracking.
Existing version 3 and 4 models retain their original segmentation. Save a candidate
outside the live model path. To evaluate a frozen local candidate on a fresh session:

```powershell
python -B asl/7_train_signs.py replay --model D:/NabuData/pilot/candidate.p --session-dir D:/NabuData/pilot --test-sessions day3 --report D:/NabuData/pilot/day3-replay.json
```

Replay reads complete clips in timestamp order. The recorder cue is used only to
score segment overlap. The classifier and segmenter receive no cue or target label.
The report includes misses, duplicate events, per-sign outcomes and negative clips.
Guided training recordings are excluded from evaluation. Use a new report path.

## Word model from ASL Citizen

[ASL Citizen](https://www.microsoft.com/en-us/research/project/asl-citizen/) has about
30 webcam videos per sign from different signers. Each person who builds this model
downloads the data from Microsoft and accepts its research licence: non-commercial
research only, do not share the data or anything made from it, and delete it when the
research ends. Read the licence before starting. `--fetch` saves a copy as `use.txt`.

The importer reads only the needed files out of Microsoft's 42.8 GB zip: the split lists
and the chosen words' videos, about 400 MB for the 25 words below. It then runs the live
two-hand detector over every video (about 11 minutes) and saves one landmark session per
dataset signer in `asl/my_signs`. It never saves video frames. Keep the dataset outside
OneDrive. Run from the repository root:

```powershell
$dataset = 'C:/datasets/ASL_Citizen'
$words = @('hello', 'thank_you', 'yes', 'no', 'happy', 'birthday', 'more', 'my', 'you', 'me',
  'mother', 'father', 'drink', 'eat', 'want', 'like', 'water', 'milk', 'juice', 'apple',
  'onion', 'sour', 'please', 'good', 'name')
python -B asl/9_import_asl_citizen.py $dataset --fetch --signs $words
```

Use `--fetch --find <word>` to check how the dataset names a sign. Only variant 1 of
signs with two variants (for example `DRINK1`, not `DRINK2`) is used, so each label is one
movement. The dataset has no `no_sign` examples, so record two short sessions of your own
unrelated movements (rest, scratch, reach, change hand shapes), under separate signer IDs so
one can be held out:

```powershell
python -B asl/6_record_signs.py nosign1 --two-hands --signer nosign-train --signs no_sign
python -B asl/6_record_signs.py nosign2 --two-hands --signer nosign-test --signs no_sign
```

Train with six dataset signers and the second `no_sign` session held out, then restart the
backend. The server loads `asl/asl_sign_model_local.p` in preference to the committed
`asl/asl_sign_model.p`; git ignores the local file, so it is never shared by accident.

```powershell
python -B asl/7_train_signs.py --bridged-motion --signs no_sign $words --test-signers citizen_P11 citizen_P15 citizen_P17 citizen_P18 citizen_P21 citizen_P22 nosign-test --output asl/asl_sign_model_local.p --report $env:TEMP/citizen-report.json
```

Add `--overwrite` to replace an earlier local model. The startup log names the model it
loaded, for example `Sign model: asl_sign_model_local.p (26 labels)`. On the held-out
dataset signers the first run ranked the right word first 76% of the time and in its top
three 90% of the time. Most mistakes are signs with the same hand shape in a different
place, such as MOTHER and FATHER or APPLE and ONION, because the model sees hands only.
Accuracy on your own signing is untested until you try it; recording a few of your own
clips per word and training again usually helps.

Sentence decoding needs `transformers` and downloads the SmolLM2-135M language model
(about 270 MB) on first use. Without them it falls back to the camera's own ranking.
`GET /asl-api/exercises/sentence` returns the decoded sentence, close alternatives, each
word's top guesses (`grid`) and the last ten movements' raw guesses; a two-second pause
starts a new sentence, and `POST /asl-api/exercises/sentence/clear` starts again.
`POST /asl-api/exercises/decode` decodes a grid sent by the client.

The root `requirements.txt` pins versions that need Python 3.12 or newer. On Python 3.11,
installing the same packages without the version pins works.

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
# Camera input in the web app

The Compose backend uses the learner's browser camera. Open the frontend on
`http://localhost:5173` on the Docker host, or serve it over HTTPS for a phone
or another computer. Select a signing activity, enable the camera and grant
video permission. Audio is never requested. The preview is mirrored on the
device. The server processes unmirrored JPEGs in memory and discards them.
The container needs no webcam device, desktop display or host-camera driver.

For a native run, set `NABU_ASL_CAMERA=browser` to use the same path.
The native default `host` preserves the local webcam demo and its MJPEG stream.
The static classifier and MediaPipe hand model are shipped in `asl/`.
Dynamic verification requires an additional compatible `asl_sign_model.p`.
For a pilot release, set the model bundle's optional `exercise_labels` list to
the words approved on a fresh session. The exercise catalog and draft creation
use this list. An empty list disables all dynamic exercises. Bundles that omit
the field retain their existing vocabulary coverage.

`GET /asl-api/camera` reports the configured source. In browser mode send a
fresh random UUIDv4 in the `X-ASL-Camera` header to `POST /asl-api/camera/open`,
then to `POST /asl-api/camera/frame` with a raw `image/jpeg` body. The response
has the existing ASL state shape. Use the same header for state, transcript
edits and exercise drafts, and post to `/asl-api/camera/close` when finished.
Treat the header as private. The catalog and idle service status are public.
Word checks still require an explicit submit. Sessions live in one API process
(the supplied Docker command runs one worker). Eight sessions can be open at
once. Abandoned sessions expire after two minutes of inactivity.
