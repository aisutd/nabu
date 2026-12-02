# Nabu

Nabu is a language-learning prototype with English lessons, reusable speaking activities, and experimental mouth-movement analysis. It also includes a separate handwriting/OCR API and tester. The web app uses a shared cookie-inspired theme with Nunito body text and Fredoka headings.

## What works today

| Area | Current implementation |
| --- | --- |
| Learning interface | Responsive React app with Learn, Lessons, Pronunciation, ASL, Handwriting, Profile, and Settings navigation. |
| English lessons | Picture matching, contextual word meanings, sentence-building tiles, and a pronunciation lesson using **bad, back, bail, June, and Kent**. |
| Lesson progress | Answer checking, retries, summaries, and same-browser resume through `localStorage`. In “Say it aloud,” Continue requires a recognized-word match; Skip remains available. |
| Speaking activities | Video or microphone-only recording, uploads, visible/hidden references, expected-word or sentence checks, free-response transcription, feedback, and retry. |
| Pronunciation analysis | Whisper transcription, MediaPipe lip landmarks, geometric comparison with dynamic time warping, feedback, plots, and a PyTorch mouth-motion encoder. |
| Handwriting tools | Separate FastAPI image-upload endpoints for PaddleOCR text recognition and geometric handwriting error detection, plus a browser tester. |
| Native projects | Capacitor Android and iOS wrappers for the built web app. |

The ASL and Handwriting tools use the unified backend. The “Sign it” and “Write it down” lessons use the same ASL recognition and handwriting review endpoints. Learn and Profile show progress stored in the current browser, and Settings saves preferences locally. Profile account controls are a demonstration. There is no account authentication, database-backed learner history, or cross-device progress sync yet.

**Model interpretation:** the neural encoder returns experimental embedding similarity, not pronunciation accuracy or a percentage. Transcription matches indicate recognized words matched the prompt; they do not establish phonetic accuracy. Lesson completion is not a validated pronunciation grade.

## Technology

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS 4, browser MediaRecorder/Fetch APIs, ESLint.
- **Mobile wrappers:** Capacitor 8.
- **Backend:** Python, FastAPI, Uvicorn, FFmpeg.
- **Speaking/vision:** faster-whisper, MediaPipe, OpenCV, NumPy, Matplotlib, PyTorch.
- **Handwriting:** PaddleOCR/PaddlePaddle, Pillow, SciPy, svgpathtools, bundled Noto fonts.

PostgreSQL, Supabase, GPT, and ElevenLabs are not required by the current workflows.

## Local setup

Run Python commands from the **repository root**. The package directory is spelled **`pronounciation`**; preserve that spelling in commands and imports.

### Prerequisites

- Python with `venv` and pip. Local development has used Python 3.12; availability of the pinned ML packages depends on your platform and Python version.
- Node.js **22.12+** in the 22.x line, or a newer compatible LTS release, and npm. This covers the installed Vite and Capacitor CLI engine requirements.
- FFmpeg on `PATH`, including the `libx264` encoder.
- A browser with MediaRecorder support. Recording needs **localhost or HTTPS** and camera/microphone permission.

For missing system tools on macOS with Homebrew:

```bash
brew install python node git ffmpeg
```

Check the tools:

```bash
python3 --version
node --version
npm --version
ffmpeg -version
ffmpeg -encoders
```

FFmpeg and Node are system tools; installing `requirements.txt` does not install them.

### Install dependencies

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements.txt

