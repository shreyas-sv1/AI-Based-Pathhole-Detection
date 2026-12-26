require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const multer = require("multer");
const axios = require("axios");
const FormData = require("form-data");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const jwt = require("jsonwebtoken");
const { v4: uuidv4 } = require("uuid");

const app = express();

// ----------------------------------------------------
// 1. Environment Configuration & Validation
// ----------------------------------------------------
const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI;
const AI_API_URL = (process.env.AI_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
const AI_API_KEY = process.env.AI_API_KEY;
const ADMIN_API_KEY = process.env.ADMIN_API_KEY;
const JWT_SECRET = process.env.JWT_SECRET;
const NODE_ENV = process.env.NODE_ENV || "development";
const IS_PRODUCTION = NODE_ENV === "production";
const parsePositiveInt = (name, fallback) => {
    const raw = process.env[name] || String(fallback);
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < 1) {
        throw new Error(`${name} must be a positive integer.`);
    }
    return value;
};
const MAX_IMAGE_SIZE_MB = parsePositiveInt("MAX_IMAGE_SIZE_MB", 10);
const MAX_VIDEO_SIZE_MB = parsePositiveInt("MAX_VIDEO_SIZE_MB", 100);

const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean)
    : ["http://localhost:5173", "http://localhost:3000", "http://127.0.0.1:5173"];

const validateStartupEnvironment = (env = process.env) => {
    const missing = ["MONGO_URI", "ADMIN_API_KEY", "JWT_SECRET"].filter((name) => !env[name]);
    if (missing.length) {
        throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
    }

    if (env.NODE_ENV === "production") {
        const productionMissing = ["ALLOWED_ORIGINS", "AI_API_URL", "AI_API_KEY"]
            .filter((name) => !env[name]);
        if (productionMissing.length) {
            throw new Error(`Missing production environment variables: ${productionMissing.join(", ")}`);
        }
        for (const name of ["ADMIN_API_KEY", "JWT_SECRET", "AI_API_KEY"]) {
            if (env[name].length < 32 || /replace|change|example|placeholder/i.test(env[name])) {
                throw new Error(`${name} must be a non-placeholder secret of at least 32 characters in production.`);
            }
        }
        if (env.ADMIN_API_KEY === env.JWT_SECRET || env.ADMIN_API_KEY === env.AI_API_KEY || env.JWT_SECRET === env.AI_API_KEY) {
            throw new Error("Production secrets must be different values.");
        }
        const origins = env.ALLOWED_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean);
        if (!origins.length || origins.includes("*")) {
            throw new Error("ALLOWED_ORIGINS must contain exact origins and must not include '*'.");
        }
        for (const origin of origins) {
            let parsed;
            try {
                parsed = new URL(origin);
            } catch {
                throw new Error("ALLOWED_ORIGINS must contain valid origin URLs.");
            }
            if (parsed.protocol !== "https:") {
                throw new Error("Production ALLOWED_ORIGINS must use HTTPS.");
            }
            if (parsed.origin !== origin) {
                throw new Error("ALLOWED_ORIGINS entries must be origins without paths, queries, or fragments.");
            }
        }
        let aiUrl;
        try {
            aiUrl = new URL(env.AI_API_URL);
        } catch {
            throw new Error("AI_API_URL must be a valid URL in production.");
        }
        if (!["http:", "https:"].includes(aiUrl.protocol)
            || ["localhost", "127.0.0.1", "::1"].includes(aiUrl.hostname)) {
            throw new Error("Production AI_API_URL must use a reachable non-localhost service URL.");
        }
    }
};

const safeEqual = (candidate, expected) => {
    if (typeof candidate !== "string" || typeof expected !== "string") return false;
    const candidateBytes = Buffer.from(candidate);
    const expectedBytes = Buffer.from(expected);
    return candidateBytes.length === expectedBytes.length
        && crypto.timingSafeEqual(candidateBytes, expectedBytes);
};

// ----------------------------------------------------
// 2. Security, CORS & Logging Middleware
// ----------------------------------------------------
app.use(
    helmet({
        crossOriginResourcePolicy: { policy: "cross-origin" },
        contentSecurityPolicy: false,
    })
);

app.use(
    cors({
        origin: (origin, callback) => {
            if (!origin || ALLOWED_ORIGINS.includes(origin)) {
                callback(null, true);
            } else {
                const error = new Error(`Origin ${origin} not permitted by CORS policy`);
                error.status = 403;
                callback(error);
            }
        },
        credentials: false,
    })
);

