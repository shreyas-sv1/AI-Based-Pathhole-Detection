import io
import os
import json
import logging
import math
import hmac
import re
import shutil
import subprocess
import time
import threading
import uuid
import tempfile
from typing import Optional
import cv2
from fastapi import FastAPI, File, UploadFile, Form, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, JSONResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps
os.environ.setdefault("YOLO_AUTOINSTALL", "False")
from ultralytics import YOLO

IS_PRODUCTION = os.getenv("NODE_ENV") == "production"
AI_API_KEY = os.getenv("AI_API_KEY")
app = FastAPI(
    title="Pothole Detection API",
    version="2.0.0",
    docs_url=None if IS_PRODUCTION else "/docs",
    redoc_url=None if IS_PRODUCTION else "/redoc",
    openapi_url=None if IS_PRODUCTION else "/openapi.json",
)
if IS_PRODUCTION and (not AI_API_KEY or len(AI_API_KEY) < 32):
    raise RuntimeError("AI_API_KEY must contain at least 32 characters when NODE_ENV=production.")

allowed_origins = [
    origin.strip()
    for origin in os.getenv(
        "AI_ALLOWED_ORIGINS",
        "http://localhost:5173,http://localhost:5174,http://127.0.0.1:5173",
    ).split(",")
    if origin.strip()
]
if IS_PRODUCTION:
    if not allowed_origins or "*" in allowed_origins:
        raise RuntimeError("AI_ALLOWED_ORIGINS must contain exact origins in production.")
    if any(not origin.startswith("https://") for origin in allowed_origins):
        raise RuntimeError("AI_ALLOWED_ORIGINS must use HTTPS in production.")
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def require_backend_key(request: Request, call_next):
    protected_paths = {"/detect", "/detect/image", "/detect-image", "/detect-video"}
    is_video_delete = request.method == "DELETE" and request.url.path.startswith("/video-uploads/")
    if AI_API_KEY and (request.url.path in protected_paths or is_video_delete):
        supplied = request.headers.get("authorization", "")
        expected = f"Bearer {AI_API_KEY}"
        if not hmac.compare_digest(supplied.encode("utf-8"), expected.encode("utf-8")):
            return JSONResponse(status_code=401, content={"detail": "Backend authentication required."})
    return await call_next(request)


# Startup tracking & configuration
START_TIME = time.time()
upload_dir = os.getenv("VIDEO_UPLOAD_DIR", "uploads_video")
if not os.path.isabs(upload_dir):
    upload_dir = os.path.join(os.path.dirname(__file__), upload_dir)
UPLOAD_DIR = os.path.abspath(upload_dir)


def positive_int_env(name: str, default: int) -> int:
    try:
        value = int(os.getenv(name, str(default)))
    except ValueError as error:
        raise ValueError(f"{name} must be a positive integer.") from error
    if value < 1:
        raise ValueError(f"{name} must be a positive integer.")
    return value


SAMPLE_INTERVAL = positive_int_env("VIDEO_SAMPLE_INTERVAL", 1)
MODEL_PATH = os.getenv("MODEL_PATH", "best.pt")
CONFIG_PATH = os.getenv("CONFIG_PATH", "config.json")
MAX_IMAGE_SIZE_BYTES = positive_int_env("MAX_IMAGE_SIZE_MB", 10) * 1024 * 1024
MAX_VIDEO_SIZE_BYTES = positive_int_env("MAX_VIDEO_SIZE_MB", 100) * 1024 * 1024
MAX_IMAGE_PIXELS = positive_int_env("MAX_IMAGE_PIXELS", 20000000)
MODEL_LOCK = threading.Lock()
# Ultralytics trackers are shared by the model instance; only one video may use them at a time.
VIDEO_JOB_LOCK = threading.Lock()
logger = logging.getLogger("pothole-ai")

# Load heuristic configuration
CONFIG = {}
try:
    if os.path.exists(CONFIG_PATH):
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            CONFIG = json.load(f)
    else:
        alt_cfg = os.path.join(os.path.dirname(__file__), CONFIG_PATH)
        if os.path.exists(alt_cfg):
            with open(alt_cfg, "r", encoding="utf-8") as f:
                CONFIG = json.load(f)
        elif IS_PRODUCTION:
            raise FileNotFoundError(f"Required production configuration file not found: {CONFIG_PATH}")
        else:
            logger.warning("Configuration file %s was not found; using built-in defaults.", CONFIG_PATH)