cd UI
npm ci
cd ..
```

On Windows, activate the environment with `.venv\Scripts\Activate.ps1` in PowerShell instead of `source`.

The Python requirements cover both pronunciation and handwriting, including their ML dependencies. A fresh install of the complete pinned environment has not been verified on every platform. The file currently includes both `opencv-python` and `opencv-contrib-python`, which share the `cv2` namespace.

### Required model and reference assets

| Asset | Expected location | Notes |
| --- | --- | --- |
| MediaPipe face landmarker | `pronounciation/models/face_landmarker.task` | Required for mouth analysis; excluded from Git. |
| MediaPipe face detector | `pronounciation/models/blaze_face_full_range.tflite` | Required for mouth analysis; excluded from Git. |
| Neural checkpoint | `pronounciation/nabu_multivsr_overnight_b0050.pt` | Included in this repository; select it with the environment variable below. |
| Curated reference videos | `pronounciation/reference_videos/` | 20 H.264 MP4s ship with the backend for Pronunciation and five speaking lessons. |
| Demo reference videos | `pronounciation/test_data/video/` | The five browser-compatible clips below are included in this repository. |

Obtain the MediaPipe assets separately from the project/model source and place them at the paths above. Normal multiple-choice and sentence lessons do not need them.

The current reference catalog expects these browser-compatible files:

```text
bad_browser.mp4
back_browser.mp4
bail_browser.mp4
june_browser.mp4
Kent_browser.mp4
```

The 20 curated clips are from Confusable-100 Lipreading by diddmstjr. They were resized and re-encoded as H.264 MP4s and are silent. Learners can use **Listen** to hear a browser-generated English pronunciation. The clips are licensed under CC BY-NC-SA 4.0 for noncommercial use. [Dataset](https://huggingface.co/datasets/diddmstjr/confusable-100-lipreading) · [License](https://creativecommons.org/licenses/by-nc-sa/4.0/)

For a demo, open **Pronunciation**, select **With visual reference**, and choose **ball**. In **Lessons → Foundations → Say it aloud**, the same clip follows the three original prompts. Four more words each follow the original prompts in **Say an introduction**, **Say a request**, **Say your routine**, and **Say a café order**. Learners who have already completed those lessons can replay them from the lesson summary.

Only installed reference files appear in the practice library. The current demo clips are silent visual references and are labeled accordingly; conversion cannot add missing audio.

To convert an existing clip while preserving any audio, replace the example filenames below:

```bash
ffmpeg -n -i input.mp4 -map 0:v:0 -map '0:a:0?' \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -movflags +faststart output_browser.mp4
```

Whisper may download `small.en` on first transcription. PaddleOCR may download its model on the first OCR request. Allow network access, disk space, and startup time for those downloads.

## Run the web app

### Terminal 1: all backends

From the repository root:

```bash
source .venv/bin/activate
python run_backends.py
```

One FastAPI server serves all three features on port 8000. Route definitions are in `run_backends.py`, and interactive documentation is available at <http://127.0.0.1:8000/docs>. Press Ctrl+C to stop the server.

The server defaults to the bundled mouth checkpoint. Set `NABU_MOUTH_CHECKPOINT` before starting it to use another checkpoint.

Compatible neural checkpoints require `training_mode="multivsr-finetune"`, input shape `(29, 40, 3)`, and matching `MouthEncoder` weights. Baseline checkpoints from `mouth_training.py` use different training modes and are not accepted by the API as currently written.

### Terminal 2: frontend

```bash
cd UI
npm run dev
```

Open the URL Vite prints, normally <http://localhost:5173>.

- `#/home`: learning homepage.
- `#/lesson`: English lesson hub and saved progress.
- `#/lesson/say-it-aloud`: pronunciation lesson.
- `#/pronunciation`: standalone practice lab with diagnostic output.

Normal lessons run without the Python backend. Speaking reviews require it. Vite proxies the pronunciation, handwriting, and ASL routes to port 8000. Keep both terminals running to use all three practice tabs.

## Speaking workflow and reuse

```text
Exercise prompt → record/upload → shared speaking API
  ├─ transcription and optional expected-text matching
  ├─ geometric mouth comparison, when supported
  └─ experimental neural similarity, when supported
→ combined feedback → retry, continue, or explicit lesson skip
```

Use the shared component in other exercises:

```tsx
import SpeakingActivity from './components/speaking/SpeakingActivity'

<SpeakingActivity
  exerciseId="say-back"
  capture="video"
  showReference={false}
  onComplete={(result) => {
    // The parent lesson owns saving progress and deciding when to continue.
    console.log(result)
  }}
/>
```

Server-owned exercise answers are defined in `pronounciation/service/speaking.py`. Hiding the reference affects presentation, not backend reference selection. Audio-only activities request no camera access. Free-response activities have no expected answer and return `match: null`.

The neural path supports isolated-word video clips up to five seconds, with a detectable mouth at every sampled frame. The default single-word video capture stops around 4.5 seconds. Audio-only tasks, sentences, unknown-reference words, and free speech explicitly skip unsupported mouth checks. Failed checks preserve other available results; completion callbacks may contain partial results.