if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
app.use(morgan(IS_PRODUCTION ? "combined" : "dev"));
app.use(express.json({ limit: "1mb" }));

// Global Rate Limiter
const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 500,
    message: { error: "Too many requests from this IP, please try again later." },
});
app.use("/api/", apiLimiter);
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many login attempts. Please try again later." },
});
const uploadLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Upload limit reached. Please try again later." },
});

// Static Asset Directories
const UPLOADS_DIR = path.resolve(__dirname, process.env.UPLOADS_DIR || "uploads");
const VIDEO_DIR = path.resolve(__dirname, process.env.VIDEO_UPLOAD_DIR || "../ai-service/uploads_video");
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
// Express resolves the directory on each request. AI startup may create it later.
app.use("/video-uploads", express.static(VIDEO_DIR));
app.use("/uploads", express.static(UPLOADS_DIR));

// ----------------------------------------------------
// 3. Database Connection & Mongoose Models
// ----------------------------------------------------
const STATUS_ENUM = ["Reported", "In Progress", "Repaired"];

const potholeSchema = new mongoose.Schema({
    imageUrl: { type: String },
    imageBoxes: { type: Array, default: undefined },
    source: String,
    videoStats: { frames: Number, observations: Number, fps: Number, interval: Number, browserReady: Boolean },
    videoUrl: { type: String },
    lat: { type: Number },
    lng: { type: Number },
    location: {
        type: {
            type: String,
            enum: ["Point"],
        },
        coordinates: {
            type: [Number], // [lng, lat]
            default: undefined,
        },
    },
    severity: {
        type: String,
        enum: ["low", "medium", "high", "Low", "Medium", "High"],
        default: "Low",
    },
    confidence: { type: Number },
    count: { type: Number, default: 1 },
    countReliable: { type: Boolean },
    reportCount: { type: Number, default: 1 },
    detections: { type: Array, default: [] },
    status: {
        type: String,
        enum: STATUS_ENUM,
        default: "Reported",
    },
    mediaType: {
        type: String,
        enum: ["image", "video"],
        default: "image",
    },
    createdAt: { type: Date, default: Date.now },
});

// Indexes for fast geospatial lookup and dashboard filtering
potholeSchema.index({ location: "2dsphere" });
potholeSchema.index({ status: 1, createdAt: -1 });
potholeSchema.index({ createdAt: -1 });

const Pothole = mongoose.model("Pothole", potholeSchema);

const requestError = (message) => Object.assign(new Error(message), { status: 400 });

const parseCoordinatePair = (latValue, lngValue) => {
    const latMissing = latValue === undefined || latValue === null || latValue === "";
    const lngMissing = lngValue === undefined || lngValue === null || lngValue === "";
    if (latMissing && lngMissing) return null;
    if (latMissing !== lngMissing) throw requestError("Latitude and longitude must be supplied together.");

    if ([latValue, lngValue].some(v => !["string","number"].includes(typeof v) || !String(v).trim())) {
        throw requestError("Supply numeric coordinates.");
    }
    const lat = Number(latValue);
    const lng = Number(lngValue);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        throw requestError("Latitude or longitude is outside the valid geographic range.");
    }
    return { lat, lng };
};

const parseDateBound = (value, endOfDay = false) => {
    if (value === undefined || value === null || value === "") return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
        const [year, month, day] = String(value).split("-").map(Number);
        const calendarDate = new Date(Date.UTC(year, month - 1, day));
        if (calendarDate.getUTCFullYear() !== year
            || calendarDate.getUTCMonth() !== month - 1
            || calendarDate.getUTCDate() !== day) {
            throw requestError("Invalid date filter.");
        }
    }
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) throw requestError("Invalid date filter.");
    if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
        date.setUTCHours(23, 59, 59, 999);
    }
    return date;
};

