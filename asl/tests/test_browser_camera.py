import asyncio
from io import BytesIO
from uuid import UUID, uuid4

import httpx
import numpy as np
import pytest
from asl import browser_camera as camera
from asl import exercise_api
from asl.live_demo import create_demo
from fastapi import FastAPI
from PIL import Image


def jpeg(size=(64, 48)):
    # Asymmetric colors catch accidental mirroring or a BGR/RGB swap.
    picture = Image.new("RGB", size, "red")
    picture.paste("blue", (size[0] // 2, 0, *size))
    sink = BytesIO()
    picture.save(sink, "JPEG")
    return sink.getvalue()


def test_decoded_pixels_are_unmirrored_bgr():
    pixels = camera.decode_frame(jpeg())
    assert pixels.shape == (48, 64, 3)
    assert np.argmax(pixels[20, 4]) == 2
    assert np.argmax(pixels[20, -4]) == 0


def test_browser_capture_without_camera_device(monkeypatch):
    def no_device(*args):
        pytest.fail("browser capture tried to open the server camera")

    monkeypatch.setattr(camera.cv2, "VideoCapture", no_device)
    app = FastAPI()
    app.include_router(camera.router)
    app.include_router(exercise_api.router)
    app.state.asl_source = "browser"
    app.state.asl_demo = create_demo()
    pool = app.state.asl_cameras = camera.BrowserCameras(app.state.asl_demo)
    a, b = ({"X-ASL-Camera": str(uuid4())} for _ in range(2))
    path = "/asl-api/camera"
    headers = {**a, "Content-Type": "image/jpeg"}
    draft_path = "/asl-api/exercises"
    body = {"session_id": str(uuid4()), "exercise_id": "names-spell-nabu"}

    async def check():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                     base_url="http://test") as client:
            assert (await client.get(path)).json() == {"source": "browser"}
            assert (await client.post(path + "/open")).status_code == 400
            assert (await client.post(draft_path, json=body)).status_code == 409
            for header in (a, a, b):
                assert (await client.post(path + "/open", headers=header)).is_success
            assert len(pool.sessions) == 2
            assert (await client.post(draft_path, headers=a, json=body)).is_success
            draft = draft_path + "/" + body["session_id"]
            assert (await client.get(draft, headers=b)).status_code == 404
            assert (await client.post(draft + "/submit", headers=a)).status_code == 503
            frame = path + "/frame"
            assert (await client.post(frame, headers=a, content=b"x")).status_code == 415
            for invalid, status in [(b"x", 422), (jpeg((650, 5)), 413),
                                    (bytes(camera.MAX_BYTES + 1), 413)]:
                assert (await client.post(frame, headers=headers, content=invalid)
                        ).status_code == status
            result = await client.post(frame, headers=headers, content=jpeg())
            assert result.is_success, result.text
            assert result.json()["mode"] == "no_hand"
            assert (await client.get(draft, headers=a)).json()["capture_error"] is None
            first = pool.get(UUID(a["X-ASL-Camera"]))
            assert first.demo.jpeg is None
            first.demo.last_frame_at -= camera.STALE_SECONDS + 1
            assert (await client.post(draft + "/submit", headers=a)).status_code == 503
            for _ in range(2):
                assert (await client.post(path + "/close", headers=a)).is_success
            assert first.closed and first.detector is None
            assert (await client.post(frame, headers=headers, content=jpeg())).status_code == 404
            second = pool.get(UUID(b["X-ASL-Camera"]))
            second.touched -= camera.IDLE_SECONDS
            pool.expire()
            assert second.closed and not pool.sessions

    try:
        asyncio.run(check())
    finally:
        pool.expire(shutdown=True)
