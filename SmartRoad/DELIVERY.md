# Delivery and verification

## Major implementation changes

| File or directory | Change |
| --- | --- |
| run.py | One local startup command, private generated session secrets, service supervision and health check |
| server/ai-service/main.py | Checkpoint class validation, orientation-correct inference, isolated video tracking, clip limits, format checks and retention of report-linked video |
| server/ai-service/config.json and requirements files | Removed inactive settings, pinned tested runtime packages and declared the tracker dependency |
| server/backend/server.js | Optional GeoJSON point, startup index initialization, private upload staging, image-only merge, negative video handling, evidence retrieval, compact inventory and safer API errors |
| server/dashboard/src/App.jsx, index.css and public/favicon.svg | Responsive navigation, dark/light themes, service state and admin dialog |
| server/dashboard/src/api.js and vite.config.js | Local loopback builds, remote HTTPS enforcement and loading across API pages |
| server/dashboard/src/components | Redesigned overview, studio, evidence inspection, map fallback, searchable maintenance history and status controls |
| tests/live.py and server/ai-service/tests/test_main.py | Full-stack integration checks and additional image, EXIF and container tests |

The attached project archive was the implementation base. The original checkpoint is unchanged. The separate Colab notebook supplied the test image in tests/notebook-output.jpg. Training cells, credentials, generated maps and simulated GPS rows were excluded from the executable application.

## Executed checks

Linux x86-64, Python 3.12, Node 24, CPU PyTorch 2.9.1, MongoDB 7.0.14, FFmpeg and headless Chromium.

- Express syntax build and 12 backend tests passed. Dashboard lint and production build passed, with 4 API normalization tests passing. All 15 Python tests passed, including JPEG EXIF hemisphere and orientation tests. pip check found no broken requirements.
- Installed both Node dependency trees with npm ci from an extracted archive, launched the dashboard, Express, FastAPI and a real MongoDB instance, and checked readiness.
- Live API test passed. Invalid uploads and partial coordinates were rejected. Blank image and blank clip created zero reports. A located video, an unlocated image and a located image created three records. A further nearby image merged into the open photo record. Both geotagged records shared one test coordinate. Verified retrieval, pagination, filters, hotspot grouping, proximity query, analytics, CSV, authentication, repair update and deletion of records and media.
- Decoded the annotated output with FFmpeg and verified HTTP byte-range playback. In Chromium, uploaded image and video, checked the overlay and video readiness, inspected history, searched matching and unmatched text, signed in and updated status. The four views fit at widths 320, 375 and 1330 CSS pixels. Confirmed the fallback grid and marker with street tiles unavailable.
- No physical GPS receiver, live street imagery, Windows host, remote database or public deployment was verified.

## Inference evidence

The supplied YOLOv8n checkpoint exposes one pothole class. SHA-256 of best.pt is `f0a23c32b6e128053b7ae102a7add6944459cfd9afb05a44954fe23331b56ef7`.

At the default confidence threshold of 0.25 the 640 × 640 notebook output yielded one box [223, 502, 277, 558], confidence 0.775 and medium severity (0.4247). A one-second clip repeating the same picture yielded 8 frame observations grouped into 1 track. The earlier annotations in the photo are already part of its pixels. These results exercise transport, inference and persistence only. They cannot establish detector accuracy or moving-camera tracking quality.

No labeled held-out split accompanied the upload. Precision, recall and mAP were not measured. Use [the evaluation script](server/ai-service/scripts/evaluate.py) with a separately labeled test split following the AI service README. Do not attribute other notebook models' scores to this checkpoint.

Severity scores combine normalized box area (50%), detector confidence (25%) and vertical center position (25%). Medium begins at 0.20 and high at 0.45. This estimates visual priority, not physical depth. Video IDs are local to each clip and can split or merge under motion. If tracking cannot provide IDs the UI reports an unknown track count.

## Operational limits

Use short clips. Processing supports one concurrent video, up to 9,000 frames, 4K pixel area, a 240-second processing budget checked between frames and a separate encoding step. The local demo has upload throttling (20 requests per hour per IP). The map and search load compact summaries in batches of 100 and are intended for project-scale inventories. No reports, database binaries, Python environments, npm dependency trees or generated media are shipped.