const buildReportFilter = (params = {}) => {
    const filter = {};
    if (params.status && params.status !== "All") {
        if (!STATUS_ENUM.includes(params.status)) throw requestError("Invalid status filter.");
        filter.status = params.status;
    }
    if (params.severity && params.severity !== "All") {
        const severity = String(params.severity).toLowerCase();
        if (!["low", "medium", "high"].includes(severity)) {
            throw requestError("Invalid severity. Must be low, medium, or high.");
        }
        filter.severity = { $in: [severity, severity[0].toUpperCase() + severity.slice(1)] };
    }
    if (params.mediaType && params.mediaType !== "All") {
        if (!["image", "video"].includes(params.mediaType)) throw requestError("Invalid media type.");
        filter.mediaType = params.mediaType;
    }
    const startDate = parseDateBound(params.startDate);
    const endDate = parseDateBound(params.endDate, true);
    if (startDate || endDate) {
        if (startDate && endDate && startDate > endDate) {
            throw requestError("Start date must be on or before end date.");
        }
        filter.createdAt = {};
        if (startDate) filter.createdAt.$gte = startDate;
        if (endDate) filter.createdAt.$lte = endDate;
    }
    return filter;
};

const calculatePriority = (report, now = Date.now()) => {
    if (report?.status === "Repaired") return { active: false, score: null, components: null };
    const severity = String(report?.severity || "").toLowerCase();
    const severityScore = severity === "high" ? 45 : severity === "medium" ? 30 : severity === "low" ? 15 : 0;
    const confidenceScore = Math.max(0, Math.min(20, Number(report?.confidence || 0) * 20));
    const repeats = Math.max(0, Number(report?.reportCount || 1) - 1);
    const repeatScore = Math.min(20, repeats * 5);
    const createdAt = new Date(report?.createdAt || now).getTime();
    const ageDays = Math.max(0, (now - createdAt) / 86400000);
    const ageScore = Math.min(15, ageDays);
    const components = {
        severity: Math.round(severityScore),
        confidence: Math.round(confidenceScore),
        repeatReports: Math.round(repeatScore),
        age: Math.round(ageScore),
    };
    const score = Math.max(0, Math.min(100, Object.values(components).reduce((sum, value) => sum + value, 0)));
    return { active: true, score, components };
};

const videoCountFields = (data) => {
    const count = data?.unique_potholes_count;
    const countReliable = typeof count === "number" && Number.isFinite(count);
    return {
        count: countReliable ? count : null,
        countReliable,
    };
};

const severityRank = (severity) => {
    const rank = { low: 1, medium: 2, high: 3 };
    return rank[String(severity || "").toLowerCase()] || 0;
};

const mergeImageReport = (match, incoming) => {
    match.reportCount = (match.reportCount || 1) + 1;
    match.detections = [
        ...(Array.isArray(match.detections) ? match.detections : []),
        ...(Array.isArray(incoming.detections) ? incoming.detections : []),
    ].slice(-50);
    match.count = Math.max(match.count || 0, incoming.count || 0);

    if (severityRank(incoming.severity) > severityRank(match.severity)) {
        match.severity = incoming.severity;
    }

    const confidences = [match.confidence, incoming.confidence].filter(Number.isFinite);
    match.confidence = confidences.length ? Math.max(...confidences) : null;
    return match;
};

const withPriority = (report) => {
    const plain = typeof report.toObject === "function" ? report.toObject() : { ...report };
    return { ...plain, priority: calculatePriority(plain) };
};

// ----------------------------------------------------
// 4. Multer Upload Validation & Configuration
// ----------------------------------------------------
const STAGING = path.join(UPLOADS_DIR, ".staging");
fs.mkdirSync(STAGING, { recursive: true });
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, STAGING),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        cb(null, `${uuidv4()}${ext}`);
    },
});

const imageFileFilter = (req, file, cb) => {
    const allowedMimes = ["image/jpeg", "image/png", "image/webp", "image/jpg"];
    const allowedExts = [".jpg", ".jpeg", ".png", ".webp"];
    const ext = path.extname(file.originalname).toLowerCase();

    if (allowedMimes.includes(file.mimetype) && allowedExts.includes(ext)) {
        cb(null, true);
    } else {
        cb(requestError("Invalid image upload. The extension and MIME type must both match a supported JPG, PNG, or WEBP image."));
    }
};

const videoFileFilter = (req, file, cb) => {
    const allowedMimes = ["video/mp4", "video/quicktime", "video/x-msvideo", "video/webm", "video/mkv", "video/x-matroska"];
    const allowedExts = [".mp4", ".mov", ".avi", ".webm", ".mkv"];
    const ext = path.extname(file.originalname).toLowerCase();

    if (allowedMimes.includes(file.mimetype) && allowedExts.includes(ext)) {
        cb(null, true);
    } else {
        cb(requestError("Invalid video upload. The extension and MIME type must both match a supported MP4, MOV, AVI, WEBM, or MKV video."));
    }
};

