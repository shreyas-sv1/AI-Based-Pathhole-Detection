# SmartRoad Monitor dashboard

React 19/Vite dashboard for reviewing database-backed road reports, running image/video detection, exploring mapped reports, and managing repair status.

## Run locally

```powershell
Copy-Item .env.example .env
npm ci
npm test
npm run lint
npm run build
npm run dev
```

Set `VITE_API_URL` and `VITE_AI_API_URL` in `.env` to the backend and AI service base URLs. Vite injects these values into the browser bundle, so they must contain URLs only—never credentials or admin keys. Both default to loopback for the local launcher. Use HTTPS for all remote builds. Configure backend CORS to allow the dashboard's exact origin.

Admin operations require signing in with the backend's `ADMIN_API_KEY`; the resulting bearer token is held in browser memory and is not persisted across reloads. Read and export endpoints follow the backend's current access policy.

Dashboard summary charts and CSV export use backend database aggregates/records. The app loads compact records across all pages. Map pins require valid coordinates. The map falls back to a geographic grid if street tiles fail. Hotspot cells are approximate rounded-coordinate clusters, not confirmed unique potholes. Severity labels reflect the service's 2D visual heuristic and should not be read as physical depth.