except (OSError, json.JSONDecodeError) as error:
    logger.exception("Could not load configuration from %s", CONFIG_PATH)
    if IS_PRODUCTION:
        raise RuntimeError(f"Could not load required production configuration: {CONFIG_PATH}") from error
    CONFIG = {}
if not isinstance(CONFIG, dict):
    raise ValueError("Configuration file must contain a JSON object.")

os.makedirs(UPLOAD_DIR, exist_ok=True)


@app.delete("/video-uploads/{filename}")
def delete_annotated_video(filename: str):
    if not re.fullmatch(r"[a-f0-9]{32}\.mp4", filename):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid video identifier.")
    video_path = os.path.realpath(os.path.join(UPLOAD_DIR, filename))
    if os.path.dirname(video_path) != os.path.realpath(UPLOAD_DIR):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid video path.")
    if not os.path.isfile(video_path):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Video not found.")
    os.remove(video_path)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


app.mount("/video-uploads", StaticFiles(directory=UPLOAD_DIR), name="video-uploads")

# Load YOLO model
model = None
try:
    if os.path.exists(MODEL_PATH):
        model = YOLO(MODEL_PATH)
    else:
        # Fallback if in parent directory
        alt_path = os.path.join(os.path.dirname(__file__), MODEL_PATH)
        if os.path.exists(alt_path):
            model = YOLO(alt_path)
        elif IS_PRODUCTION:
            raise FileNotFoundError(f"Required production model file not found: {MODEL_PATH}")
        else:
            logger.warning("Model file %s was not found; inference endpoints will remain unavailable.", MODEL_PATH)
    if model is not None and (len(model.names) != 1 or "pothole" not in str(model.names[0]).lower()):
        model = None
        raise ValueError("Expected a single-class pothole detection checkpoint.")
except Exception as error:
    logger.exception("Could not load model from %s", MODEL_PATH)
    if IS_PRODUCTION:
        raise RuntimeError(f"Could not load required production model: {MODEL_PATH}") from error


def read_upload_limited(file, max_bytes: int) -> bytes:
    """Read an upload without allowing unbounded in-memory buffering."""
    data = bytearray()
    while True:
        remaining = max_bytes - len(data)
        chunk = file.read(min(1024 * 1024, remaining + 1))
        if not chunk:
            return bytes(data)
        data.extend(chunk)
        if len(data) > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Uploaded file exceeds the configured size limit.",
            )


def validate_coordinate_pair(lat: Optional[float], lng: Optional[float]) -> None:
    if (lat is None) != (lng is None):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Latitude and longitude must be supplied together.",
        )
    if lat is not None and (
        not math.isfinite(lat)
        or not math.isfinite(lng)
        or not -90 <= lat <= 90
        or not -180 <= lng <= 180
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Latitude or longitude is outside the valid geographic range.",
        )


# A tracker registers callbacks on its predictor. Never share it with still images.
def new_video_model():
    return YOLO(model.ckpt_path)