const uploadImage = multer({
    storage,
    fileFilter: imageFileFilter,
    limits: { files: 1, fields: 4, fieldSize: 256, parts: 6, fileSize: MAX_IMAGE_SIZE_MB * 1024 * 1024 },
});

const uploadVideo = multer({
    storage,
    fileFilter: videoFileFilter,
    limits: { files: 1, fields: 4, fieldSize: 256, parts: 6, fileSize: MAX_VIDEO_SIZE_MB * 1024 * 1024 },
});

// ----------------------------------------------------
// 5. Authentication & Helper Utilities
// ----------------------------------------------------
const requireAdminAuth = (req, res, next) => {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;

    if (token) {
        try {
            const payload = jwt.verify(token, JWT_SECRET);
            if (payload.role === "admin") {
                return next();
            }
        } catch {
            // Invalid or expired tokens are rejected below.
        }
    }

    return res.status(401).json({
        error: "Unauthorized: A valid admin bearer token is required for this action.",
    });
};

const safeDeleteFile = (filePath) => {
    if (!filePath) return;
    try {
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
        }
    } catch (e) {
        console.warn(`Could not delete file ${filePath}:`, e.message);
    }
};

// ----------------------------------------------------
// 6. Routes
// ----------------------------------------------------

// GET /api/health
app.get("/api/health", async (req, res) => {
    const dbState = mongoose.connection.readyState === 1 ? "connected" : "disconnected";
    let aiState = "unreachable";
    try {
        const { data } = await axios.get(`${AI_API_URL}/health`, { timeout: 2000 });
        aiState = data.ready === false ? "not-ready" : data.status || "healthy";
    } catch {
        aiState = "unreachable";
    }
    const ready = dbState === "connected" && aiState === "healthy";
    res.status(ready ? 200 : 503).json({
        status: ready ? "healthy" : "degraded",
        ready,
        database: dbState,
        ai_service: aiState,
        timestamp: new Date().toISOString(),
    });
});

// POST /api/auth/login (Admin authentication verification)
app.post("/api/auth/login", loginLimiter, (req, res) => {
    const { apiKey, password } = req.body || {};
    const key = apiKey || password;
    if (safeEqual(key, ADMIN_API_KEY)) {
        const token = jwt.sign({ role: "admin" }, JWT_SECRET, { expiresIn: "8h" });
        return res.json({ success: true, token, expiresIn: "8h", message: "Admin authenticated." });
    }
    return res.status(401).json({ success: false, error: "Invalid admin credentials." });
});

