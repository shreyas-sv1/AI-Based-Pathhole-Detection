const assert = require("node:assert/strict");
const http = require("node:http");
const { after, before, test } = require("node:test");

process.env.ADMIN_API_KEY = "test-admin-key";
process.env.JWT_SECRET = "test-jwt-secret-for-unit-tests";

const {
    app,
    buildReportFilter,
    calculatePriority,
    imageFileFilter,
    mergeImageReport,
    parseCoordinatePair,
    safeEqual,
    videoFileFilter,
    validateStartupEnvironment,
    videoCountFields,
} = require("../server");

let server;
let baseUrl;

before(async () => {
    server = app.listen(0);
    await new Promise((resolve, reject) => {
        server.once("listening", resolve);
        server.once("error", reject);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
    });
});

function request(path, { method = "GET", body, token } = {}) {
    return new Promise((resolve, reject) => {
        const payload = body === undefined ? null : JSON.stringify(body);
        const req = http.request(`${baseUrl}${path}`, {
            method,
            headers: {
                ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}),
                ...(token ? { authorization: `Bearer ${token}` } : {}),
            },
        }, (res) => {
            let responseBody = "";
            res.setEncoding("utf8");
            res.on("data", chunk => { responseBody += chunk; });
            res.on("end", () => {
                resolve({
                    status: res.statusCode,
                    body: responseBody ? JSON.parse(responseBody) : null,
                });
            });
        });
        req.on("error", reject);
        if (payload) req.write(payload);
        req.end();
    });
}

function filterFile(filter, file) {
    let result;
    filter(null, file, (error, accepted) => {
        result = { error, accepted };
    });
    return result;
}

test("coordinate parsing preserves zero and rejects incomplete or out-of-range pairs", () => {
    assert.deepEqual(parseCoordinatePair("0", "0"), { lat: 0, lng: 0 });
    assert.equal(parseCoordinatePair(undefined, undefined), null);
    assert.throws(() => parseCoordinatePair("0", undefined), { status: 400 });
    assert.throws(() => parseCoordinatePair("91", "0"), { status: 400 });
});

test("image upload requires an allowed extension and MIME type", () => {
    assert.deepEqual(filterFile(imageFileFilter, {
        originalname: "road.png",
        mimetype: "image/png",
    }), { error: null, accepted: true });

    const wrongExtension = filterFile(imageFileFilter, {
        originalname: "road.exe",
        mimetype: "image/png",
    });
    assert.match(wrongExtension.error.message, /extension and MIME type/);

    const wrongMime = filterFile(imageFileFilter, {
        originalname: "road.png",
        mimetype: "text/plain",
    });
    assert.match(wrongMime.error.message, /extension and MIME type/);
});

test("video upload requires an allowed extension and MIME type", () => {
    assert.deepEqual(filterFile(videoFileFilter, {
        originalname: "road.mp4",
        mimetype: "video/mp4",
    }), { error: null, accepted: true });

    const wrongExtension = filterFile(videoFileFilter, {
        originalname: "road.exe",
        mimetype: "video/mp4",
    });
    assert.match(wrongExtension.error.message, /extension and MIME type/);

    const wrongMime = filterFile(videoFileFilter, {
        originalname: "road.mp4",
        mimetype: "text/plain",
    });
    assert.match(wrongMime.error.message, /extension and MIME type/);
});

test("production configuration requires distinct strong secrets and HTTPS origins", () => {
    const valid = {
        NODE_ENV: "production",
        MONGO_URI: "mongodb+srv://example",
        AI_API_URL: "https://ai.example.com",
        AI_API_KEY: "a".repeat(40),
        ADMIN_API_KEY: "b".repeat(40),
        JWT_SECRET: "c".repeat(40),
        ALLOWED_ORIGINS: "https://dashboard.example.com",
    };
    assert.doesNotThrow(() => validateStartupEnvironment(valid));
    assert.throws(() => validateStartupEnvironment({ ...valid, ALLOWED_ORIGINS: "*" }), /exact origins/);
    assert.throws(() => validateStartupEnvironment({ ...valid, JWT_SECRET: "short" }), /at least 32 characters/);
    assert.throws(() => validateStartupEnvironment({ ...valid, AI_API_KEY: valid.ADMIN_API_KEY }), /different values/);
});

