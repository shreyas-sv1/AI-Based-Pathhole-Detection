import axios from "axios";

const isProduction = Boolean(import.meta.env?.PROD);

function serviceUrl(value, name, developmentFallback) {
  const configured = value || developmentFallback;
  if (!configured) {
    throw new Error(`${name} must be configured for production builds.`);
  }
  let parsed;
  try {
    parsed = new URL(configured);
  } catch {
    throw new Error(`${name} must be a valid absolute URL.`);
  }
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    (isProduction &&
      parsed.protocol !== "https:" &&
      !["localhost", "127.0.0.1"].includes(parsed.hostname))
  ) {
    throw new Error(
      `${name} must use HTTPS in production and HTTP or HTTPS in development.`,
    );
  }
  return configured.replace(/\/$/, "");
}

const BASE = serviceUrl(
  import.meta.env?.VITE_API_URL,
  "VITE_API_URL",
  "http://127.0.0.1:5000",
);
const AI_BASE = serviceUrl(
  import.meta.env?.VITE_AI_API_URL,
  "VITE_AI_API_URL",
  "http://127.0.0.1:8000",
);
const api = axios.create({ baseURL: BASE });

let authToken = null;
let onUnauthorized = null;

api.interceptors.request.use((config) => {
  if (authToken) {
    config.headers.Authorization = `Bearer ${authToken}`;
  }
  return config;
});

api.interceptors.response.use(undefined, (error) => {
  if (error.response?.status === 401 && authToken) {
    authToken = null;
    onUnauthorized?.();
  }
  return Promise.reject(error);
});

export function setAuthToken(token, unauthorizedHandler) {
  authToken = token || null;
  onUnauthorized = unauthorizedHandler || null;
}

function normalizeSeverity(value) {
  if (!value) return value;
  const normalized = String(value).toLowerCase();
  if (["low", "medium", "high"].includes(normalized)) {
    return normalized[0].toUpperCase() + normalized.slice(1);
  }
  return value;
}

function normalizeDetection(detection) {
  if (!detection) return detection;
  return { ...detection, severity: normalizeSeverity(detection.severity) };
}

function normalizePothole(pothole) {
  if (!pothole) return pothole;
  const severity = normalizeSeverity(pothole.severity) || "Low";
  const detections = Array.isArray(pothole.detections)
    ? pothole.detections.map(normalizeDetection)
    : pothole.detections;
  const status = pothole.status === "Resolved" ? "Repaired" : pothole.status;
  const countReliable =
    pothole.countReliable ??
    pothole.uniqueCountReliable ??
    pothole.unique_count_reliable;
  const detectionCount =
    countReliable === false
      ? null
      : (pothole.count ?? pothole.detectionCount ?? detections?.length ?? 0);
  return { ...pothole, status, severity, detections, detectionCount };
}

function normalizeImageResult(result) {
  if (!result) return result;
  return {
    ...result,
    severity: normalizeSeverity(result.severity),
    overall_severity: normalizeSeverity(result.overall_severity),
    detections: Array.isArray(result.detections)
      ? result.detections.map(normalizeDetection)
      : result.detections,
    pothole: normalizePothole(result.pothole),
  };
}

function normalizeVideoResult(result) {
  if (!result) return result;
  return {
    ...result,
    max_severity: normalizeSeverity(result.max_severity),
    pothole: normalizePothole(result.pothole),
    detections_timeline: Array.isArray(result.detections_timeline)
      ? result.detections_timeline.map((item) => ({
          ...item,
          detections: Array.isArray(item.detections)
            ? item.detections.map(normalizeDetection)
            : item.detections,
        }))
      : result.detections_timeline,
  };
}

export const getPotholes = (params) =>
  api.get("/api/potholes", { params }).then((response) => {
    if (Array.isArray(response.data))
      return response.data.map(normalizePothole);
    if (Array.isArray(response.data?.data)) {
      return {
        ...response.data,
        data: response.data.data.map(normalizePothole),
      };
    }
    return params ? { ...response.data, data: [] } : [];
  });

export const getAnalytics = (params) =>
  api.get("/api/analytics", { params }).then((response) => response.data);

export const getHotspots = (params) =>
  api
    .get("/api/potholes/hotspots", { params })
    .then((response) => response.data);

export const getNearbyPotholes = (params) =>
  api.get("/api/potholes/nearby", { params }).then((response) => response.data);

export const downloadReportsCsv = (params) =>
  api
    .get("/api/potholes/export.csv", { params, responseType: "blob" })
    .then((response) => response.data);

export const loginAdmin = (apiKey) =>
  api.post("/api/auth/login", { apiKey }).then((response) => response.data);

export const updateStatus = (id, status) =>
  api
    .patch(`/api/potholes/${id}`, { status })
    .then((response) => response.data);

export const deleteReport = (id) =>
  api.delete(`/api/potholes/${id}`).then((response) => response.data);

export const reportImage = (formData) =>
  api
    .post("/api/report", formData)
    .then((response) => normalizeImageResult(response.data));

export const reportVideo = (formData) =>
  api
    .post("/api/report-video", formData, { timeout: 315000 })
    .then((response) => normalizeVideoResult(response.data));

export {
  AI_BASE,
  BASE,
  normalizeImageResult,
  normalizePothole,
  normalizeSeverity,
  normalizeVideoResult,
};

export const getReport = (id) =>
  api.get("/api/potholes/" + id).then((r) => normalizePothole(r.data));
export const health = () =>
  api.get("/api/health", { timeout: 5000 }).then((r) => r.data);
export async function inventory() {
  const rows = new Map();
  let page = 1;
  while (true) {
    const result = await getPotholes({ page, limit: 100, compact: 1 });
    for (const record of result.data) rows.set(record._id, record);
    if (page >= result.totalPages) break;
    page++;
  }
  return [...rows.values()];
}