// POST /api/report - Image upload & AI detection
app.post("/api/report", uploadLimiter, uploadImage.single("image"), async (req, res, next) => {
    if (!req.file) {
        return res.status(400).json({ error: "No image file provided in 'image' field." });
    }

    let uploadedPath = req.file.path;
    try {
        const coordinates = parseCoordinatePair(req.body.lat, req.body.lng);
        const fd = new FormData();
        fd.append("file", fs.createReadStream(uploadedPath), req.file.filename);
        if (coordinates) {
            fd.append("lat", String(coordinates.lat));
            fd.append("lng", String(coordinates.lng));
        }

        const aiResponse = await axios.post(`${AI_API_URL}/detect`, fd, {
            headers: {
                ...fd.getHeaders(),
                ...(AI_API_KEY ? { Authorization: `Bearer ${AI_API_KEY}` } : {}),
            },
            timeout: 60000,
        });
        const data = aiResponse.data;

        // Cleanup orphan file if no pothole detected
        if (!data.count || data.count === 0) {
            safeDeleteFile(uploadedPath);
            return res.json({
                saved: false,
                message: "No pothole detected in image.",
                result: data,
            });
        }

        const reportLat = data.lat !== null && data.lat !== undefined ? parseFloat(data.lat) : (coordinates?.lat ?? null);
        const reportLng = data.lng !== null && data.lng !== undefined ? parseFloat(data.lng) : (coordinates?.lng ?? null);
        const topConfidence = data.detections && data.detections.length > 0
            ? Math.max(...data.detections.map((d) => d.confidence || 0))
            : null;

        // Deduplication: Check the nearest non-repaired report within 15 meters
        if (Number.isFinite(reportLat) && Number.isFinite(reportLng)) {
            const match = await Pothole.findOne({
                status: { $ne: "Repaired" }, mediaType: "image",
                location: {
                    $near: {
                        $geometry: {
                            type: "Point",
                            coordinates: [reportLng, reportLat],
                        },
                        $maxDistance: 15,
                    },
                },
            });
            if (match) {
                // Keep the retained photo paired only with its original boxes.
                if (!match.imageBoxes && match.reportCount === 1) match.imageBoxes = match.detections;
                mergeImageReport(match, {
                    count: data.count,
                    severity: data.overall_severity || "low",
                    confidence: topConfidence,
                    detections: data.detections,
                });
                await match.save();

                // Delete redundant image upload since it is merged
                safeDeleteFile(uploadedPath);

                return res.json({
                    saved: true,
                    merged: true,
                    message: "Nearby pothole report found; merged reports within 15 meters.",
                    pothole: match,
                    detectionCount: data.count,
                    count: match.count,
                    severity: data.overall_severity,
                    confidence: topConfidence,
                    detections: data.detections,
                    imageUrl: match.imageUrl,
                });
            }
        }

        const docData = {
            source: coordinates ? "Submitted" : reportLat != null ? "EXIF" : "Unlocated",
            imageBoxes: data.detections,
            imageUrl: `/uploads/${req.file.filename}`,
            lat: reportLat,
            lng: reportLng,
            severity: data.overall_severity || "low",
            confidence: topConfidence,
            count: data.count,
            reportCount: 1,
            detections: data.detections,
            mediaType: "image",
            status: "Reported",
        };

        if (reportLat !== null && reportLng !== null) {
            docData.location = {
                type: "Point",
                coordinates: [reportLng, reportLat],
            };
        }

        const destination = path.join(UPLOADS_DIR, req.file.filename);
        await fs.promises.rename(uploadedPath, destination);
        uploadedPath = destination;
        const doc = await Pothole.create(docData);

        res.json({
            saved: true,
            pothole: doc,
            detectionCount: data.count,
            count: data.count,
            severity: data.overall_severity,
            confidence: topConfidence,
            detections: data.detections,
            imageUrl: doc.imageUrl,
        });
    } catch (err) {
        safeDeleteFile(uploadedPath);
        next(err);
    }
});

// POST /api/report-video - Video upload & AI processing
app.post("/api/report-video", uploadLimiter, uploadVideo.single("video"), async (req, res, next) => {
    if (!req.file) {
        return res.status(400).json({ error: "No video file provided in 'video' field." });
    }

    let generated;
    const tempVideoPath = req.file.path;
    try {
        const coordinates = parseCoordinatePair(req.body.lat, req.body.lng);
        const fd = new FormData();
        fd.append("file", fs.createReadStream(tempVideoPath), req.file.filename);
        if (coordinates) {
            fd.append("lat", String(coordinates.lat));
            fd.append("lng", String(coordinates.lng));
        }

        const aiResponse = await axios.post(`${AI_API_URL}/detect-video`, fd, {
            headers: {
                ...fd.getHeaders(),
                ...(AI_API_KEY ? { Authorization: `Bearer ${AI_API_KEY}` } : {}),
            },
            maxContentLength: Infinity,
            maxBodyLength: Infinity,
            timeout: 300000,
        });
        const data = aiResponse.data;

        // Delete incoming uploaded temporary video file after processing
        safeDeleteFile(tempVideoPath);

        if (!data.total_detections) {
            return res.json({saved:false, message:"No potholes detected in the analyzed frames.", result:data});
        }
        generated = data.annotated_video_url;
        const videoLat = coordinates?.lat ?? (data.lat !== undefined ? data.lat : null);
        const videoLng = coordinates?.lng ?? (data.lng !== undefined ? data.lng : null);

        const docData = {
            lat: videoLat,
            lng: videoLng,
            severity: data.max_severity || "low",
            source: coordinates ? "Submitted" : "Unlocated",
            videoStats: {frames:data.total_frames_analyzed, observations:data.total_detections,
                fps:data.fps, interval:data.sample_interval, browserReady:data.browser_ready},
            confidence: data.detections_timeline.reduce((best, frame) =>
                frame.detections.reduce((m, d) => Math.max(m, d.confidence), best), 0),
            ...videoCountFields(data),
            reportCount: 1,
            detections: data.detections_timeline || [],
            mediaType: "video",
            videoUrl: data.annotated_video_url,
            status: "Reported",
        };

        if (videoLat !== null && videoLng !== null && !isNaN(videoLat) && !isNaN(videoLng)) {
            docData.location = {
                type: "Point",
                coordinates: [videoLng, videoLat],
            };
        }

        const doc = await Pothole.create(docData);

        res.json({
            saved: true,
            pothole: doc,
            ...data,
        });
    } catch (err) {
        safeDeleteFile(tempVideoPath);
        if (/^\/video-uploads\/[a-f0-9]{32}\.mp4$/.test(generated)) {
            await axios.delete(AI_API_URL + generated, {timeout:5000,
                headers: AI_API_KEY ? {Authorization: 'Bearer ' + AI_API_KEY} : {}
            }).catch(() => console.warn("Could not remove uncommitted annotation", generated));
        }
        next(err);
    }
});