def reencode_video_h264(video_path: str) -> bool:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        logger.warning("ffmpeg was not found; keeping the MP4V video at %s", video_path)
        return False

    h264_path = f"{video_path}.h264.mp4"
    try:
        subprocess.run(
            [
                ffmpeg, "-y", "-i", video_path, "-an", "-c:v", "libx264",
                "-preset", "fast", "-crf", "23", "-pix_fmt", "yuv420p",
                "-movflags", "+faststart", h264_path,
            ],
            timeout=45, check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        os.replace(h264_path, video_path)
        return True
    except (OSError, subprocess.SubprocessError) as error:
        logger.warning("ffmpeg H.264 encoding failed; keeping the MP4V video: %s", error)
        return False
    finally:
        if os.path.exists(h264_path):
            try:
                os.remove(h264_path)
            except OSError:
                logger.warning("Could not remove temporary H.264 output %s", h264_path)


def severity_score(ratio: float, conf: float = 0.5, y_center: float = 0.5) -> float:
    """
    Return the configured 2D visual heuristic score; it is not a depth measurement.
    """
    heuristic_cfg = CONFIG.get("severity_heuristic", {})
    weights = heuristic_cfg.get("weights", {"area_ratio": 0.50, "confidence": 0.25, "proximity_y": 0.25})

    norm_area = min(1.0, max(0.0, ratio / 0.15))
    norm_conf = min(1.0, max(0.0, conf))
    norm_y = min(1.0, max(0.0, y_center))

    w_area = weights.get("area_ratio", 0.50)
    w_conf = weights.get("confidence", 0.25)
    w_y = weights.get("proximity_y", 0.25)

    return (norm_area * w_area) + (norm_conf * w_conf) + (norm_y * w_y)


def severity_from_score(score: float) -> str:
    heuristic_cfg = CONFIG.get("severity_heuristic", {})
    thresholds = heuristic_cfg.get("score_thresholds", {"high": 0.45, "medium": 0.20})
    if score >= thresholds.get("high", 0.45):
        return "high"
    elif score >= thresholds.get("medium", 0.20):
        return "medium"
    return "low"


def severity(ratio: float, conf: float = 0.5, y_center: float = 0.5) -> str:
    return severity_from_score(severity_score(ratio, conf, y_center))


def to_deg(v, ref):
    """Convert GPS coordinates from EXIF format to degrees."""
    d = float(v[0]) + float(v[1]) / 60 + float(v[2]) / 3600
    return -d if ref in ("S", "W") else d


def exif_gps(img: Image.Image):
    """Extract latitude and longitude from image EXIF metadata if present."""
    try:
        exif = img.getexif()
        if not exif:
            return None, None
        gps = exif.get_ifd(0x8825)
        if gps and gps.get(1) in ("N", "S") and gps.get(3) in ("E", "W") and 2 in gps and 4 in gps:
            lat = to_deg(gps[2], gps.get(1, "N"))
            lng = to_deg(gps[4], gps.get(3, "E"))
            if -90 <= lat <= 90 and -180 <= lng <= 180:
                return lat, lng
    except Exception:
        pass
    return None, None


ALLOWED_IMAGE_MIMES = {
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
    "image/bmp",
    "application/octet-stream"  # Some clients omit explicit image mime
}

ALLOWED_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


def validate_and_open_image(file_bytes: bytes, filename: Optional[str] = None, content_type: Optional[str] = None) -> Image.Image:
    """Validate image MIME/extension and file integrity, raising HTTP exceptions on failure."""
    if not file_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty."
        )

    if filename:
        ext = os.path.splitext(filename)[1].lower()
        if ext and ext not in ALLOWED_IMAGE_EXTS:
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail=f"Unsupported image file extension: {ext}. Allowed: {', '.join(sorted(ALLOWED_IMAGE_EXTS))}"
            )

    try:
        if content_type and content_type.lower() not in ALLOWED_IMAGE_MIMES:
            raise HTTPException(415, "Unsupported image type.")
        img = Image.open(io.BytesIO(file_bytes), formats=("JPEG", "PNG", "WEBP", "BMP"))
        if img.width * img.height > MAX_IMAGE_PIXELS:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Image dimensions exceed the configured pixel limit.",
            )
        if img.format not in {"JPEG", "WEBP", "PNG", "BMP"} or getattr(img, "is_animated", False):
            raise HTTPException(415, "Use a still JPG, PNG, BMP or WebP file.")
        img.verify()
        # Re-open after verify() because verify() empties buffer
        img = Image.open(io.BytesIO(file_bytes), formats=("JPEG", "PNG", "WEBP", "BMP"))
        img.load()
        return img
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The uploaded file is not a valid or readable image."
        )


@app.get("/health")
def health():
    """System health check endpoint reporting model status and uptime."""
    is_loaded = model is not None
    return JSONResponse(
        status_code=status.HTTP_200_OK if is_loaded else status.HTTP_503_SERVICE_UNAVAILABLE,
        content={
            "status": "healthy" if is_loaded else "degraded",
            "ready": is_loaded,
            "model_loaded": is_loaded,
            "classes": list(model.names.values()) if is_loaded else [],
            "uptime_seconds": round(time.time() - START_TIME, 2),
            "version": "2.0.0",
        },
    )


