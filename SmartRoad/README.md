# Smart Road Infrastructure Monitoring Using AI-Based Pothole Detection

SmartRoad combines the original React dashboard, Express API, MongoDB database and FastAPI inference service. The supplied YOLOv8n weights are in `server/ai-service/best.pt`. The app starts with an empty database and generates reports from actual uploads.

## Start on Windows

Install 64-bit Python 3.12, Node.js 24 with npm, MongoDB Community Server 7 or 8 and FFmpeg with libx264. Use a running local MongoDB service or add the directory containing `mongod.exe` to PATH. Put `ffmpeg.exe` on PATH too. Extract the ZIP to a writable folder and open PowerShell in **SmartRoad**, alongside run.py.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install torch==2.9.1 torchvision==0.24.1 --index-url https://download.pytorch.org/whl/cpu
.\.venv\Scripts\python.exe -m pip install -r server/ai-service/requirements-dev.txt
.\.venv\Scripts\python.exe run.py --setup
```

Wait for **Ready at http://127.0.0.1:5173**. Open that address. The console prints a private temporary admin key. Keep the terminal open. Stop with Ctrl+C. On later launches use:

```powershell
.\.venv\Scripts\python.exe run.py
```

Run with `--setup` again after changing dashboard source or the JavaScript dependencies. The first install downloads Python wheels and Node packages. No additional model download, paid API, Colab account or GPU is needed.

## Linux x86-64

Use the same prerequisites with the system OpenCV runtime libraries (on Debian, libgl1 and libglib2.0-0 or their equivalents).

```bash
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install torch==2.9.1 torchvision==0.24.1 --index-url https://download.pytorch.org/whl/cpu
python -m pip install -r server/ai-service/requirements-dev.txt
python run.py --setup
```

Subsequent runs use `python run.py` in the activated environment. Use `python run.py --check` with the app stopped to start the stack, check readiness and exit.

## Demonstration

1. Open **Detect**, select a clear JPG, PNG or WebP (up to 10 MB), or a short MP4, MOV, WebM, MKV or AVI (up to 100 MB). For the easiest browser preview, choose H.264 MP4. Decoding depends on available codecs.
2. Enter both coordinates, click the map, use the device location with permission, or leave both fields blank. Photo EXIF GPS is used only when both fields are blank. A video pin represents the submitted site. It cannot follow a moving vehicle. Confirm that the GPS point matches the scene.
3. Choose **Analyze**. The original photo can be viewed with or without boxes. Video playback uses a silent annotated copy. Only positive detections create maintenance reports. A negative result stays in the current session. A missed detection does not establish road safety.
4. Open **History**, filter by severity, status or media, and search by ID, date or coordinates. Inspect media or open a mapped record. Sign in through **Admin** to update a repair or permanently delete a report and its saved media.
5. **Map** displays valid locations only. Filters select individual markers. Hotspot date filters apply to approximate grouped cells. Selecting a cell can query reports within 500 m. Street tiles require internet. A labeled coordinate grid remains available offline.
6. **Overview** shows report totals, repair progress, severity and the latest 30 dates with reports. Date bounds are UTC. CSV export uses the selected date range (10,000 reports maximum). Latest reports are always shown across all dates.

Use original unmarked road footage for a faculty demonstration. The test fixture is an already annotated notebook output, included for repeatable pipeline checks only.

## Configuration and persistence

The local launcher requires **no environment variables** with a local MongoDB installation. It binds services to loopback. Set process variables before launching for these overrides.

| Variable | Purpose |
| --- | --- |
| MONGO_URI | Defaults to mongodb://127.0.0.1:27017/smartroad. Set explicitly for an existing remote database. |
| ADMIN_API_KEY | Optional fixed local login key. Otherwise a new one is generated each run. |
| VIDEO_SAMPLE_INTERVAL | Default 1. Higher values skip frames and show boxes only on analyzed frames. |
| MODEL_PATH, CONFIG_PATH | Optional trusted single-class pothole checkpoint and heuristic JSON paths. |

The launcher generates temporary JWT_SECRET and AI_API_KEY values. Separate deployments use the example files in each service and the [service documentation](server/README.md). Never embed secrets in VITE variables. Local ports are 5173 for the UI, 5000 for Express and 8000 for FastAPI. Check http://127.0.0.1:5000/api/health for database and model readiness.

When no URI is supplied, the launcher uses an existing server on port 27017 or starts mongod with `.local-mongo/` as the persistent data directory. Use the same database each time to retain history. Mongoose creates the collection and indexes on startup. Added metadata fields are optional. No migrations or seed data are required for a new database. Back up an existing database before upgrading. Old reports cannot recover expired video or missing photo associations. Review any historical zero-detection video records separately.

Keep MongoDB data, `server/backend/uploads/` and `server/ai-service/uploads_video/` together when backing up. Raw video is temporary. Annotated videos remain until deletion. Monitor free space. Image reports within 15 m of an open image report are merged, retaining the first photo, strongest severity and largest detection count. Distinct defects at the same site may share a record.

The local configuration is for trusted demonstrations. Viewing, exporting and submitting reports do not require an admin key. Photos may contain location metadata or identifiable people. Use approved material. Add access controls, TLS and storage policies before exposing the system publicly. External map requests reveal the viewed area to the tile provider.

## Verification

With the Python environment active and Node packages installed:

```bash
npm --prefix server/backend run build
npm --prefix server/backend test
npm --prefix server/dashboard run lint
npm --prefix server/dashboard test
npm --prefix server/dashboard run build
cd server/ai-service
python -m unittest discover -s tests -v
```

For a live integration test, stop the app and use an empty disposable database. In PowerShell, start a local MongoDB service and run the following in the root folder.

```powershell
$env:MONGO_URI = "mongodb://127.0.0.1:27017/smartroad_disposable_test"
$env:ADMIN_API_KEY = [guid]::NewGuid().ToString()
$env:ADMIN_API_KEY
.\.venv\Scripts\python.exe run.py
```

In a second PowerShell window at the same folder, set ADMIN_API_KEY to the same value (retain the generated value before launch) and run `.\.venv\Scripts\python.exe tests/live.py`. The script refuses a nonempty report collection. It submits test media, exercises the APIs and removes the test reports on success.

See [DELIVERY.md](DELIVERY.md) for executed checks, model evidence, constraints and changed files.