// GET /api/potholes - Query reports with optional filters and pagination
app.get("/api/potholes", async (req, res, next) => {
    try {
        const filter = buildReportFilter(req.query);
        const page = req.query.page;
        const limit = req.query.limit;
        const pageNum = page === undefined ? 1 : Number(page);
        const limitNum = limit === undefined ? (page === undefined ? 100 : 20) : Number(limit);
        if (!Number.isSafeInteger(pageNum) || pageNum < 1
            || !Number.isSafeInteger(limitNum) || limitNum < 1 || limitNum > 100) {
            throw requestError("Page must be a positive integer and limit must be between 1 and 100.");
        }
        const skip = (pageNum - 1) * limitNum;

        const [total, data] = await Promise.all([
            Pothole.countDocuments(filter),
            Pothole.find(filter).select(req.query.compact === "1" ? "-detections -imageBoxes" : "")
                .sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limitNum),
        ]);

        if (page === undefined && limit === undefined) {
            return res.json(data.map(withPriority));
        }
        res.json({
            total,
            page: pageNum,
            limit: limitNum,
            totalPages: Math.ceil(total / limitNum),
            data: data.map(withPriority),
        });
    } catch (err) {
        next(err);
    }
});

app.get("/api/analytics", async (req, res, next) => {
    try {
        const match = buildReportFilter(req.query);
        const [summary, severityRows, statusRows, dailyTrend] = await Promise.all([
            Pothole.aggregate([
                { $match: match },
                {
                    $group: {
                        _id: null,
                        totalReports: { $sum: 1 },
                        locatedReports: {
                            $sum: { $cond: [{ $and: [{ $ne: ["$lat", null] }, { $ne: ["$lng", null] }] }, 1, 0] },
                        },
                        repeatReports: { $sum: { $ifNull: ["$reportCount", 1] } },
                    },
                },
            ]),
            Pothole.aggregate([
                { $match: match },
                { $group: { _id: { $toLower: "$severity" }, count: { $sum: 1 } } },
            ]),
            Pothole.aggregate([
                { $match: match },
                { $group: { _id: { $toLower: "$status" }, count: { $sum: 1 } } },
            ]),
            Pothole.aggregate([
                { $match: match },
                {
                    $group: {
                        _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "UTC" } },
                        reports: { $sum: 1 },
                    },
                },
                { $sort: { _id: -1 } },
                { $limit: 366 }, { $sort: { _id: 1 } },
                { $project: { _id: 0, date: "$_id", reports: 1 } },
            ]),
        ]);
        const severityDistribution = { low: 0, medium: 0, high: 0 };
        for (const row of severityRows) {
            if (Object.prototype.hasOwnProperty.call(severityDistribution, row._id)) {
                severityDistribution[row._id] = row.count;
            }
        }
        const statusDistribution = { reported: 0, "in progress": 0, repaired: 0 };
        for (const row of statusRows) {
            if (Object.prototype.hasOwnProperty.call(statusDistribution, row._id)) {
                statusDistribution[row._id] = row.count;
            }
        }
        const values = summary[0] || { totalReports: 0, locatedReports: 0, repeatReports: 0 };
        res.json({
            totalReports: values.totalReports,
            locatedReports: values.locatedReports,
            repeatReports: Math.max(0, values.repeatReports - values.totalReports),
            severityDistribution,
            statusDistribution,
            dailyTrend,
        });
    } catch (err) {
        next(err);
    }
});

