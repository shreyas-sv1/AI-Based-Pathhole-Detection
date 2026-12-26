# Capstone change log

## Step 1: Keep one project layout

- **Problem:** The AI service and dashboard existed in duplicate folders.
- **Change:** Kept `server/ai-service`, `server/backend`, and `server/dashboard`; removed the duplicate `api/` and top-level `dashboard/` trees. Merged setup and deployment guidance into the root README and retained useful VS Code start tasks.
- **Why:** One copy of each service makes it clear which files are authoritative. The canonical `server/ai-service/best.pt` was not changed.
- **Demonstrate:** `git ls-files` shows the three service folders; run `npm test` from `server/backend`.

## Step 2: Correct video storage path

- **Problem:** The backend's default video directory pointed to the removed `pothole-api` folder.
- **Change:** Pointed `VIDEO_UPLOAD_DIR` to `../ai-service/uploads_video` and added a startup warning when that directory is missing.
- **Why:** The static video route now uses the directory that exists in the consolidated layout, and a missing directory is visible in logs.
- **Demonstrate:** Run `npm test` from `server/backend`; the startup warning is visible when the shared directory is absent.

## Step 3: Make annotated videos browser-friendly

- **Problem:** MP4V output is not supported by every browser.
- **Change:** Added an ffmpeg/libx264 H.264 re-encode after video processing. If ffmpeg is absent or fails, the original MP4V file is retained and a warning is logged.
- **Why:** Browsers commonly support H.264 in MP4 while the fallback avoids losing a successfully processed video.
- **Demonstrate:** Run `python -m unittest discover -s tests -v` from `server/ai-service`; see the H.264 success and missing-ffmpeg tests.

## Step 4: Preserve unreliable video counts honestly

- **Problem:** A per-frame detection total was stored as a unique pothole count when tracking IDs were unavailable.
- **Change:** Store the tracked unique count only when it is numeric; otherwise store `count: null` and `countReliable: false`. The dashboard maps that state to a null detection count.
- **Why:** A frame-level sum must not be presented as a count of distinct potholes.
- **Demonstrate:** Run `npm test` in `server/backend` and `server/dashboard`; see the video count reliability tests.

## Step 5: Keep image inference responsive during videos

- **Problem:** The model lock was held across the whole video, blocking image inference.
- **Change:** Hold the model lock only for tracker reset and each model call. A separate nonblocking video-job lock returns HTTP 429 when another video is already processing.
- **Why:** Image inference can acquire the model between video frames, while shared tracker state remains protected from concurrent videos.
- **Demonstrate:** Run `python -m unittest discover -s tests -v` from `server/ai-service`; see `test_video_job_guard_rejects_a_second_video`.

## Step 6: Inspect severity sensitivity

- **Problem:** Confidence and vertical position can produce a medium score even when the box area is zero.
- **Change:** Added `scripts/severity_sensitivity.py` to print the configured score and label grid, and removed the unused local threshold variable. No thresholds were changed.
- **Why:** The grid makes the current heuristic's behavior visible without claiming it measures depth.
- **Demonstrate:** Run `python scripts/severity_sensitivity.py` from `server/ai-service`.

## Step 7: Validate both upload signals

- **Problem:** A valid extension or MIME type alone was enough to accept an upload.
- **Change:** Image and video filters now require both an allowed extension and MIME type, with clearer rejection messages and tests for valid and mismatched pairs.
- **Why:** The filename and declared content type should agree before Multer accepts the upload.
- **Demonstrate:** Run `npm test` from `server/backend`; see the image and video upload filter tests.

## Step 8: Keep merged image reports bounded and accurate

- **Problem:** A 15 m merge did not update severity/confidence and could accumulate an unlimited detections array.
- **Change:** Merges keep the worse severity, maximum confidence, and latest 50 detections. Added a mock-object test without requiring MongoDB.
- **Why:** A merged report should preserve the strongest evidence without allowing unbounded document growth.
- **Demonstrate:** Run `npm test` from `server/backend`; see `15 meter report merge keeps worst severity, highest confidence, and 50 detections`.

## Step 9: Document evaluation and licensing honestly

- **Problem:** Evaluation results and dataset licensing were not documented.
- **Change:** Added TODO placeholders for each requested metric and for unknown dataset provenance/license. Documented Ultralytics AGPL-3.0 and the ffmpeg requirement.
- **Why:** Results and legal terms must be verified, not guessed.
- **Demonstrate:** Review the `Evaluation results` and `Licensing` sections in `server/ai-service/README.md`; run `python scripts/evaluate.py --help` before evaluating a held-out test split.

## Step 10: Record viva explanations

- **Problem:** The project changes needed a short explanation suitable for a project evaluation.
- **Change:** Added this file with the problem, change, reason, and demonstration command for each step.
- **Why:** It gives a student a concise explanation of what changed and how to show it working.
- **Demonstrate:** Read `CHANGES.md`.
