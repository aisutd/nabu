"""Ephemeral per-browser tracking for the unified ASL API."""

from io import BytesIO
from threading import Lock
from time import monotonic, monotonic_ns
from uuid import UUID

import cv2
import numpy as np
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from PIL import Image
from starlette.concurrency import run_in_threadpool

from .asl_core import MAX_FRAME_GAP_SECONDS, HandPair, HybridRecognizer, detect_frame
from .live_demo import BASE_DIR, LiveDemo, make_video_detector

router = APIRouter(prefix="/asl-api/camera", tags=["ASL"])
MAX_BYTES = 512 * 1024
MAX_EDGE = 640
MAX_CAMERAS = 8
IDLE_SECONDS = 120
STALE_SECONDS = 2
RANDOM_UUID_VERSION = 4


def camera_key(request):
    try:
        key = UUID(request.headers.get("X-ASL-Camera", ""))
    except ValueError as exc:
        raise HTTPException(400, "A browser camera session is required.") from exc
    if key.version != RANDOM_UUID_VERSION:
        raise HTTPException(400, "Use a random camera session ID.")
    return key


def decode_frame(payload):
    try:
        with Image.open(BytesIO(payload), formats=["JPEG"]) as image:
            if max(image.size) > MAX_EDGE:
                raise HTTPException(413, "Camera frame dimensions are too large.")
            return cv2.cvtColor(np.asarray(image.convert("RGB")), cv2.COLOR_RGB2BGR)
    except (OSError, ValueError, Image.DecompressionBombError) as exc:
        raise HTTPException(422, "The camera frame is not a readable JPEG.") from exc


class BrowserCamera:
    def __init__(self, template):
        model = template.recognizer
        self.demo = LiveDemo(HybridRecognizer(model.letter_bundle, model.sign_bundle),
                             template.model_error)
        self.demo.browser = True
        self.lock = Lock()
        self.touched = monotonic()
        self.detector = None
        self.timestamp = -1
        self.closed = False

    def close(self):
        with self.lock:
            self.closed = True
            if self.detector is not None:
                self.detector.close()
                self.detector = None

    def recognize(self, payload):
        with self.lock:
            if self.closed:
                raise HTTPException(410, "Camera session has closed.")
            try:
                frame = decode_frame(payload)
                if self.detector is None:
                    self.detector = make_video_detector(
                        BASE_DIR / "hand_landmarker.task", num_hands=2 if self.demo.paired else 1
                    )
                last = self.demo.last_frame_at
                if last is not None and monotonic() - last > MAX_FRAME_GAP_SECONDS:
                    self.demo._set_error("Camera interrupted.")
                self.timestamp = max(monotonic_ns() // 1_000_000, self.timestamp + 1)
                result = detect_frame(self.detector, frame, self.timestamp)
                hands = result.hand_landmarks
                landmarks = HandPair.from_result(result) if self.demo.paired else next(
                    iter(hands), None
                )
                height, width = frame.shape[:2]
                self.demo.observe(landmarks, width, height)
                return self.demo.snapshot()
            except HTTPException:
                self.demo._set_error("Camera frame could not be read.")
                raise
            except Exception as exc:
                self.demo._set_error("Camera recognition is unavailable.")
                raise HTTPException(503, "Camera recognition is unavailable.") from exc


class BrowserCameras:
    def __init__(self, template):
        self.template = template
        self.lock = Lock()
        self.sessions = {}

    def expire(self, shutdown=False):
        with self.lock:
            idle = [key for key, camera in self.sessions.items()
                    if shutdown or monotonic() - camera.touched >= IDLE_SECONDS]
            expired = [self.sessions.pop(key) for key in idle]
        for camera in expired:
            camera.close()

    def get(self, key, create=False):
        with self.lock:
            if key not in self.sessions:
                if not create:
                    raise HTTPException(404, "Camera session expired. Start it again.")
                if self.template is None:
                    raise HTTPException(503, "ASL recognition is unavailable.")
                if len(self.sessions) >= MAX_CAMERAS:
                    raise HTTPException(429, "All camera sessions are busy. Try again shortly.")
                self.sessions[key] = BrowserCamera(self.template)
            camera = self.sessions[key]
            camera.touched = monotonic()
            return camera

    def close(self, key):
        with self.lock:
            camera = self.sessions.pop(key, None)
        if camera:
            camera.close()


def request_demo(request, *, allow_idle=False):
    if "X-ASL-Camera" in request.headers:
        return request.app.state.asl_cameras.get(camera_key(request)).demo
    if getattr(request.app.state, "asl_source", "host") == "browser" and not allow_idle:
        raise HTTPException(409, "Start a browser camera session first.")
    return request.app.state.asl_demo


def frame_missing(demo):
    return demo.last_frame_at is None or monotonic() - demo.last_frame_at > STALE_SECONDS


@router.get("")
def source(request: Request):
    return {"source": request.app.state.asl_source}


@router.post("/open")
def open_camera(request: Request):
    request.app.state.asl_cameras.get(camera_key(request), create=True)
    return {"ok": True}


@router.post("/close")
def close_camera(request: Request):
    request.app.state.asl_cameras.close(camera_key(request))
    return {"ok": True}


@router.post("/frame")
async def camera_frame(request: Request):
    camera = request.app.state.asl_cameras.get(camera_key(request))
    if request.headers.get("content-type", "").lower() != "image/jpeg":
        raise HTTPException(415, "Send a JPEG camera frame.")
    payload = bytearray()
    async for chunk in request.stream():
        if len(payload) + len(chunk) > MAX_BYTES:
            raise HTTPException(413, "Camera frame is too large.")
        payload.extend(chunk)
    state = await run_in_threadpool(camera.recognize, payload)
    return JSONResponse(state, headers={"Cache-Control": "no-store"})
