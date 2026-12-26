import { useState, useMemo } from "react";
import { getReport, updateStatus, deleteReport } from "../api";
import Evidence from "./Evidence";
import {
  MapPin,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Search,
} from "lucide-react";
const statuses = ["Reported", "In Progress", "Repaired"];
export default function MaintenanceTable({
  potholes,
  onUpdate,
  onViewOnMap,
  isAdmin,
  go,
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState({});
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState("Newest");
  const [detail, setDetail] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = potholes.filter(
      (p) =>
        Object.entries(filter).every(([k, v]) => !v || p[k] === v) &&
        [
          p._id,
          p.status,
          p.mediaType,
          p.severity,
          p.lat,
          p.lng,
          new Date(p.createdAt).toISOString().slice(0, 10),
        ]
          .join(" ")
          .toLowerCase()
          .includes(q),
    );
    const rank = { High: 3, Medium: 2, Low: 1 };
    if (sort === "Priority")
      rows.sort(
        (a, b) => (b.priority?.score ?? -1) - (a.priority?.score ?? -1),
      );
    if (sort === "Severity")
      rows.sort((a, b) => rank[b.severity] - rank[a.severity]);
    if (sort === "Oldest") rows.reverse();
    return rows;
  }, [potholes, search, filter, sort]);
  const pages = Math.max(1, Math.ceil(filtered.length / 10)),
    current = Math.min(pages, page);
  async function run(action, msg) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      if (msg) {
        setMessage(msg);
        await onUpdate();
      }
    } catch (e) {
      setError(
        e.response?.data?.error ||
          "Could not complete the request. Please retry.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <div className="between">
        <h1>Detection history</h1>
        <button className="primary" onClick={() => go("Detect")}>
          New detection
        </button>
      </div>
      <div className="card stack">
        <div className="row">
          <label className="search">
            <Search />
            <input
              aria-label="Search reports"
              type="search"
              placeholder="Search ID, date, status or location"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </label>
          {Object.entries({
            severity: ["High", "Medium", "Low"],
            status: statuses,
            mediaType: ["image", "video"],
          }).map(([k, opts]) => (
            <select
              aria-label={k}
              key={k}
              value={filter[k] || ""}
              onChange={(e) => {
                setFilter({ ...filter, [k]: e.target.value });
                setPage(1);
              }}
            >
              <option value="">
                {
                  {
                    severity: "All severities",
                    status: "All statuses",
                    mediaType: "All media",
                  }[k]
                }
              </option>
              {opts.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          ))}
          <select
            aria-label="Sort reports"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
          >
            {["Newest", "Oldest", "Severity", "Priority"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </div>
        <div className="between">
          <b>{filtered.length} matching reports</b>
          <small>
            {isAdmin
              ? "Maintenance access enabled"
              : "Sign in as admin to change repair status."}
          </small>
        </div>
        {error && <p role="alert">{error}</p>}
        {message && (
          <p className="success" role="status">
            {message}
          </p>
        )}
        {!filtered.length && (
          <div className="empty">
            {potholes.length
              ? "No matches. Try a different search or filter."
              : "No saved detections yet."}
          </div>
        )}
        {filtered.slice((current - 1) * 10, current * 10).map((p) => (
          <article key={p._id} className="stack entry">
            <div className="between">
              <div>
                <b className="capitalize">
                  {p.mediaType} · {p._id.slice(-6)}
                </b>
                <p>{new Date(p.createdAt).toLocaleString()}</p>
              </div>
              <div>
                <span className={"badge " + p.severity}>{p.severity}</span>
                <p>Priority {p.priority?.score ?? "—"}</p>
              </div>
              <div>
                <b>
                  {p.detectionCount ?? "Unknown"}{" "}
                  {p.mediaType === "video" ? "tracks" : "detections"}
                </b>
                <p>{p.reportCount} submissions</p>
              </div>
              {p.lat != null ? (
                <button className="link" onClick={() => onViewOnMap(p)}>
                  <MapPin />
                  {p.lat.toFixed(5)}, {p.lng.toFixed(5)}
                </button>
              ) : (
                <small>Unlocated</small>
              )}
              {isAdmin ? (
                <select
                  disabled={busy}
                  aria-label="Repair status"
                  value={p.status}
                  onChange={(e) =>
                    run(
                      () => updateStatus(p._id, e.target.value),
                      "Repair status updated.",
                    )
                  }
                >
                  {statuses.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              ) : (
                <b>{p.status}</b>
              )}
              <div className="row">
                <button
                  className="soft"
                  disabled={busy}
                  onClick={() =>
                    run(async () =>
                      setDetail(
                        detail?._id === p._id ? null : await getReport(p._id),
                      ),
                    )
                  }
                >
                  {detail?._id === p._id ? "Close" : "Inspect"}
                </button>
                {isAdmin && (
                  <button
                    title="Delete report"
                    className="danger"
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          "Permanently delete this report and its saved media?",
                        )
                      )
                        run(() => deleteReport(p._id), "Report deleted.");
                    }}
                  >
                    <Trash2 />
                  </button>
                )}
              </div>
            </div>
            {detail?._id === p._id && (
              <div className="detail stack">
                <small>
                  {p._id} · {p.source || "Source unknown"}
                </small>
                {p.reportCount > 1 && (
                  <p>
                    Original image shown. Report severity reflects the worst
                    submission.
                  </p>
                )}
                <Evidence report={detail} />
              </div>
            )}
          </article>
        ))}
        {pages > 1 && (
          <div className="row">
            <button
              className="soft"
              disabled={current === 1}
              onClick={() => setPage(current - 1)}
            >
              <ChevronLeft />
              Previous
            </button>
            {current} / {pages}
            <button
              className="soft"
              disabled={current === pages}
              onClick={() => setPage(current + 1)}
            >
              Next
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
