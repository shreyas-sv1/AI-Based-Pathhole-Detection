# Smart Road Infrastructure Monitoring Using AI-Based Pothole Detection

The project combines a FastAPI/YOLOv8 inference service, an Express/Mongoose API, and a React/Vite dashboard.

## Repository layout

- `server/ai-service/`: image and video inference, model configuration, and evaluation tools.
- `server/backend/`: authentication, report storage, analytics, and API routes.
- `server/dashboard/`: report review, maps, and image/video detection UI.

Each service has its own README with detailed configuration and local commands:
[AI service](server/ai-service/README.md), [backend](server/backend/README.md), and
[dashboard](server/dashboard/README.md).

## Run locally

Prerequisites: Python 3.10+, Node.js 20.19+, and a reachable MongoDB instance.

1. Copy `server/backend/.env.example` to `server/backend/.env`. Set `MONGO_URI`, a strong
   `ADMIN_API_KEY`, and a separate strong `JWT_SECRET`. Do not commit `.env`.
2. Start the backend:

   ```powershell
   Set-Location server/backend
   npm ci
   npm test
   npm start
   ```

3. In a separate terminal, install and start the AI service:

   ```powershell
   Set-Location server/ai-service
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   python -m pip install -r requirements.txt
   python -m uvicorn main:app --host 0.0.0.0 --port 8000
   ```

4. In another terminal, copy `server/dashboard/.env.example` to `server/dashboard/.env`,
   set `VITE_API_URL` and `VITE_AI_API_URL`, then run:

   ```powershell
   Set-Location server/dashboard
   npm ci
   npm test
   npm run lint
   npm run dev
   ```

## Deployment roots

Deploy each service from its directory:

| Service | Root directory | Build command | Start or publish |
| --- | --- | --- | --- |
| Backend | `server/backend` | `npm ci` | `npm start` |
| AI API | `server/ai-service` | `pip install -r requirements.txt` | `uvicorn main:app --host 0.0.0.0 --port $PORT` |
| Dashboard | `server/dashboard` | `npm ci && npm run build` | Publish `dist` as a static site |

Set production secrets and service URLs in the hosting provider, never in source control.
Configure persistent storage for uploaded images and annotated videos. The backend and AI
service must share `AI_API_KEY`; the dashboard receives only public HTTPS service URLs.

## Configuration and media storage

The backend settings are documented in `server/backend/.env.example`. `UPLOADS_DIR` stores
uploaded images. `VIDEO_UPLOAD_DIR` must point to the AI service's shared video directory
when the services share a filesystem; for separate deployments, the backend uses the AI
service's authenticated video-delete API.

The AI service reads environment variables from the process environment:

| Variable | Default | Purpose |
| --- | --- | --- |
| `MODEL_PATH` | `best.pt` | YOLO checkpoint path. |
| `CONFIG_PATH` | `config.json` | Severity heuristic configuration. |
| `VIDEO_UPLOAD_DIR` | `uploads_video` | Annotated video storage. |
| `VIDEO_CLEANUP_HOURS` | `24` | Age threshold for cleaning processed videos. |
| `VIDEO_SAMPLE_INTERVAL` | `5` | Frames between analyzed video frames. |
| `MAX_IMAGE_SIZE_MB` / `MAX_VIDEO_SIZE_MB` | `10` / `100` | Upload byte limits. |
| `MAX_IMAGE_PIXELS` | `20000000` | Maximum decoded image/frame pixel count. |
| `AI_ALLOWED_ORIGINS` | Local Vite origins | Allowed browser origins. |
| `AI_API_KEY` | Unset in development | Shared backend key; required in production. |

The AI service validates positive numeric limits at startup. In production, use HTTPS origins,
set `NODE_ENV=production`, and provide the shared key. Interactive `/docs` and `/redoc` are
disabled in production.

## API overview

| Method and path | Purpose |
| --- | --- |
| `GET /api/health` | Backend, MongoDB, and AI readiness. |
| `POST /api/auth/login` | Exchange `ADMIN_API_KEY` for an admin token. |
| `POST /api/report` | Submit an image for inference and create a report. |
| `POST /api/report-video` | Submit a video for sampled-frame inference/tracking. |
| `GET /api/potholes` | List reports with pagination and supported filters. |
| `GET /api/analytics` | Aggregate stored reports. |
| `GET /api/potholes/hotspots` | Approximate geographic grouping of reports. |
| `GET /api/potholes/nearby` | Find geolocated reports within a radius. |
| `GET /api/potholes/export.csv` | Export matching reports as CSV. |
| `PATCH /api/potholes/:id` | Update maintenance status. |
| `DELETE /api/potholes/:id` | Delete a report and its stored media. |

Image reports with GPS coordinates may be merged with a nearby active report. Hotspot cells
are approximate geographic groupings, not confirmed unique pothole counts. Severity is a
visual heuristic based on 2D detections; it is not a measurement of physical depth. Treat
priority scores as decision support, not automated work orders.

## Evaluation

Run AI-service tests from `server/ai-service`:

```powershell
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v
```

Run `scripts/evaluate.py` only with a labeled dataset that has a held-out `test` split.
Evaluation results are intentionally left unreported until measured on that split; see
`server/ai-service/README.md`.
