# Pothole AI service

FastAPI service for image and video inference using the project's existing Ultralytics YOLO checkpoint.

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

## Annotated video playback

Install `ffmpeg` with `libx264` available on the service `PATH` to re-encode annotated videos as browser-compatible H.264. If ffmpeg is unavailable or encoding fails, the service logs a warning and keeps the MP4V output; browser playback may then be unsupported.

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

### Evaluation results

| Metric | Result |
| --- | --- |
| mAP50 | TODO - fill after running scripts/evaluate.py on held-out test split |
| mAP50-95 | TODO - fill after running scripts/evaluate.py on held-out test split |
| Precision | TODO - fill after running scripts/evaluate.py on held-out test split |
| Recall | TODO - fill after running scripts/evaluate.py on held-out test split |
| Inference time per image | TODO - fill after running scripts/evaluate.py on held-out test split |

### Licensing

- Dataset name/source: TODO - identify the dataset used to train `best.pt`.
- Dataset license: TODO - confirm the terms from the dataset provider before redistribution.
- Ultralytics is licensed under AGPL-3.0; review its obligations before distributing or deploying this service.
- Checkpoint provenance and license: TODO - verify the terms that apply to `best.pt`.

## Interpretation limits

`severity_score` and the Low/Medium/High label are configured visual heuristics based on 2D box area, detector confidence, and vertical image position. They are not calibrated physical dimensions or pothole depth measurements. Video unique counts are reported as unreliable when tracking IDs are unavailable; sampled frames can miss brief or small defects.