app.get("/api/potholes/hotspots", async (req, res, next) => {
    try {
        const precision = req.query.precision === undefined ? 3 : Number(req.query.precision);
        if (!Number.isInteger(precision) || precision < 2 || precision > 6) {
            throw requestError("Precision must be an integer between 2 and 6.");
        }
        const filter = buildReportFilter(req.query);
        filter.lat = { $ne: null };
        filter.lng = { $ne: null };
        const data = await Pothole.aggregate([
            { $match: filter },
            {
                $group: {
                    _id: { lat: { $round: ["$lat", precision] }, lng: { $round: ["$lng", precision] } },
                    reports: { $sum: 1 },
                    highSeverity: {
                        $sum: { $cond: [{ $in: [{ $toLower: "$severity" }, ["high"]] }, 1, 0] },
                    },
                },
            },
            {
                $project: {
                    _id: 0,
                    lat: "$_id.lat",
                    lng: "$_id.lng",
                    reports: 1,
                    highSeverity: 1,
                },
            },
            { $sort: { reports: -1 } },
            { $limit: 1000 },
        ]);
        res.json({ data });
    } catch (err) {
        next(err);
    }
});

app.get("/api/potholes/nearby", async (req, res, next) => {
    try {
        const coordinates = parseCoordinatePair(req.query.lat, req.query.lng);
        if (!coordinates) throw requestError("Latitude and longitude are required.");
        const radiusMeters = req.query.radiusMeters === undefined ? 500 : Number(req.query.radiusMeters);
        const limit = req.query.limit === undefined ? 100 : Number(req.query.limit);
        if (!Number.isFinite(radiusMeters) || radiusMeters < 1 || radiusMeters > 50000
            || !Number.isInteger(limit) || limit < 1 || limit > 100) {
            throw requestError("radiusMeters must be 1–50000 and limit must be between 1 and 100.");
        }
        const filter = buildReportFilter(req.query);
        filter.location = {
            $near: {
                $geometry: {
                    type: "Point",
                    coordinates: [coordinates.lng, coordinates.lat],
                },
                $maxDistance: radiusMeters,
            },
        };
        const data = await Pothole.find(filter).select("-detections -imageBoxes").limit(limit);
        res.json({ data: data.map(withPriority), count: data.length });
    } catch (err) {
        next(err);
    }
});

app.get("/api/potholes/export.csv", async (req, res, next) => {
    try {
        const filter = buildReportFilter(req.query);
        const reports = await Pothole.find(filter).select("-detections -imageBoxes").sort({ createdAt: -1 }).limit(10001);
        if (reports.length > 10000) {
            return res.status(413).json({ error: "CSV export is limited to 10,000 reports; add a date filter." });
        }
        const columns = ["id", "createdAt", "status", "severity", "confidence", "count", "reportCount", "lat", "lng", "mediaType"];
        const escapeCsv = (value) => {
            const text = value === undefined || value === null ? "" : String(value);
            return `"${text.replace(/"/g, '""')}"`;
        };
        const rows = reports.map((report) => columns.map((column) => escapeCsv(report[column])).join(","));
        res.type("text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", 'attachment; filename="pothole-reports.csv"');
        res.send([columns.join(","), ...rows].join("\r\n"));
    } catch (err) {
        next(err);
    }
});

// PATCH /api/potholes/:id - Update report status (Protected by Admin Auth)
app.get("/api/potholes/:id", async (req, res) => {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(400).json({error:"Invalid report ID."});
    const report = await Pothole.findById(req.params.id);
    if (!report) return res.status(404).json({error:"Report unavailable."});
    res.json(withPriority(report));
});

app.patch("/api/potholes/:id", requireAdminAuth, async (req, res, next) => {
    try {
        const { id } = req.params;
        const { status } = req.body;

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({ error: "Invalid MongoDB ObjectId format." });
        }

        if (!status || !STATUS_ENUM.includes(status)) {
            return res.status(400).json({
                error: `Invalid status. Must be one of: ${STATUS_ENUM.join(", ")}`,
            });
        }

        const updated = await Pothole.findByIdAndUpdate(id, { status }, { returnDocument: "after", runValidators: true });
        if (!updated) {
            return res.status(404).json({ error: "Pothole record not found." });
        }

        res.json(updated);
    } catch (err) {
        next(err);
    }
});

