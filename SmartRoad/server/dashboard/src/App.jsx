import React, {
  lazy,
  Suspense,
  useState,
  useEffect,
  useCallback,
  useRef,
} from "react";
import { inventory, health, loginAdmin, setAuthToken } from "./api.js";
const Overview = lazy(() => import("./components/Overview.jsx"));
const MapView = lazy(() => import("./components/MapView.jsx"));
const DetectionStudio = lazy(() => import("./components/DetectionStudio.jsx"));
const MaintenanceTable = lazy(
  () => import("./components/MaintenanceTable.jsx"),
);

import {
  LayoutDashboard,
  Map,
  ScanLine,
  ClipboardList,
  Shield,
  Sun,
  Moon,
  RefreshCw,
  X,
} from "lucide-react";
const tabs = [
  ["Overview", LayoutDashboard],
  ["Detect", ScanLine],
  ["Map", Map],
  ["History", ClipboardList],
];
export default function App() {
  const [darkMode, setDarkMode] = useState(() => {
    const savedTheme = window.localStorage.getItem("smartroad-theme");
    return savedTheme ? savedTheme === "dark" : false;
  });
  const [activeTab, setActiveTab] = useState("Overview");
  const [potholes, setPotholes] = useState([]);
  const [ready, setReady] = useState(null);
  const login = useRef(null);
  const sequence = useRef(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [highlightedPothole, setHighlightedPothole] = useState(null);
  const [adminToken, setAdminToken] = useState(null);
  const [adminKey, setAdminKey] = useState("");
  const [authError, setAuthError] = useState("");

  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
    window.localStorage.setItem("smartroad-theme", darkMode ? "dark" : "light");
  }, [darkMode]);

  const fetchPotholes = useCallback(async () => {
    const id = ++sequence.current;
    health()
      .then((h) => {
        if (id === sequence.current) setReady(h.ready);
      })
      .catch(() => {
        if (id === sequence.current) setReady(false);
      });
    try {
      const rows = await inventory();
      if (id === sequence.current) {
        setPotholes(rows);
        setError(null);
      }
    } catch {
      if (id === sequence.current)
        setError(
          "Reports unavailable. Check the backend and database, then refresh.",
        );
    } finally {
      if (id === sequence.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    const initial = setTimeout(fetchPotholes, 0);
    const timer = setInterval(fetchPotholes, 60000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [fetchPotholes]);
  const go = (tab, record = null) => {
    setHighlightedPothole(record);
    setActiveTab(tab);
    window.scrollTo(0, 0);
  };
  const handleLogin = async (event) => {
    event.preventDefault();
    setAuthError("");
    try {
      const result = await loginAdmin(adminKey);
      setAdminToken(result.token);
      setAuthToken(result.token, () => {
        setAdminToken(null);
        setAuthError("Your admin session expired. Please sign in again.");
      });
      setAdminKey("");
      login.current.close();
    } catch (loginError) {
      setAuthError(loginError.response?.data?.error || "Admin sign-in failed.");
    }
  };

  const handleLogout = () => {
    setAuthToken(null);
    setAdminToken(null);
    setAuthError("");
  };

  return (
    <div className="shell">
      <header>
        <div className="wrap top">
          <button className="brand" onClick={() => go("Overview")}>
            <img src="/favicon.svg" alt="" />
            SmartRoad
          </button>
          <nav>
            {tabs.map(([tab, Icon]) => (
              <button
                key={tab}
                aria-current={activeTab === tab ? "page" : undefined}
                onClick={() => go(tab)}
              >
                <Icon />
                {tab}
              </button>
            ))}
          </nav>
          <div className="row tools">
            <button
              title="Refresh reports"
              onClick={() => {
                setLoading(true);
                fetchPotholes();
              }}
            >
              <RefreshCw className={loading ? "animate-spin" : ""} />
            </button>
            <button title="Switch theme" onClick={() => setDarkMode(!darkMode)}>
              {darkMode ? <Sun /> : <Moon />}
            </button>
            <button
              className="admin"
              onClick={() =>
                adminToken
                  ? handleLogout()
                  : (setAuthError(""), login.current.showModal())
              }
            >
              <Shield />
              {adminToken ? "Sign out" : "Admin"}
            </button>
          </div>
        </div>
      </header>
      <dialog
        ref={login}
        onClose={() => {
          setAdminKey("");
          setAuthError("");
        }}
      >
        <form className="stack" onSubmit={handleLogin}>
          <div className="between">
            <h2>Maintenance access</h2>
            <button
              type="button"
              aria-label="Close"
              onClick={() => login.current.close()}
            >
              <X />
            </button>
          </div>
          <p>Sign in to update repairs and delete reports.</p>
          <input
            required
            type="password"
            autoComplete="current-password"
            aria-label="Admin key"
            placeholder="Admin key"
            value={adminKey}
            onChange={(e) => setAdminKey(e.target.value)}
          />
          {authError && <p role="alert">{authError}</p>}
          <button className="primary">Sign in</button>
        </form>
      </dialog>
      <main className="wrap stack">
        <div className="between meta">
          <span>Road infrastructure monitoring</span>
          <span className="row">
            <i className={ready ? "online" : ""} />
            {ready === null
              ? "Checking services"
              : ready
                ? "Services online"
                : "Service unavailable"}
          </span>
        </div>
        {error && <p role="alert">{error}</p>}
        {authError && (
          <p role="alert" onClick={() => setAuthError("")}>
            {authError}
          </p>
        )}
        <Suspense fallback={<p className="empty">Opening workspace…</p>}>
          {activeTab === "Overview" && (
            <Overview
              potholes={potholes}
              go={go}
              loading={loading}
              error={error}
            />
          )}
          {activeTab === "Map" && (
            <MapView
              potholes={potholes}
              darkMode={darkMode}
              highlightedPothole={highlightedPothole}
              onStatusUpdate={fetchPotholes}
              isAdmin={!!adminToken}
              onActionError={setAuthError}
            />
          )}
          {activeTab === "History" && (
            <MaintenanceTable
              potholes={potholes}
              onUpdate={fetchPotholes}
              onViewOnMap={(p) => go("Map", p)}
              isAdmin={!!adminToken}
              go={go}
            />
          )}
          <div hidden={activeTab !== "Detect"}>
            <DetectionStudio
              onNewReport={fetchPotholes}
              go={go}
              active={activeTab === "Detect"}
            />
          </div>
        </Suspense>
      </main>
    </div>
  );
}
