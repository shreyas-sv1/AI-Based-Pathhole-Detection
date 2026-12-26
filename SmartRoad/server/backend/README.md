# Pothole monitoring API

Express/Mongoose API that coordinates the AI service, stores reports in MongoDB, and serves the React dashboard.

## Run locally

1. Copy `.env.example` to `.env` and set a MongoDB URI, a long random `ADMIN_API_KEY`, and a separate long random `JWT_SECRET`. Do not commit `.env`.
2. Ensure Node.js 24 is installed, then run:

   ```powershell
   npm ci
   npm test
   npm run build
   npm start
   ```

3. Start the AI service on the configured `AI_API_URL` and the dashboard on its configured Vite origin. `/api/health` reports database and AI-service readiness.

## Configuration and media storage

See `.env.example` for the supported settings. `UPLOADS_DIR` stores uploaded images and should point to persistent storage in deployments. For local development, `VIDEO_UPLOAD_DIR` points to the same shared directory as the AI service. When the services run separately, the backend asks the AI service to delete generated videos through its authenticated API.

Image and video upload limits are enforced by Multer and the AI service. The AI service also decodes and validates images and videos. Set conservative limits in deployments.

## API overview

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /api/health` | Public | Backend, MongoDB, and AI readiness. |
| `POST /api/auth/login` | Public, rate-limited | Exchange `ADMIN_API_KEY` for an eight-hour admin bearer token. |
| `POST /api/report` | Public | Submit an image for inference and create a report. |
| `POST /api/report-video` | Public | Submit a video for sampled-frame inference/tracking and create a report. |
| `GET /api/potholes` | Public | List reports; `page`/`limit` enable bounded pagination. Optional status, severity, media type, and date filters are supported. |
| `GET /api/analytics` | Public | Aggregates from stored reports, optionally date-filtered. |
| `GET /api/potholes/hotspots` | Public | Approximate rounded-coordinate cells with repeated reports; these do not establish pothole identity. |
| `GET /api/potholes/nearby` | Public | Find geolocated reports within `radiusMeters` (up to 50 km). |
| `GET /api/potholes/export.csv` | Public | Stream actual reports matching supported filters as CSV. |
| `PATCH /api/potholes/:id` | Admin bearer token | Change maintenance status (`Reported`, `In Progress`, or `Repaired`). |
| `DELETE /api/potholes/:id` | Admin bearer token | Delete a report and its stored image/video media. |

Coordinates are stored as `[longitude, latitude]` GeoJSON points and indexed for nearby lookup. A report without a valid coordinate pair is not geospatially searchable.

Use `GET /api/potholes/:id` to fetch full evidence and `compact=1` on list requests to omit detection arrays.

## Reporting policy and limitations

Image reports with GPS coordinates are automatically merged into the nearest active image report within 15 meters. This heuristic can merge distinct potholes; hotspot cells are approximate geographic groupings, not unique pothole counts.

The `priority-v1` score is an explainable, provisional ranking formula: severity 45%, confidence 20%, repeat-report factor 20%, and age 15%. It is not trained or calibrated against repair outcomes, and repeat factor remains low for independently stored reports. Treat it as decision support, not an automated work order.

CSV export is not a PDF report. PDF generation and privileged access controls for read/export endpoints are not included; use this API with demonstration data only unless read access is protected at the hosting layer.

## Deployment configuration

The server validates required configuration at startup. In production, it requires exact HTTPS `ALLOWED_ORIGINS`, a reachable `AI_API_URL`, and distinct non-placeholder secrets of at least 32 characters for `ADMIN_API_KEY`, `JWT_SECRET`, and `AI_API_KEY`. The AI key authenticates backend inference and video-deletion requests. Set `NODE_ENV=production` in both services; the AI service then disables interactive API documentation and requires the backend key for inference.

Set deployment secrets in the hosting provider, never in source control. Configure:

1. Backend: `MONGO_URI`, `ADMIN_API_KEY`, `JWT_SECRET`, `AI_API_KEY`, `AI_API_URL`, `ALLOWED_ORIGINS`, `NODE_ENV`, `UPLOADS_DIR`, and `PORT`.
2. AI service: same `AI_API_KEY`, `AI_ALLOWED_ORIGINS`, `NODE_ENV`, `MODEL_PATH`, `CONFIG_PATH`, `VIDEO_UPLOAD_DIR`, and upload limits.
3. Dashboard: `VITE_API_URL` and `VITE_AI_API_URL` as HTTPS URLs at production build time.
4. Persistent storage for uploaded images and generated videos. The dashboard needs a publicly reachable HTTPS AI URL to play annotated videos; keep the inference endpoints protected by the service key.
5. Restrict MongoDB network access and keep public read/export routes limited to demonstration data unless access control is added.