@app.post("/detect")
def detect(
    file: UploadFile = File(...),
    lat: Optional[float] = Form(None, ge=-90, le=90),
    lng: Optional[float] = Form(None, ge=-180, le=180),
    conf: float = Form(0.25, ge=0, le=1)
):
    """Detect potholes in a single image; runs synchronously in FastAPI threadpool."""
    if model is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="YOLO model is not loaded."
        )

    validate_coordinate_pair(lat, lng)
    file_bytes = read_upload_limited(file.file, MAX_IMAGE_SIZE_BYTES)
    raw = validate_and_open_image(file_bytes, file.filename, file.content_type)
    ex_lat, ex_lng = exif_gps(raw)
    img = ImageOps.exif_transpose(raw).convert("RGB")
    W, H = img.size

    with MODEL_LOCK:
        r = model.predict(img, conf=conf, verbose=False)[0]

    dets = []
    for b in r.boxes:
        x1, y1, x2, y2 = b.xyxy[0].tolist()
        ratio = ((x2 - x1) * (y2 - y1)) / (W * H)
        conf_val = round(float(b.conf[0]), 3)
        y_center = ((y1 + y2) / 2.0) / H if H > 0 else 0.5
        score = severity_score(ratio, conf=conf_val, y_center=y_center)
        sev = severity_from_score(score)
        dets.append({
            "bbox": [round(x1), round(y1), round(x2), round(y2)],
            "confidence": conf_val,
            "area_ratio": round(ratio, 4),
            "severity_score": round(score, 4),
            "severity_method": "2d_area_confidence_vertical_position_v1",
            "severity": sev,
        })

    order = {"low": 0, "medium": 1, "high": 2}
    worst = max((d["severity"] for d in dets), key=order.get, default=None)

    return {
        "width": W, "height": H,
        "count": len(dets),
        "overall_severity": worst,
        "lat": lat if lat is not None else ex_lat,
        "lng": lng if lng is not None else ex_lng,
        "detections": dets,
    }


@app.post("/detect/image")
@app.post("/detect-image")
def detect_image(
    file: UploadFile = File(...),
    conf: float = Form(0.25, ge=0, le=1)
):
    """Render annotated image with bounding boxes; available at both /detect/image and /detect-image."""
    if model is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="YOLO model is not loaded."
        )

    file_bytes = read_upload_limited(file.file, MAX_IMAGE_SIZE_BYTES)
    raw = validate_and_open_image(file_bytes, file.filename, file.content_type)
    img = ImageOps.exif_transpose(raw).convert("RGB")

    with MODEL_LOCK:
        r = model.predict(img, conf=conf, verbose=False)[0]
    out = Image.fromarray(r.plot()[..., ::-1])  # BGR to RGB
    buf = io.BytesIO()
    out.save(buf, format="PNG")
    return Response(buf.getvalue(), media_type="image/png")


@app.post("/detect-video")
def detect_video(
    file: UploadFile = File(...),
    lat: Optional[float] = Form(None, ge=-90, le=90),
    lng: Optional[float] = Form(None, ge=-180, le=180),
    sample_interval: int = Form(SAMPLE_INTERVAL, ge=1),
    conf: float = Form(0.25, ge=0, le=1)
):
    if model is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="YOLO model is not loaded."
        )
    if not VIDEO_JOB_LOCK.acquire(blocking=False):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="A video job is already running. Please retry after it completes.",
        )
    try:
        return process_video_upload(file, lat, lng, sample_interval, conf)
    finally:
        VIDEO_JOB_LOCK.release()


