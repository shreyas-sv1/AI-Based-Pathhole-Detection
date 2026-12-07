# AI-Based Pothole Detection

Pothole reporting and detection application with an AI inference API, Node.js backend, and React dashboard.

## Repository layout

- Root: FastAPI AI service, Ultralytics model, and severity configuration.
- `backend/`: Express/Mongoose API, authentication, report storage, and analytics.
- `dashboard/`: React/Vite user interface.

Each service has its own README with local setup, tests, and configuration details:
[AI service setup](./README.md#ai-service), [backend](./backend/README.md), and [dashboard](./dashboard/README.md).

## Render service roots

Deploy all three services from this repository:

| Service | Root directory | Build command | Start or publish |
| --- | --- | --- | --- |
| AI API | repository root | `pip install -r requirements.txt` | `uvicorn main:app --host 0.0.0.0 --port $PORT` |
| Backend | `backend` | `npm ci` | `npm start` |
| Dashboard | `dashboard` | `npm ci && npm run build` | Publish `dist` as a static site |

Set service secrets and URLs in Render, not in source control. Configure persistent storage for uploaded images and annotated videos. The backend and AI API must share the same `AI_API_KEY`; the dashboard receives only the public HTTPS API URLs.

## AI service

## Run locally

Use Python 3.10+ and install the pinned runtime dependencies:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn main:app --host 0.0.0.0 --port 8000
```

The service loads `best.pt` and `config.json` from this directory by default. Keep the model checkpoint private if its license or dataset terms require it. `/health` reports whether model loading succeeded; `/docs` exposes the development API schema.

## Configuration

`.env.example` documents supported variables but is not automatically loaded by Python. Set variables in the process environment or your deployment's secret/configuration manager before starting Uvicorn:

| Variable | Default | Purpose |
| --- | --- | --- |
| `MODEL_PATH` | `best.pt` | YOLO checkpoint path; relative paths resolve from this service directory as a fallback. |
| `CONFIG_PATH` | `config.json` | Severity heuristic configuration. |
| `VIDEO_UPLOAD_DIR` | `uploads_video` | Annotated videos shared with the Node service. Relative paths resolve from this directory. |
| `VIDEO_CLEANUP_HOURS` | `24` | Age threshold for cleaning processed video files. |
| `VIDEO_SAMPLE_INTERVAL` | `5` | Default number of frames between analyzed video frames. |
| `MAX_IMAGE_SIZE_MB` / `MAX_VIDEO_SIZE_MB` | `10` / `100` | Upload byte limits. |
| `MAX_IMAGE_PIXELS` | `20000000` | Maximum decoded image/video-frame pixel count. |
| `AI_ALLOWED_ORIGINS` | Local Vite origins | Comma-separated browser origins. |
| `AI_API_KEY` | unset in development | Shared secret for authenticated backend inference and video deletion; required in production. |

Numeric limits and intervals must be positive integers; invalid values stop startup instead of disabling safeguards.

In production, set `NODE_ENV=production`, use HTTPS for `AI_ALLOWED_ORIGINS`, and supply `AI_API_KEY`. Interactive `/docs` and `/redoc` endpoints are disabled, and inference/video-deletion routes reject requests without the backend bearer key. Keep `VIDEO_UPLOAD_DIR` persistent; annotated video URLs are public for dashboard playback.

## Evaluation

Run the API tests with the development dependencies installed:

```powershell
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v
```

Evaluate the actual checkpoint only with a labeled dataset YAML that has a separate held-out `test` split:

```powershell
python scripts/evaluate.py --model best.pt --data path\to\data.yaml --image-benchmark path\to\real-images --output reports\evaluation.json
```

The script reports measured Ultralytics metrics, runtime details, and optional end-to-end image timing. It does not create labels, split datasets, or claim results before it is run. For environmental comparisons, pass `--condition NIGHT=path\to\night-data.yaml` once per condition; each YAML must also identify a held-out `test` split. Avoid evaluating on training/validation data and document dataset provenance.

## Interpretation limits

`severity_score` and the Low/Medium/High label are configured visual heuristics based on 2D box area, detector confidence, and vertical image position. They are not calibrated physical dimensions or pothole depth measurements. Video unique counts are reported as unreliable when tracking IDs are unavailable; sampled frames can miss brief or small defects.
