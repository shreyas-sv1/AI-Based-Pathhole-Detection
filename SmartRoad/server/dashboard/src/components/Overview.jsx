import { useEffect, useState } from "react";
import {
  BarChart,
  Bar,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";
import {
  ScanLine,
  FileText,
  MapPin,
  CheckCircle2,
  Clock,
  Download,
  ArrowRight,
} from "lucide-react";
import { downloadReportsCsv, getAnalytics } from "../api.js";
export default function Overview({ potholes, go, loading, error }) {
  const [dateRange, setDateRange] = useState({ startDate: "", endDate: "" });
  const [analytics, setAnalytics] = useState(null);
  const [analyticsError, setAnalyticsError] = useState("");
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let active = true;
    const params = {
      ...(dateRange.startDate ? { startDate: dateRange.startDate } : {}),
      ...(dateRange.endDate ? { endDate: dateRange.endDate } : {}),
    };
    getAnalytics(params)
      .then((result) => {
        if (active) {
          setAnalytics(result);
          setAnalyticsError("");
        }
      })
      .catch((error) => {
        if (active) {
          setAnalytics(null);
          setAnalyticsError(
            error.response?.data?.error || "Could not load database analytics.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [dateRange, potholes]);

  const exportCsv = async () => {
    setExporting(true);
    setAnalyticsError("");
    try {
      const params = {
        ...(dateRange.startDate ? { startDate: dateRange.startDate } : {}),
        ...(dateRange.endDate ? { endDate: dateRange.endDate } : {}),
      };
      const blob = await downloadReportsCsv(params);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "pothole-reports.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      setAnalyticsError(
        error.response?.status === 413
          ? "Narrow the date range to at most 10,000 reports."
          : "CSV export failed.",
      );
    } finally {
      setExporting(false);
    }
  };
  const a = analytics;
  const done = a?.statusDistribution.repaired;
  const metrics = [
    [FileText, "Total reports", a?.totalReports],
    [Clock, "Awaiting repair", a && a.totalReports - done],
    [MapPin, "Geotagged", a?.locatedReports],
    [CheckCircle2, "Repaired", done],
  ];
  return (
    <div className="stack">
      <section className="hero">
        <svg viewBox="0 0 560 220" aria-hidden="true">
          {Array.from({ length: 28 }, (_, i) => (
            <path
              key={i}
              d={"M " + (40 + i * 16) + " 260 q -105 -100 65 -134 t 65 -176"}
              fill="none"
              stroke="#6dffe7"
              opacity=".16"
            />
          ))}
          <path
            id="road"
            d="M85 245 C100 125 475 170 367 75 Q300 5 440 -35"
            fill="none"
            stroke="#4a838a"
            strokeWidth="78"
          />
          <use href="#road" stroke="#133744" strokeWidth="74" />
          <path
            d="M85 245 C100 125 475 170 367 75 Q300 5 440 -35"
            fill="none"
            stroke="#102f3b"
            strokeWidth="74"
          />
          <path
            d="M85 245 C100 125 475 170 367 75 Q300 5 440 -35"
            fill="none"
            stroke="#d5f1ef"
            strokeDasharray="17 14"
            strokeWidth="3"
          />
          <circle cx="337" cy="138" r="44" fill="#57f8c5" opacity=".17" />
          <circle cx="337" cy="138" r="26" stroke="#57f8c5" fill="none" />
          <circle
            cx="337"
            cy="138"
            r="11"
            fill="#64ffc7"
            stroke="white"
            strokeWidth="3"
          />
        </svg>
        <h1>Road condition overview</h1>
        <p>Inspect road footage, locate potholes and track repairs.</p>
        <button className="primary" onClick={() => go("Detect")}>
          <ScanLine />
          New detection
        </button>
      </section>
      <div className="between">
        <h2>Report analytics</h2>
        <div className="row filters">
          {["startDate", "endDate"].map((key, i) => (
            <label key={key}>
              {i ? "To" : "From"}{" "}
              <input
                type="date"
                value={dateRange[key]}
                onChange={(e) =>
                  setDateRange({ ...dateRange, [key]: e.target.value })
                }
              />
            </label>
          ))}
          {(dateRange.startDate || dateRange.endDate) && (
            <button
              className="soft"
              onClick={() => setDateRange({ startDate: "", endDate: "" })}
            >
              Reset
            </button>
          )}
          <button
            className="soft"
            disabled={!a || exporting}
            onClick={exportCsv}
          >
            <Download />
            {exporting ? "Exporting…" : "Export CSV"}
          </button>
        </div>
      </div>
      {analyticsError && <p role="alert">{analyticsError}</p>}
      <div className="stats">
        {metrics.map(([Icon, title, n], i) => (
          <section key={title} className={"card stat s" + i}>
            <span>
              <Icon />
            </span>
            <div>
              <p>{title}</p>
              <strong>{n ?? "—"}</strong>
            </div>
          </section>
        ))}
      </div>
      <div className="split">
        <section className="card stack">
          <div className="between">
            <h3>Reports by day</h3>
            <small>UTC · latest 30 active days</small>
          </div>
          {a?.totalReports ? (
            <div style={{ height: 180 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={a.dailyTrend.slice(-30)}>
                  <CartesianGrid vertical={false} stroke="var(--line)" />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(v) => v.slice(5)}
                    fontSize={12}
                    minTickGap={18}
                  />
                  <YAxis allowDecimals={false} width={28} fontSize={12} />
                  <Tooltip
                    cursor={false}
                    contentStyle={{
                      background: "var(--paper)",
                      borderColor: "var(--line)",
                      borderRadius: 12,
                    }}
                  />
                  <Bar
                    dataKey="reports"
                    fill="#0ca88d"
                    maxBarSize={48}
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="empty">
              {a
                ? "No reports in this period."
                : analyticsError
                  ? "Analytics unavailable."
                  : "Loading analytics…"}
            </div>
          )}
        </section>
        <section className="card stack">
          <h3>Severity distribution</h3>
          {["high", "medium", "low"].map((k) => (
            <div key={k}>
              <div className="between capitalize">
                <b>{k}</b>
                <b>{a?.severityDistribution[k] ?? "—"}</b>
              </div>
              <div className="track">
                <div
                  className={k}
                  style={{
                    width:
                      (a?.totalReports
                        ? (100 * a.severityDistribution[k]) / a.totalReports
                        : 0) + "%",
                  }}
                />
              </div>
            </div>
          ))}
          <small>
            {a?.statusDistribution.reported ?? "—"} reported ·{" "}
            {a?.statusDistribution["in progress"] ?? "—"} in progress ·{" "}
            {a?.repeatReports ?? "—"} repeat submissions merged
          </small>
        </section>
      </div>
      <section className="card stack">
        <div className="between">
          <h3>Latest reports · all dates</h3>
          <button className="link" onClick={() => go("History")}>
            View history <ArrowRight />
          </button>
        </div>
        {potholes.slice(0, 4).map((p) => (
          <div key={p._id} className="between entry">
            <b className="capitalize">
              {p.mediaType} · {p._id.slice(-6)}
            </b>
            <span className={"badge " + p.severity}>{p.severity}</span>
            <p>{p.status}</p>
            <small>{new Date(p.createdAt).toLocaleString()}</small>
          </div>
        ))}
        {!potholes.length && (
          <p>
            {loading
              ? "Loading reports…"
              : error
                ? "Cannot load history."
                : "Run your first detection to start a repair history."}
          </p>
        )}
      </section>
    </div>
  );
}