See the [speaking integration guide](UI/src/components/speaking/README.md) for all props, result handling, sentence/free-response examples, and parent reset callbacks.

### Main API routes

| Routes | Purpose |
| --- | --- |
| `POST /speaking/recordings`, `POST /speaking/review` | Shared audio/video upload, task resolution, analysis, and feedback. |
| `GET /speaking/exercises/{exercise_id}` | Server-owned exercise configuration. |
| `GET /practice`, `GET /practice/{word}/video` | Installed reference library and previews. |
| `POST /recordings`, `POST /recordings/{recording_id}/transcription` | Standalone video upload and expected-text check. |
| `POST /comparisons`, `POST /comparisons/neural` | Geometric/combined or neural-only comparisons. |
| `POST /practice/review` | Earlier combined practice-review API, retained for compatibility. |
| `GET /languages` | Transcription support and mouth model availability by language. |
| `GET /models/mouth`, `GET /media/...` | Model metadata and generated media. |

The standalone transcription, comparison, practice review, and model metadata routes accept a `language` query parameter and default to English. The Pronunciation tab uses the backend's language list. In any of the three practice languages, translate a word or phrase, listen, then record a microphone take. Source language is detected automatically and can be chosen manually for ambiguous text. Detection and translation use supported desktop browser APIs, which can download a language pack on first use. The word index collects translated prompts and retains practiced prompts in the current browser. The studio supports English, Spanish, and French as practice targets. English provides video references, and Spanish and French have audio practice, pronunciation lessons for greetings, and the same seven-rank lesson map as English. Non-English transcription uses `NABU_WHISPER_MULTILINGUAL_MODEL` (default `base` for faster practice reviews), which may download weights on first use.

The backend requires 400 training clips per language for multilingual mouth models by default. The backend exposes English, Spanish, and French for speech transcription and mouth-model comparisons. Set `NABU_MIN_LANGUAGE_TRAIN_CLIPS` before startup to override the threshold, and check `GET /languages` for the running backend's capabilities.

Use `/docs` for the exact fields and response shapes.

## ASL and handwriting

- ASL tab: <http://localhost:5173/#/asl>
- ASL demo: <http://127.0.0.1:8000/asl-demo>
- Handwriting tab: <http://localhost:5173/#/handwriting>
- Handwriting tester: <http://127.0.0.1:8000/tester/>

ASL uses the webcam on the machine running Python, which may require camera permission for your terminal. The bundled letter model enables fingerspelling. To recognize supported words, place a trained `asl_sign_model.p` in `asl/`.

In the Handwriting tab, select a PNG and enter a reference character. Find errors highlights stroke differences and Grade handwriting shows estimated shape similarity. In the standalone tester, upload a handwriting image and test `POST /ocr/text`, `POST /ocr/tuple`, or `POST /ocr/errorfinder/findError`. The error finder compares image/SVG ink points with expected text rendered using bundled fonts.

If startup reports `No module named 'paddle'`, install the **`paddlepaddle`** distribution into the same active Python environment; the import and package names differ. Confirm the remaining handwriting dependencies were installed from `requirements.txt` too.

## Checks

Frontend, from `UI/`:

```bash
npm run test:lessons
npm run lint
npm run build
```

Backend, from the repository root in the activated environment:

```bash
python -m unittest discover -s tests -p 'test_*.py'
```

Backend tests cover feedback, partial failures, references, audio normalization, and shared speaking behavior. Frontend tests cover lesson content/progress and speaking continuation versus explicit skipping. Tests using mocked analysis do not validate neural model quality or replace real browser camera/microphone testing.

## Desktop recording and model development

Desktop collection requires a camera, microphone, and a graphical environment for OpenCV windows:

```bash
python -m pronounciation.capture.test_webcam
python -m pronounciation.analysis.compare --help
```

The collector saves labeled landmarks, WAV audio, and MP4 video under `pronounciation/test_data/`. Desktop recording IDs are integers; API upload IDs are UUIDs. `check_confidence.py` and `view_trim.py` review collected recordings. FFmpeg converts saved audiovisual recordings to H.264/AAC for browser playback.

Model/data tooling includes:

