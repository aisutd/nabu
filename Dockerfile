# Nabu unified backend (pronunciation, handwriting, ASL) served by Uvicorn.
FROM python:3.12-slim

# Learner devices supply frames. No camera device is needed in the container.
ENV NABU_ASL_CAMERA=browser \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

# ffmpeg: video/audio conversion; libgl1 + libglib2.0-0: OpenCV/MediaPipe;
# libportaudio2: sounddevice import.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg libgl1 libglib2.0-0 libportaudio2 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install dependencies first so this layer is cached between source edits.
# CPU-only torch avoids pulling several GB of CUDA wheels.
COPY requirements.txt .
RUN pip install --upgrade pip \
    && pip install torch --index-url https://download.pytorch.org/whl/cpu \
    && pip install -r requirements.txt

COPY . .

EXPOSE 8000
CMD ["uvicorn", "run_backends:app", "--host", "0.0.0.0", "--port", "8000"]