test("secret comparison accepts exact matches and rejects other input", () => {
    assert.equal(safeEqual("admin-key", "admin-key"), true);
    assert.equal(safeEqual("wrong-key", "admin-key"), false);
    assert.equal(safeEqual(undefined, "admin-key"), false);
});

test("priority score exposes its factors and excludes repaired reports", () => {
    const active = calculatePriority({
        status: "Reported",
        severity: "high",
        confidence: 0.8,
        reportCount: 1,
        createdAt: new Date("2026-12-06T00:00:00.000Z"),
    }, new Date("2026-12-06T00:00:00.000Z").getTime());
    assert.equal(active.score, 61);
    assert.deepEqual(Object.keys(active.components), ["severity", "confidence", "repeatReports", "age"]);
    assert.equal(calculatePriority({ status: "Repaired" }).active, false);
    assert.equal(calculatePriority({ status: "Repaired" }).score, null);
});

test("video count remains null when unique tracking is unavailable", () => {
    assert.deepEqual(videoCountFields({
        unique_potholes_count: 3,
        total_detections: 12,
    }), {
        count: 3,
        countReliable: true,
    });
    assert.deepEqual(videoCountFields({
        unique_potholes_count: null,
        total_detections: 12,
    }), {
        count: null,
        countReliable: false,
    });
    assert.deepEqual(videoCountFields({
        total_detections: 12,
    }), {
        count: null,
        countReliable: false,
    });
});

test("15 meter report merge keeps worst severity, highest confidence, and 50 detections", () => {
    const match = {
        reportCount: 2,
        severity: "medium",
        confidence: 0.6,
        count: 3,
        detections: Array.from({ length: 55 }, (_, index) => ({ id: index })),
    };
    const incoming = {
        severity: "High",
        confidence: 0.9,
        count: 2,
        detections: [{ id: "new-1" }, { id: "new-2" }],
    };

    const merged = mergeImageReport(match, incoming);

    assert.equal(merged.reportCount, 3);
    assert.equal(merged.severity, "High");
    assert.equal(merged.confidence, 0.9);
    assert.equal(merged.detections.length, 50);
    assert.deepEqual(merged.detections[0], { id: 7 });
    assert.deepEqual(merged.detections.slice(-2), [{ id: "new-1" }, { id: "new-2" }]);
});

test("date filters include the full end date and reject invalid ranges", () => {
    const filter = buildReportFilter({ startDate: "2026-12-01", endDate: "2026-12-06" });
    assert.equal(filter.createdAt.$lte.toISOString(), "2026-12-06T23:59:59.999Z");
    assert.throws(() => buildReportFilter({ startDate: "2026-12-07", endDate: "2026-12-06" }), { status: 400 });
});

test("geospatial, hotspot, and export routes validate query parameters before database access", async () => {
    const invalidNearby = await request("/api/potholes/nearby?lat=0");
    const invalidHotspot = await request("/api/potholes/hotspots?precision=1");
    const invalidExport = await request("/api/potholes/export.csv?startDate=not-a-date");

    assert.equal(invalidNearby.status, 400);
    assert.equal(invalidHotspot.status, 400);
    assert.equal(invalidExport.status, 400);
});

test("admin login issues a token only for the configured key", async () => {
    const invalid = await request("/api/auth/login", {
        method: "POST",
        body: { apiKey: "wrong-key" },
    });
    assert.equal(invalid.status, 401);

    const valid = await request("/api/auth/login", {
        method: "POST",
        body: { apiKey: "test-admin-key" },
    });
    assert.equal(valid.status, 200);
    assert.equal(typeof valid.body.token, "string");
});

test("protected report mutations reject missing tokens and validate authorized requests", async () => {
    const denied = await request("/api/potholes/not-an-id", {
        method: "PATCH",
        body: { status: "Repaired" },
    });
    assert.equal(denied.status, 401);

    const login = await request("/api/auth/login", {
        method: "POST",
        body: { apiKey: "test-admin-key" },
    });
    const authorized = await request("/api/potholes/not-an-id", {
        method: "PATCH",
        body: { status: "Repaired" },
        token: login.body.token,
    });
    assert.equal(authorized.status, 400);
});