def process_video_upload(
    file: UploadFile,
    lat: Optional[float],
    lng: Optional[float],
    sample_interval: int,
    conf: float,
):
    """Process video file, perform object tracking, annotate frames without flicker, and return unique counts."""
    # Validate video format
    ext = os.path.splitext(file.filename or "video.mp4")[1].lower()
    allowed_video_exts = {".mp4", ".avi", ".mov", ".mkv", ".webm"}
    if ext and ext not in allowed_video_exts:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Unsupported video extension: {ext}. Allowed: {', '.join(sorted(allowed_video_exts))}"
        )

    validate_coordinate_pair(lat, lng)
    file_bytes = read_upload_limited(file.file, MAX_VIDEO_SIZE_BYTES)
    container_ok = (file_bytes[4:8] in {b"ftyp", b"moov", b"wide", b"mdat", b"free"}
                    or file_bytes.startswith(bytes.fromhex("1a45dfa3"))
                    or (file_bytes.startswith(b"RIFF") and file_bytes[8:12] == b"AVI "))
    if len(file_bytes) < 100 or not container_ok:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded video file is empty or corrupted."
        )

    # Save to temporary input file
    with tempfile.NamedTemporaryFile(delete=False, suffix=ext or ".mp4") as tmp:
        tmp.write(file_bytes)
        tmp_path = tmp.name
    del file_bytes

    severity_colors = {
        "high":   (0,   0,   255),    # Red (BGR)
        "medium": (0,   165, 255),    # Orange
        "low":    (0,   255, 255),    # Yellow
    }
    order = {"low": 0, "medium": 1, "high": 2}

    out_filename = f"{uuid.uuid4().hex}.mp4"
    out_path = os.path.join(UPLOAD_DIR, out_filename)
    writer = None
    cap = None
    tracking_reliable = True

    try:
        started = time.monotonic()
        cap = cv2.VideoCapture(tmp_path)
        if not cap.isOpened():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Could not open video file. Ensure valid container and standard codec."
            )

        if cap.get(cv2.CAP_PROP_FRAME_COUNT) > 9000:
            raise HTTPException(413, "Choose a shorter clip (9,000 frames maximum).")
        fps = cap.get(cv2.CAP_PROP_FPS)
        if not math.isfinite(fps) or fps <= 0:
            fps = 25.0
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

        if width <= 0 or height <= 0 or width * height > MAX_IMAGE_PIXELS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Video has invalid or unsupported resolution dimensions."
            )

        if width * height > 3840 * 2160:
            raise HTTPException(413, "Resize the clip to 4K or smaller.")
        video_model = new_video_model()
        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        writer = cv2.VideoWriter(out_path, fourcc, fps, (width, height))
        if not writer.isOpened():
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Could not initialize the annotated video encoder.",
            )

        frame_idx = 0
        frames_analyzed = 0
        total_detections = 0
        max_severity = None
        detections_timeline = []

        # Persistent state for tracking unique potholes
        # Map: track_id -> {"max_confidence": float, "worst_severity": str, "count": int}
        tracked_potholes = {}
        sample_step = max(1, sample_interval)

        while True:
            ret, frame = cap.read()
            if not ret:
                break

            if frame_idx >= 9000 or time.monotonic() - started > 240 or total_detections > 25000:
                raise HTTPException(413, "Clip exceeds the processing budget. Upload a shorter segment.")
            H, W = frame.shape[:2]
            current_detections = []

            if frame_idx % sample_step == 0:
                frames_analyzed += 1
                img_rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                pil_img = Image.fromarray(img_rgb)

                # Use YOLO tracking with persist=True
                with MODEL_LOCK:
                    try:
                        results = video_model.track(pil_img, tracker="bytetrack.yaml", persist=True, conf=conf, verbose=False)
                        res = results[0] if results else None
                    except Exception:
                        logger.exception("Video tracker failed; unique counts are unavailable")
                        tracking_reliable = False
                        res = model.predict(pil_img, conf=conf, verbose=False)[0]

                if res and res.boxes:
                    for b in res.boxes:
                        x1, y1, x2, y2 = [round(v) for v in b.xyxy[0].tolist()]
                        conf_val = round(float(b.conf[0]), 3)
                        ratio = ((x2 - x1) * (y2 - y1)) / (W * H)
                        y_center = ((y1 + y2) / 2.0) / H if H > 0 else 0.5
                        score = severity_score(ratio, conf=conf_val, y_center=y_center)
                        sev = severity_from_score(score)

                        # Extract track ID if available
                        track_id = int(b.id[0]) if (b.id is not None and len(b.id) > 0) else None
                        if track_id is None:
                            tracking_reliable = False

                        det_item = {
                            "bbox": [x1, y1, x2, y2],
                            "confidence": conf_val,
                            "area_ratio": round(ratio, 4),
                            "severity_score": round(score, 4),
                            "severity_method": "2d_area_confidence_vertical_position_v1",
                            "severity": sev,
                            "track_id": track_id
                        }
                        current_detections.append(det_item)

                        # Only track IDs can support a cross-frame unique count.
                        tid_key = str(track_id) if track_id is not None else None
                        if tid_key is not None and tid_key not in tracked_potholes:
                            tracked_potholes[tid_key] = {
                                "track_id": track_id,
                                "max_confidence": conf_val,
                                "worst_severity": sev,
                                "first_frame": frame_idx,
                                "occurrences": 1
                            }
                        elif tid_key is not None:
                            item = tracked_potholes[tid_key]
                            item["occurrences"] += 1
                            if conf_val > item["max_confidence"]:
                                item["max_confidence"] = conf_val
                            if order[sev] > order[item["worst_severity"]]:
                                item["worst_severity"] = sev

                    total_detections += len(current_detections)
                    if current_detections:
                        frame_worst = max((d["severity"] for d in current_detections), key=order.get)
                        if max_severity is None or order[frame_worst] > order[max_severity]:
                            max_severity = frame_worst
                        detections_timeline.append({
                            "frame": frame_idx,
                            "detections": current_detections,
                        })


            # Draw only detections from this frame; sampled boxes are not projected onto later frames.
            for det in current_detections:
                x1, y1, x2, y2 = det["bbox"]
                sev = det["severity"]
                conf_val = det["confidence"]
                track_id = det.get("track_id")

                color = severity_colors.get(sev, (0, 255, 255))
                cv2.rectangle(frame, (x1, y1), (x2, y2), color, 2)
                id_prefix = f"ID:{track_id} " if track_id is not None else ""
                label = f"{id_prefix}{sev} {conf_val:.2f}"
                (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.55, 1)
                x1 = max(0, min(x1, W - tw - 2))
                y1 = max(th + 6, y1)
                cv2.rectangle(frame, (x1, y1 - th - 6), (x1 + tw + 2, y1), color, -1)
                cv2.putText(
                    frame, label, (x1 + 1, y1 - 4),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 0, 0), 1, cv2.LINE_AA
                )

            writer.write(frame)
            frame_idx += 1

        cap.release()
        writer.release()
        cap = None
        writer = None
        if frame_idx == 0 or not os.path.exists(out_path) or os.path.getsize(out_path) == 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="The video contains no decodable frames or could not be encoded.",
            )

        if total_detections:
            browser_ready = reencode_video_h264(out_path)
        else:
            browser_ready = False
            os.remove(out_path)
        # Database-backed videos live until the corresponding report is deleted.

    except HTTPException:
        # Re-raise explicit HTTP errors cleanly after cleanup
        if writer:
            writer.release()
        if os.path.exists(out_path):
            try:
                os.remove(out_path)
            except Exception:
                pass
        raise
    except Exception:
        logger.exception("Video processing failed")
        # Any unexpected processing failure: delete partial output
        if writer:
            writer.release()
        if os.path.exists(out_path):
            try:
                os.remove(out_path)
            except Exception:
                pass
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Video processing failed. Check service logs for details."
        )
    finally:
        if cap and cap.isOpened():
            cap.release()
        if os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except Exception:
                pass

    unique_count = len(tracked_potholes) if tracking_reliable else None

    return {
        "total_frames_analyzed": frames_analyzed,
        "total_detections": total_detections,
        "unique_potholes_count": unique_count,
        "unique_count_reliable": tracking_reliable,
        "unique_potholes": tracked_potholes,
        "max_severity": max_severity,
        "detections_timeline": detections_timeline,
        "annotated_video_url": f"/video-uploads/{out_filename}" if total_detections else None,
        "browser_ready": browser_ready,
        "fps": fps, "sample_interval": sample_step, "frames_read": frame_idx,
        "lat": lat,
        "lng": lng,
    }
