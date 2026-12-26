import { useState } from "react";
import { AI_BASE, BASE } from "../api";
import { ExternalLink } from "lucide-react";
export default function Evidence({ report, preview, boxes }) {
  const [failed, setFailed] = useState(false);
  const [size, setSize] = useState(null);
  const [show, setShow] = useState(true);
  const video = report.mediaType === "video";
  const src =
    preview || (video ? AI_BASE + report.videoUrl : BASE + report.imageUrl);
  const items =
    boxes ??
    report.imageBoxes ??
    (report.reportCount > 1 ? [] : report.detections) ??
    [];
  if (failed)
    return (
      <p role="alert">
        Media unavailable in this browser.{" "}
        <a href={src} target="_blank" rel="noreferrer">
          Open file
        </a>
      </p>
    );
  if (video)
    return (
      <div className="stack">
        {report.videoStats?.browserReady !== false ? (
          <video
            controls
            playsInline
            preload="metadata"
            src={src}
            onError={() => setFailed(true)}
          />
        ) : (
          <p>MP4V output requires a compatible video player.</p>
        )}
        <a className="link" href={src} target="_blank" rel="noreferrer">
          <ExternalLink />
          Open annotated video
        </a>
        {report.videoStats?.frames != null && (
          <p>
            {report.videoStats.frames} frames analyzed ·{" "}
            {report.videoStats.observations} observations ·{" "}
            {report.detectionCount ?? "Unknown"} estimated tracks
          </p>
        )}
      </div>
    );
  return (
    <div className="stack">
      <div className="photo">
        <img
          src={src}
          alt="Road inspection"
          onError={() => setFailed(true)}
          onLoad={(e) =>
            setSize([e.target.naturalWidth, e.target.naturalHeight])
          }
        />
        {size && show && (
          <svg viewBox={"0 0 " + size.join(" ")}>
            {items.map(({ bbox, severity, confidence }, i) => {
              if (!bbox) return null;
              const [x, y, r, b] = bbox;
              const color =
                { high: "#ff5050", medium: "#ffb511", low: "#52ecbe" }[
                  severity?.toLowerCase()
                ] || "white";
              const unit = size[0] / 36;
              const top = Math.max(0, y - unit * 1.3),
                left = Math.max(0, Math.min(x, size[0] - unit * 7));
              return (
                <g key={i}>
                  <rect
                    x={x}
                    y={y}
                    width={r - x}
                    height={b - y}
                    fill="none"
                    stroke={color}
                    strokeWidth={unit * 0.15}
                  />
                  <rect
                    x={left}
                    y={top}
                    width={unit * 7}
                    height={unit * 1.3}
                    fill={color}
                  />
                  <text
                    x={left + unit * 0.2}
                    y={top + unit}
                    fill="#12212a"
                    fontSize={unit * 0.85}
                    fontWeight="800"
                  >
                    {severity} {Math.round(confidence * 100)}%
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
      {!!items.length && (
        <label className="row">
          <input
            type="checkbox"
            checked={show}
            onChange={() => setShow(!show)}
          />
          Show detection boxes
        </label>
      )}
      {items.map((item, i) => (
        <div key={i} className="between entry">
          <b className="capitalize">
            {i + 1} · {item.severity}
          </b>
          <span>{(100 * item.confidence).toFixed(1)}% confidence</span>
          <small>{(item.area_ratio * 100).toFixed(2)}% of frame</small>
        </div>
      ))}
    </div>
  );
}