// DELETE /api/potholes/:id - Delete report and stored media file (Protected by Admin Auth)
app.delete("/api/potholes/:id", requireAdminAuth, async (req, res, next) => {
    try {
        const { id } = req.params;

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({ error: "Invalid MongoDB ObjectId format." });
        }

        const doc = await Pothole.findById(id);
        if (!doc) {
            return res.status(404).json({ error: "Pothole record not found." });
        }

        // Remove the AI-generated video first so an unavailable AI service does not orphan a database deletion.
        if (doc.videoUrl && doc.videoUrl.startsWith("/video-uploads/")) {
            const filename = path.basename(doc.videoUrl);
            if (!/^[a-f0-9]{32}\.mp4$/i.test(filename)) {
                throw requestError("Stored video identifier is invalid.");
            }
            if (AI_API_KEY) {
                try {
                    await axios.delete(`${AI_API_URL}/video-uploads/${encodeURIComponent(filename)}`, {
                        headers: { Authorization: `Bearer ${AI_API_KEY}` },
                        timeout: 5000,
                    });
                } catch (error) {
                    if (error.response?.status !== 404) throw error;
                }
            } else {
                safeDeleteFile(path.join(VIDEO_DIR, filename));
            }
        }

        if (doc.imageUrl && doc.imageUrl.startsWith("/uploads/")) {
            const filename = path.basename(doc.imageUrl);
            safeDeleteFile(path.join(UPLOADS_DIR, filename));
        }

        await Pothole.findByIdAndDelete(id);
        res.json({ deleted: true, id });
    } catch (err) {
        next(err);
    }
});

// ----------------------------------------------------
// 7. Centralized Error Handling Middleware
// ----------------------------------------------------
app.use((err, req, res, next) => {
    if (axios.isAxiosError(err)) {
        const code = err.response?.status;
        const detail = err.response?.data?.detail;
        if ([400,413,415,422,429].includes(code)) return res.status(code).json({
            error: typeof detail === "string" ? detail : "Check the file and coordinates."
        });
        return res.status(503).json({error:"Analysis unavailable. Check the AI service or try a shorter clip."});
    }
    const status = err.status
        || (err.name === "MulterError" && err.code === "LIMIT_FILE_SIZE" ? 413 : null)
        || (err.name === "MulterError" || err instanceof SyntaxError ? 400 : 500);
    const message = status >= 500 && IS_PRODUCTION
        ? "Internal Server Error"
        : err.message || "Request failed.";

    if (status >= 500) {
        console.error("API Error:", err.name, err.code);
    }

    res.status(status).json({
        error: message,
        code: err.code || (err.name === "MulterError" ? "UPLOAD_ERROR" : "SERVER_ERROR"),
    });
});

// ----------------------------------------------------
// 8. Start Server
// ----------------------------------------------------
let server = null;
if (require.main === module) {
    try {
        validateStartupEnvironment();
    } catch (error) {
        console.error(`CRITICAL ERROR: ${error.message}`);
        process.exit(1);
    }

    mongoose
        .connect(MONGO_URI)
        .then(async () => {
            await Pothole.init();
            console.log("MongoDB connected successfully.");
            server = app.listen(Number(PORT), process.env.HOST || (IS_PRODUCTION ? "0.0.0.0" : "127.0.0.1"), () => {
                console.log(`Pothole backend service listening on port ${PORT}`);
            });
            const shutdown = (signal) => {
                console.log(`${signal} received; closing the HTTP server.`);
                const forceExit = setTimeout(() => {
                    console.error("Graceful shutdown timed out.");
                    process.exit(1);
                }, 15000);
                forceExit.unref();
                server.close((error) => {
                    mongoose.disconnect()
                        .then(() => process.exit(error ? 1 : 0))
                        .catch((disconnectError) => {
                            console.error("MongoDB disconnect failed:", disconnectError.message);
                            process.exit(1);
                        });
                });
            };
            process.once("SIGTERM", shutdown);
            process.once("SIGINT", shutdown);
        })
        .catch((err) => {
            console.error("MongoDB connection error:", err.message);
            process.exit(1);
        });
}

module.exports = {
    app,
    server,
    Pothole,
    buildReportFilter,
    calculatePriority,
    imageFileFilter,
    mergeImageReport,
    parseCoordinatePair,
    safeEqual,
    videoFileFilter,
    videoCountFields,
    validateStartupEnvironment,
};
