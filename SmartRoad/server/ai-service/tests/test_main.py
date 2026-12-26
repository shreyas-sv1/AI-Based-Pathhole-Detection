import io
import asyncio
import os
import subprocess
import tempfile
import uuid
import unittest
from unittest.mock import patch

import httpx
from fastapi import HTTPException
from PIL import Image

import main


def image_bytes():
    buffer = io.BytesIO()
    Image.new("RGB", (128, 128), color=(96, 96, 96)).save(buffer, format="PNG")
    return buffer.getvalue()


class DetectionApiTests(unittest.TestCase):
    def request(self, method, path, **kwargs):
        async def send():
            transport = httpx.ASGITransport(app=main.app)
            async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
                return await client.request(method, path, **kwargs)

        return asyncio.run(send())

    def test_health_reports_model_readiness(self):
        response = self.request("GET", "/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["ready"], response.json()["model_loaded"])
        self.assertTrue(response.json()["model_loaded"])

    def test_valid_image_returns_consistent_detection_contract(self):
        response = self.request(
            "POST",
            "/detect",
            files={"file": ("road.png", image_bytes(), "image/png")},
            data={"lat": "0", "lng": "0"},
        )

        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()
        self.assertEqual(payload["count"], len(payload["detections"]))
        self.assertEqual((payload["lat"], payload["lng"]), (0.0, 0.0))
        for detection in payload["detections"]:
            self.assertIn("severity_score", detection)
            self.assertIn("severity_method", detection)

    def test_invalid_image_is_rejected(self):
        response = self.request(
            "POST",
            "/detect",
            files={"file": ("road.png", b"not an image", "image/png")},
        )
        self.assertEqual(response.status_code, 400)

    def test_inference_requires_backend_auth_in_production(self):
        with patch.object(main, "IS_PRODUCTION", True), patch.object(main, "AI_API_KEY", "s" * 40):
            protected = self.request(
                "POST",
                "/detect",
                files={"file": ("road.png", image_bytes(), "image/png")},
            )
            health = self.request("GET", "/health")
        self.assertEqual(protected.status_code, 401)
        self.assertEqual(health.status_code, 200)

    def test_configured_backend_key_is_enforced_outside_production(self):
        with patch.object(main, "IS_PRODUCTION", False), patch.object(main, "AI_API_KEY", "s" * 40):
            protected = self.request("POST", "/detect")
        self.assertEqual(protected.status_code, 401)

    def test_upload_limit_and_coordinate_pair_validation(self):
        with self.assertRaises(main.HTTPException) as upload_error:
            main.read_upload_limited(io.BytesIO(b"12345"), 4)
        self.assertEqual(upload_error.exception.status_code, 413)

        main.validate_coordinate_pair(0, 0)
        with self.assertRaises(main.HTTPException) as coordinate_error:
            main.validate_coordinate_pair(0, None)
        self.assertEqual(coordinate_error.exception.status_code, 400)
        with self.assertRaises(main.HTTPException):
            main.validate_coordinate_pair(float("nan"), 0)

    def test_video_delete_rejects_invalid_names_and_removes_generated_video(self):
        with self.assertRaises(HTTPException) as invalid_error:
            main.delete_annotated_video("../outside.mp4")
        self.assertEqual(invalid_error.exception.status_code, 400)

        filename = f"{uuid.uuid4().hex}.mp4"
        file_path = os.path.join(main.UPLOAD_DIR, filename)
        with open(file_path, "wb") as video_file:
            video_file.write(b"test")
        try:
            response = self.request("DELETE", f"/video-uploads/{filename}")
            self.assertEqual(response.status_code, 204)
            self.assertFalse(os.path.exists(file_path))
        finally:
            if os.path.exists(file_path):
                os.remove(file_path)

    def test_video_h264_encoding_keeps_mp4v_when_ffmpeg_is_missing(self):
        with tempfile.NamedTemporaryFile(delete=False, suffix=".mp4") as video_file:
            video_file.write(b"mp4v video")
            video_path = video_file.name
        try:
            with patch.object(main.shutil, "which", return_value=None):
                with self.assertLogs("pothole-ai", level="WARNING"):
                    self.assertFalse(main.reencode_video_h264(video_path))
            with open(video_path, "rb") as video_file:
                self.assertEqual(video_file.read(), b"mp4v video")
        finally:
            os.remove(video_path)

    def test_video_h264_encoding_replaces_mp4v_output_when_ffmpeg_succeeds(self):
        with tempfile.NamedTemporaryFile(delete=False, suffix=".mp4") as video_file:
            video_file.write(b"mp4v video")
            video_path = video_file.name

        def fake_ffmpeg(command, **_kwargs):
            with open(command[-1], "wb") as encoded_file:
                encoded_file.write(b"h264 video")

        try:
            with patch.object(main.shutil, "which", return_value="ffmpeg"):
                with patch.object(main.subprocess, "run", side_effect=fake_ffmpeg) as run:
                    self.assertTrue(main.reencode_video_h264(video_path))
            self.assertIn("libx264", run.call_args.args[0])
            with open(video_path, "rb") as video_file:
                self.assertEqual(video_file.read(), b"h264 video")
        finally:
            os.remove(video_path)

    def test_video_job_guard_rejects_a_second_video(self):
        main.VIDEO_JOB_LOCK.acquire()
        try:
            with self.assertRaises(HTTPException) as error:
                main.detect_video(file=None)
            self.assertEqual(error.exception.status_code, 429)
            self.assertIn("already running", error.exception.detail)
        finally:
            main.VIDEO_JOB_LOCK.release()

    def test_safety_limits_reject_nonpositive_environment_values(self):
        with patch.dict("os.environ", {"MAX_VIDEO_SIZE_MB": "0"}):
            with self.assertRaisesRegex(ValueError, "MAX_VIDEO_SIZE_MB"):
                main.positive_int_env("MAX_VIDEO_SIZE_MB", 100)

    def test_severity_heuristic_is_bounded_for_standard_configuration(self):
        with patch.dict(main.CONFIG, {
            "severity_heuristic": {
                "weights": {"area_ratio": 0.5, "confidence": 0.25, "proximity_y": 0.25},
                "score_thresholds": {"high": 0.45, "medium": 0.20},
            },
        }):
            low_score = main.severity_score(0, 0, 0)
            high_score = main.severity_score(0.15, 1, 1)
            self.assertEqual(main.severity_from_score(low_score), "low")
            self.assertEqual(main.severity_from_score(high_score), "high")


    def test_exif_coordinates_and_sign(self):
        image = Image.new('RGB', (12,12))
        gps = {1:"S", 2:(12,30,0), 3:"W", 4:(77,15,0)}
        from PIL.TiffImagePlugin import IFDRational
        exif = Image.Exif()
        for key in (2,4):
            gps[key] = tuple(map(IFDRational, gps[key]))
        exif[0x8825] = gps
        buf = io.BytesIO()
        image.save(buf, "JPEG", exif=exif)
        image = Image.open(buf)
        self.assertEqual(main.exif_gps(image), (-12.5,-77.25))

    def test_invalid_video_container(self):
        response = self.request("POST","/detect-video",files={"file":("fake.mp4",b"hello"*500,"video/mp4")})
        self.assertEqual(response.status_code,400)

    def test_oriented_dimensions(self):
        buf = io.BytesIO()
        img = Image.new('RGB',(128,96))
        exif = img.getexif()
        exif[274] = 6
        img.save(buf,'JPEG',exif=exif)
        response = self.request("POST","/detect",files={"file":("road.jpg",buf.getvalue(),"image/jpeg")})
        self.assertEqual((response.json()['width'],response.json()['height']), (96,128))


if __name__ == "__main__":
    unittest.main()
