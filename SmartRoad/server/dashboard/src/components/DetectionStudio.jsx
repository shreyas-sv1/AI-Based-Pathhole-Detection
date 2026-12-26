import Basemap from "./Basemap";
import React, { useState, useEffect } from "react";
import { useDropzone } from "react-dropzone";
import { MapContainer, Marker, useMapEvents } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { reportImage, reportVideo } from "../api.js";

const dragMarkerIcon = L.divIcon({
  className: "",
  html: `<div style="width:20px;height:20px;background:#3b82f6;border-radius:50%;border:3px solid white;box-shadow:0 2px 8px rgba(0,0,0,0.5);"></div>`,
  iconSize: [20, 20],
  iconAnchor: [10, 10],
});

function LocationPicker({ position, onPositionChange }) {
  useMapEvents({
    click(e) {
      onPositionChange(e.latlng.lat, e.latlng.lng);
    },
  });
  return position ? (
    <Marker position={[position.lat, position.lng]} icon={dragMarkerIcon} />
  ) : null;
}

import Evidence from "./Evidence";
import {
  Image as Photo,
  Film,
  UploadCloud,
  LocateFixed,
  ScanLine,
  LoaderCircle,
  MapPin,
} from "lucide-react";
const accepts = {
  image: {
    "image/jpeg": [".jpg", ".jpeg"],
    "image/png": [".png"],
    "image/webp": [".webp"],
  },
  video: {
    "video/mp4": [".mp4"],
    "video/quicktime": [".mov"],
    "video/x-msvideo": [".avi"],
    "video/webm": [".webm"],
    "video/x-matroska": [".mkv"],
  },
};
export default function DetectionStudio({ onNewReport, go, active }) {
  const [mode, setMode] = useState("image");
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState("");
  const [coords, setCoords] = useState(["", ""]);
  const [map, setMap] = useState(false);
  const [busy, setBusy] = useState(false);
  const [gps, setGps] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const video = mode === "video";
  const limit = video ? 100 : 10;
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  function choose(value) {
    setPreview(value ? URL.createObjectURL(value) : "");
    setFile(value);
    setError("");
    setResult(null);
  }
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: accepts[mode],
    multiple: false,
    disabled: busy,
    maxSize: limit * 1048576,
    onDrop: (files) => {
      choose(files[0]);
      if (!files.length)
        setError("Choose one supported " + mode + " up to " + limit + " MB.");
    },
  });
  function locate() {
    if (!navigator.geolocation) {
      setError("GPS unavailable. Enter coordinates manually.");
      return;
    }
    setGps(true);
    setError("");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setCoords([
          p.coords.latitude.toFixed(6),
          p.coords.longitude.toFixed(6),
        ]);
        setGps(false);
        setMap(false);
      },
      () => {
        setError("Location unavailable. Allow access or enter coordinates.");
        setGps(false);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }
  async function submit(e) {
    e.preventDefault();
    if (Boolean(coords[0]) !== Boolean(coords[1])) {
      setError("Enter both coordinates or leave both empty.");
      return;
    }
    setBusy(true);
    setError("");
    setResult(null);
    const body = new FormData();
    body.append(mode, file);
    if (coords[0]) {
      body.append("lat", coords[0]);
      body.append("lng", coords[1]);
    }
    try {
      const data = await (video ? reportVideo : reportImage)(body);
      setResult(data);
      if (data.saved) onNewReport();
    } catch (e) {
      setError(
        e.response?.data?.error ||
          "Analysis failed. Check the services and retry.",
      );
    } finally {
      setBusy(false);
    }
  }
  const valid = coords.every(
    (x, i) => x !== "" && Math.abs(+x) <= (i ? 180 : 90),
  );
  const p = result?.pothole;
  return (
    <div className="stack">
      <div className="between">
        <h1>Detection studio</h1>
        <div className="row switch">
          {[
            ["image", Photo],
            ["video", Film],
          ].map(([name, Icon]) => (
            <button
              className={mode === name ? "primary" : "soft"}
              key={name}
              disabled={busy || gps}
              onClick={() => {
                if (mode !== name) {
                  choose(null);
                  setMode(name);
                  setCoords(["", ""]);
                  setMap(false);
                }
              }}
            >
              <Icon />
              {name}
            </button>
          ))}
        </div>
      </div>
      <div className="workspace">
        <form className="card stack" onSubmit={submit}>
          <h3>Road {mode}</h3>
          <div
            {...getRootProps({
              className: "drop " + (isDragActive ? "drag" : ""),
            })}
          >
            <input {...getInputProps()} />
            <UploadCloud />
            <b>{file ? file.name : "Drop a file or browse"}</b>
            <small>
              {video ? "MP4, MOV, AVI, WebM or MKV" : "JPG, PNG or WebP"} ·{" "}
              {limit} MB max
            </small>
            {file && <small>Choose another file</small>}
          </div>
          <h3>
            Location <small>Optional</small>
          </h3>
          <p>
            {video
              ? "One pin represents this clip. Use short clips for distinct sites."
              : "Leave blank to use photo GPS metadata if available."}
          </p>
          <div className="pair">
            {["Latitude", "Longitude"].map((name, i) => (
              <label key={name}>
                {name}
                <input
                  type="number"
                  step="any"
                  min={i ? -180 : -90}
                  max={i ? 180 : 90}
                  disabled={busy || gps}
                  value={coords[i]}
                  onChange={(e) =>
                    setCoords(
                      coords.map((x, k) => (k === i ? e.target.value : x)),
                    )
                  }
                />
              </label>
            ))}
          </div>
          <div className="row">
            <button
              type="button"
              className="soft"
              disabled={busy || gps}
              onClick={locate}
            >
              <LocateFixed />
              {gps ? "Locating…" : "Use GPS"}
            </button>
            <button
              type="button"
              className="soft"
              disabled={busy || gps}
              onClick={() => setMap(!map)}
            >
              <MapPin />
              {map ? "Close map" : "Pick on map"}
            </button>
            <button
              type="button"
              disabled={busy || gps}
              onClick={() => setCoords(["", ""])}
            >
              Clear
            </button>
          </div>
          {active && map && !busy && !gps && (
            <MapContainer
              style={{ height: 280 }}
              center={valid ? coords.map(Number) : [20.59, 78.96]}
              zoom={valid ? 15 : 5}
            >
              <Basemap />
              <LocationPicker
                position={valid ? { lat: +coords[0], lng: +coords[1] } : null}
                onPositionChange={(x, y) =>
                  setCoords([x.toFixed(6), y.toFixed(6)])
                }
              />
            </MapContainer>
          )}
          <small>
            Saved reports, original photos and location metadata are visible to
            dashboard users.
          </small>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={!file || busy || gps}>
            {busy ? <LoaderCircle className="animate-spin" /> : <ScanLine />}
            {busy ? "Analyzing…" : "Analyze " + mode}
          </button>
        </form>
        <section className="card stack" aria-live="polite">
          <h3>{result ? "Analysis results" : "Media preview"}</h3>
          {busy ? (
            <div className="empty">
              <LoaderCircle className="animate-spin" />
              Processing {mode}…
            </div>
          ) : result?.saved ? (
            <>
              <p className="success">
                {result.merged
                  ? "Merged with an open photo report within 15 m. Showing this submission."
                  : "Report saved to history."}
              </p>
              <div className="between">
                <b>
                  {video
                    ? (p.detectionCount ?? "Unknown") + " estimated tracks"
                    : result.detectionCount + " detected"}
                </b>
                <span
                  className={"badge " + (video ? p.severity : result.severity)}
                >
                  {video ? p.severity : result.severity}
                </span>
              </div>
              <Evidence
                report={p}
                preview={video ? null : preview}
                boxes={result.detections}
              />
              <div className="row">
                {p.lat != null ? (
                  <button className="soft" onClick={() => go("Map", p)}>
                    View on map
                  </button>
                ) : (
                  <small>No GPS recorded</small>
                )}
                <button className="link" onClick={() => go("History")}>
                  Open history
                </button>
              </div>
            </>
          ) : (
            <>
              {result && (
                <p className="success">{result.message} No report saved.</p>
              )}
              {preview ? (
                video ? (
                  <video src={preview} controls preload="metadata" />
                ) : (
                  <img
                    className="rounded-xl"
                    src={preview}
                    alt="Selected road"
                  />
                )
              ) : (
                <div className="empty">
                  <ScanLine />
                  <b>Select a road {mode}</b>
                  <p>
                    Detected potholes will appear here with severity estimates.
                  </p>
                </div>
              )}
            </>
          )}
          <small>
            Severity uses box area, model confidence and position in the frame.
            It cannot measure physical depth.
          </small>
        </section>
      </div>
    </div>
  );
}