- `preprocess_recordings.py`, `export_csv.py`, `export_normalized_csv.py`: older NPZ normalization/resampling and CSV exports. The live recorder's `dataset.csv` is not a direct input to that NPZ workflow.
- `preprocess_hug_landmarks.py`, `preprocess_hug.py`, `huggingFaceTest.py`: Hugging Face metadata, video, and landmark experiments.
- `preprocess_multivsr.py`, `preprocess_multi.py`, `multivsr_batch.py`, `download_videos.py`: MultiVSR processing, source downloading, and ingestion utilities.
- `mouth_training.py`: BiGRU encoder, contrastive training, and embedding comparison.
- `train_multivsr.py`, `overnight_multivsr.py`: MultiVSR fine-tuning and incremental ingestion/training orchestration.
- `repair_nabu_after_training.py`, `repair_nabu_overnight_state.py`: research-state repair utilities; inspect paths and intended changes before running them.

Training/download scripts have dataset-specific inputs and, in several cases, Windows-specific defaults. Inspect each script's arguments and local paths before running it. Optional source downloading uses `yt-dlp`, which is not included in the main requirements; the legacy downloader also imports `executor`. These research dependencies are not needed to use the lesson frontend or run a provided checkpoint.

Detailed commands and data formats are in [notes.txt](notes.txt) and [pronounciation/file and roles.txt](pronounciation/file%20and%20roles.txt).

## Production and native builds

```bash
cd UI
npm run build
npm run preview
```

`preview` serves the built frontend locally. Set `VITE_API_BASE_URL` to a reachable backend **before building**, and configure the backend's comma-separated `NABU_ALLOWED_ORIGINS` for the frontend origin. Vite proxies API requests during development and preview. For a same-origin deployment, forward the API paths to the unified FastAPI server with their paths intact. Use the ASL demo with a local, trusted deployment because the service shares the host webcam stream and transcript across clients. `UI/.env.production` is local/ignored; don't assume another checkout has it. Fonts load through Google Fonts with system fallbacks.

For native wrappers, after building in `UI/`:

```bash
npx cap sync android
npx cap open android
# On macOS with Xcode:
npx cap sync ios
npx cap open ios
```

Android needs Android Studio, its SDK, and a compatible JDK; iOS needs Xcode. Native apps must reach a backend address accessible from the device—localhost on a phone is the phone itself.

## Docker

`docker compose up --build` runs both halves of the app: the `backend` service (`Dockerfile`: installs `requirements.txt` with CPU-only PyTorch plus FFmpeg, then runs `uvicorn run_backends:app` on port 8000) and the `frontend` service (`UI/Dockerfile`: `npm ci`, then `npm run dev` on port 5173, proxying API routes to the backend via `NABU_BACKEND_PROXY`). Open <http://localhost:5173>.

- `pronounciation/models/` and `pronounciation/test_data/` are bind-mounted from the host, so place the MediaPipe assets there as described above.
- Mouth and neural pronunciation checks also need the reference clips (`bad_browser.mp4`, `back_browser.mp4`, `bail_browser.mp4`, `june_browser.mp4`, `Kent_browser.mp4`) in `pronounciation/test_data/video/` on the host. Without them those checks are skipped with "No installed reference for this word"; speech transcription still runs.
- Whisper/PaddleOCR model downloads persist in the `model-cache` volume.
- ASL runs in browser-camera mode (`NABU_ASL_CAMERA=browser`): the learner's browser sends frames to the backend, so no camera device is needed in the container.
- Source is copied into the images, so rebuild (`docker compose up --build`) after code changes.

## Repository map

```text
UI/
  src/pages/                 Homepage, lesson routing, and feature pages
  src/components/lessons/    Lesson hub, questions, previews, and summaries
  src/components/speaking/   Reusable recording/review/retry UI
  src/data/                  English lesson content and saved-progress rules
  src/hooks/                 Speaking, practice, and lesson state
  src/api/                   Typed backend clients
  src/index.css              Shared theme tokens and typography
  tests/                     Lesson tests
  android/, ios/             Capacitor native projects
pronounciation/
  service/                   Pronunciation and speaking handlers and learner feedback
  analysis/                  Mouth tracking, comparison, transcription, and video input
  capture/                   Desktop recording and recording review
  datasets/                  Dataset inspection, preprocessing, and export
  training/                  Mouth encoder training and checkpoint tools
handwriting/ocr/             OCR API, error finder, fonts, and separate tester
tests/                       Python API/workflow tests
requirements.txt             Python dependencies
notes.txt                    Detailed development notes and run guides
```
