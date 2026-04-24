const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, "data.json");
const INDEX_FILE = path.join(__dirname, "index.html");
const MAX_IMAGE_CHARS = 4_000_000;

app.disable("x-powered-by");
app.use(express.json({ limit: "25mb" }));

function baseDb() {
  return {
    users: [],
    sessions: [],
    avatars: [],
    clothing: [],
    tryOns: []
  };
}

function readDb() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      const db = baseDb();
      writeDb(db);
      return db;
    }
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return { ...baseDb(), ...parsed };
  } catch (error) {
    console.error("Database read failed:", error);
    return baseDb();
  }
}

function writeDb(db) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

function id(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function now() {
  return new Date().toISOString();
}

function cleanString(value, fallback = "") {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, 500);
}

function normalizeEmail(email) {
  return cleanString(email).toLowerCase();
}

function numberOrNull(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n;
}

function clamp(value, min, max) {
  const n = numberOrNull(value);
  if (n === null) return null;
  return Math.min(max, Math.max(min, n));
}

function round(value, decimals = 0) {
  const p = Math.pow(10, decimals);
  return Math.round(value * p) / p;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(":")) return false;
  const [salt, hash] = stored.split(":");
  const testHash = crypto.scryptSync(password, salt, 64).toString("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(testHash, "hex"));
  } catch {
    return false;
  }
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    createdAt: user.createdAt
  };
}

function getToken(req) {
  const header = req.headers.authorization || "";
  if (header.startsWith("Bearer ")) return header.slice(7);
  return req.headers["x-session-token"] || null;
}

function requireAuth(req, res, next) {
  const token = getToken(req);
  if (!token) return res.status(401).json({ error: "Missing session token" });
  const db = readDb();
  const session = db.sessions.find((s) => s.token === token);
  if (!session) return res.status(401).json({ error: "Invalid session token" });
  const user = db.users.find((u) => u.id === session.userId);
  if (!user) return res.status(401).json({ error: "User not found" });
  req.db = db;
  req.user = user;
  req.session = session;
  next();
}

function sanitizeImage(value) {
  if (typeof value !== "string") return null;
  if (!value.startsWith("data:image/")) return null;
  if (value.length > MAX_IMAGE_CHARS) return null;
  return value;
}

function estimateBody(input) {
  const heightCm = clamp(input.heightCm, 120, 230) || 175;
  const weightKg = clamp(input.weightKg, 35, 220) || 75;
  const raw = input.measurements || {};

  const estimated = {
    chestCm: clamp(raw.chestCm, 60, 180) || round(heightCm * 0.47 + weightKg * 0.22),
    waistCm: clamp(raw.waistCm, 50, 180) || round(heightCm * 0.38 + weightKg * 0.18),
    hipsCm: clamp(raw.hipsCm, 60, 190) || round(heightCm * 0.45 + weightKg * 0.2),
    shoulderCm: clamp(raw.shoulderCm, 30, 75) || round(heightCm * 0.23 + weightKg * 0.02),
    inseamCm: clamp(raw.inseamCm, 50, 120) || round(heightCm * 0.455),
    armCm: clamp(raw.armCm, 45, 100) || round(heightCm * 0.345)
  };

  const confidence = {
    chestCm: raw.chestCm ? 0.94 : 0.62,
    waistCm: raw.waistCm ? 0.94 : 0.62,
    hipsCm: raw.hipsCm ? 0.94 : 0.62,
    shoulderCm: raw.shoulderCm ? 0.9 : 0.58,
    inseamCm: raw.inseamCm ? 0.9 : 0.58,
    armCm: raw.armCm ? 0.88 : 0.56,
    overall: raw.chestCm && raw.waistCm && raw.hipsCm ? 0.88 : 0.66
  };

  const proportions = {
    torsoRatio: round(estimated.chestCm / heightCm, 3),
    waistRatio: round(estimated.waistCm / heightCm, 3),
    hipRatio: round(estimated.hipsCm / heightCm, 3),
    shoulderRatio: round(estimated.shoulderCm / heightCm, 3)
  };

  return {
    heightCm,
    weightKg,
    measurements: estimated,
    confidence,
    proportions
  };
}

function classifyClothing(input) {
  const text = [input.title, input.url, input.barcode, input.category, input.material, input.notes]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  let category = cleanString(input.category, "").toLowerCase();
  if (!category || category === "auto") {
    if (/hoodie|sweatshirt|pullover/.test(text)) category = "hoodie";
    else if (/jacket|coat|parka|bomber|blazer/.test(text)) category = "jacket";
    else if (/jean|denim/.test(text)) category = "jeans";
    else if (/trouser|pants|chino|cargo/.test(text)) category = "trousers";
    else if (/dress|gown/.test(text)) category = "dress";
    else if (/skirt/.test(text)) category = "skirt";
    else if (/shorts/.test(text)) category = "shorts";
    else if (/shoe|sneaker|boot|trainer/.test(text)) category = "shoes";
    else if (/shirt|button/.test(text)) category = "shirt";
    else if (/tee|t-shirt|tshirt/.test(text)) category = "tshirt";
    else category = "tshirt";
  }

  let material = cleanString(input.material, "").toLowerCase();
  if (!material) {
    if (/denim|jean/.test(text)) material = "denim";
    else if (/leather|suede/.test(text)) material = "leather";
    else if (/wool|cashmere/.test(text)) material = "wool";
    else if (/polyester|nylon|technical/.test(text)) material = "synthetic";
    else if (/linen/.test(text)) material = "linen";
    else if (/cotton|jersey|fleece|sweat/.test(text)) material = "cotton";
    else material = "unknown";
  }

  let stretch = "medium";
  if (/elastane|spandex|stretch|jersey|knit/.test(text)) stretch = "high";
  if (/leather|rigid|raw denim|100% cotton denim|linen/.test(text)) stretch = "low";

  let intendedFit = "regular";
  if (/oversized|boxy|loose|relaxed/.test(text)) intendedFit = "oversized";
  if (/slim|skinny|fitted|tailored/.test(text)) intendedFit = "fitted";

  return {
    category,
    material,
    stretch,
    intendedFit,
    confidence: category === "tshirt" && !/shirt|tee|t-shirt|tshirt/.test(text) ? 0.52 : 0.78
  };
}

function sizeChartFor(category) {
  const base = {
    XS: { chestCm: 86, waistCm: 70, hipsCm: 88, shoulderCm: 39, inseamCm: 76 },
    S: { chestCm: 92, waistCm: 76, hipsCm: 94, shoulderCm: 41, inseamCm: 78 },
    M: { chestCm: 100, waistCm: 84, hipsCm: 102, shoulderCm: 44, inseamCm: 80 },
    L: { chestCm: 108, waistCm: 92, hipsCm: 110, shoulderCm: 47, inseamCm: 82 },
    XL: { chestCm: 116, waistCm: 100, hipsCm: 118, shoulderCm: 50, inseamCm: 84 },
    XXL: { chestCm: 126, waistCm: 110, hipsCm: 128, shoulderCm: 53, inseamCm: 86 }
  };

  const multiplier = {
    hoodie: { chestCm: 1.08, waistCm: 1.05, hipsCm: 1.03, shoulderCm: 1.06 },
    jacket: { chestCm: 1.12, waistCm: 1.08, hipsCm: 1.05, shoulderCm: 1.08 },
    shirt: { chestCm: 1.03, waistCm: 1.02, hipsCm: 1.01, shoulderCm: 1.02 },
    tshirt: { chestCm: 1.02, waistCm: 1.02, hipsCm: 1.0, shoulderCm: 1.0 },
    dress: { chestCm: 1.02, waistCm: 1.03, hipsCm: 1.04, shoulderCm: 1.0 },
    jeans: { chestCm: 1, waistCm: 1.0, hipsCm: 1.02, shoulderCm: 1, inseamCm: 1.0 },
    trousers: { chestCm: 1, waistCm: 1.02, hipsCm: 1.03, shoulderCm: 1, inseamCm: 1.0 },
    shorts: { chestCm: 1, waistCm: 1.02, hipsCm: 1.03, shoulderCm: 1, inseamCm: 0.45 },
    skirt: { chestCm: 1, waistCm: 1.02, hipsCm: 1.04, shoulderCm: 1, inseamCm: 0.45 },
    shoes: { chestCm: 1, waistCm: 1, hipsCm: 1, shoulderCm: 1, inseamCm: 1 }
  }[category] || { chestCm: 1, waistCm: 1, hipsCm: 1, shoulderCm: 1, inseamCm: 1 };

  const chart = {};
  for (const [size, values] of Object.entries(base)) {
    chart[size] = {};
    for (const [key, value] of Object.entries(values)) {
      chart[size][key] = round(value * (multiplier[key] || 1));
    }
  }
  return chart;
}

function targetEaseFor(category, intent, userPreference) {
  const preference = userPreference || intent || "regular";
  const group = ["jeans", "trousers", "shorts", "skirt"].includes(category) ? "bottom" : "top";
  const base = group === "bottom"
    ? { fitted: 1, regular: 3, relaxed: 6, oversized: 10 }
    : { fitted: 2, regular: 7, relaxed: 12, oversized: 18 };
  return base[preference] ?? base.regular;
}

function zoneLabel(diff, targetEase, stretch) {
  const stretchAllowance = stretch === "high" ? -4 : stretch === "medium" ? -2 : 0;
  const minEase = stretchAllowance;
  if (diff < minEase) return { label: "tight", severity: Math.min(1, Math.abs(diff - minEase) / 12) };
  if (diff < targetEase - 4) return { label: "close", severity: Math.min(0.65, Math.abs(diff - targetEase) / 18) };
  if (diff <= targetEase + 8) return { label: "good", severity: 0.1 };
  if (diff <= targetEase + 18) return { label: "relaxed", severity: 0.25 };
  return { label: "very loose", severity: Math.min(0.8, (diff - targetEase) / 28) };
}

function categoryZones(category) {
  if (["jeans", "trousers", "shorts", "skirt"].includes(category)) {
    return ["waistCm", "hipsCm", "inseamCm"];
  }
  if (category === "dress") {
    return ["chestCm", "waistCm", "hipsCm", "shoulderCm"];
  }
  if (category === "shoes") {
    return [];
  }
  return ["chestCm", "waistCm", "shoulderCm", "armCm"];
}

function scoreFit(avatar, clothing, size) {
  const chart = clothing.sizeChart || sizeChartFor(clothing.analysis.category);
  const garment = chart[size] || chart.M;
  const body = avatar.bodyEstimate.measurements;
  const category = clothing.analysis.category;
  const targetEase = targetEaseFor(category, clothing.analysis.intendedFit, avatar.fitPreference);
  const stretch = clothing.analysis.stretch;
  const zonesToCheck = categoryZones(category);
  const zones = [];
  let score = 0;
  let maxSeverity = 0;

  for (const key of zonesToCheck) {
    let garmentValue = garment[key];
    let bodyValue = body[key];
    if (key === "armCm") {
      garmentValue = (garment.chestCm || 100) * 0.62;
      bodyValue = body.armCm;
    }
    if (!garmentValue || !bodyValue) continue;
    const diff = round(garmentValue - bodyValue, 1);
    const zone = zoneLabel(diff, key === "inseamCm" ? 1 : targetEase, stretch);
    const target = key === "inseamCm" ? 1 : targetEase;
    const distance = Math.abs(diff - target);
    score += distance + zone.severity * 18;
    maxSeverity = Math.max(maxSeverity, zone.severity);
    zones.push({ key, diffCm: diff, status: zone.label, severity: round(zone.severity, 2) });
  }

  if (category === "shoes") {
    zones.push({ key: "foot", diffCm: null, status: "visual only", severity: 0.3 });
    score = 20;
    maxSeverity = 0.3;
  }

  return { size, score: round(score, 2), zones, maxSeverity: round(maxSeverity, 2) };
}

function recommendFit(avatar, clothing, chosenSize) {
  const sizes = Object.keys(clothing.sizeChart || sizeChartFor(clothing.analysis.category));
  const comparisons = sizes.map((size) => scoreFit(avatar, clothing, size)).sort((a, b) => a.score - b.score);
  const best = comparisons[0];
  const selected = scoreFit(avatar, clothing, chosenSize || best.size);
  const severeZones = selected.zones.filter((z) => z.status === "tight" || z.status === "very loose");
  const confidenceBase = avatar.bodyEstimate.confidence.overall * clothing.analysis.confidence;
  const confidence = Math.max(0.42, Math.min(0.96, confidenceBase - selected.maxSeverity * 0.15));
  const returnRisk = Math.min(0.95, Math.max(0.08, selected.maxSeverity * 0.7 + (1 - confidence) * 0.35));

  let summary = `${best.size} looks like the safest size for your current measurements.`;
  if (selected.size !== best.size) {
    summary = `${selected.size} can work, but ${best.size} is the safer recommendation.`;
  }
  if (severeZones.length > 0) {
    summary += ` Watch the ${severeZones.map((z) => labelForZone(z.key)).join(" and ")}.`;
  }

  return {
    chosenSize: selected.size,
    recommendedSize: best.size,
    confidence: round(confidence, 2),
    returnRisk: round(returnRisk, 2),
    summary,
    selected,
    comparison: comparisons.map((item) => ({
      size: item.size,
      score: item.score,
      fit: item.zones.some((z) => z.status === "tight") ? "tight" : item.zones.some((z) => z.status === "very loose") ? "loose" : "good"
    }))
  };
}

function labelForZone(key) {
  return {
    chestCm: "chest",
    waistCm: "waist",
    hipsCm: "hips",
    shoulderCm: "shoulders",
    inseamCm: "length",
    armCm: "sleeves",
    foot: "shoe fit"
  }[key] || key;
}

function overlayFor(clothing, fit) {
  const category = clothing.analysis.category;
  const tight = fit.selected.zones.some((z) => z.status === "tight");
  const veryLoose = fit.selected.zones.some((z) => z.status === "very loose");
  return {
    category,
    visualFit: tight ? "tight" : veryLoose ? "loose" : clothing.analysis.intendedFit,
    tension: fit.selected.zones,
    recommendedSize: fit.recommendedSize,
    chosenSize: fit.chosenSize
  };
}

function titleFromUrl(url) {
  try {
    const u = new URL(url);
    const slug = u.pathname.split("/").filter(Boolean).pop() || u.hostname;
    return slug.replace(/[-_]+/g, " ").replace(/\.[a-z0-9]+$/i, "").slice(0, 80);
  } catch {
    return "Imported clothing item";
  }
}

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "tryfit-flat-railway", time: now() });
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "tryfit-flat-railway", time: now() });
});

app.post("/api/signup", (req, res) => {
  const email = normalizeEmail(req.body.email);
  const password = cleanString(req.body.password);
  if (!email || !email.includes("@")) return res.status(400).json({ error: "Use a valid email address" });
  if (!password || password.length < 6) return res.status(400).json({ error: "Password must be at least 6 characters" });

  const db = readDb();
  if (db.users.some((u) => u.email === email)) return res.status(409).json({ error: "Email already exists" });

  const user = {
    id: id("usr"),
    email,
    passwordHash: hashPassword(password),
    createdAt: now()
  };
  const token = crypto.randomBytes(32).toString("hex");
  db.users.push(user);
  db.sessions.push({ token, userId: user.id, createdAt: now() });
  writeDb(db);
  res.json({ token, user: publicUser(user) });
});

app.post("/api/login", (req, res) => {
  const email = normalizeEmail(req.body.email);
  const password = cleanString(req.body.password);
  const db = readDb();
  const user = db.users.find((u) => u.email === email);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: "Invalid email or password" });
  }
  const token = crypto.randomBytes(32).toString("hex");
  db.sessions.push({ token, userId: user.id, createdAt: now() });
  writeDb(db);
  res.json({ token, user: publicUser(user) });
});

app.get("/api/me", requireAuth, (req, res) => {
  const avatar = req.db.avatars.find((a) => a.userId === req.user.id) || null;
  const clothing = req.db.clothing.filter((c) => c.userId === req.user.id);
  const tryOns = req.db.tryOns.filter((t) => t.userId === req.user.id).slice(-20).reverse();
  res.json({ user: publicUser(req.user), avatar, clothing, tryOns });
});

app.post("/api/logout", requireAuth, (req, res) => {
  const db = readDb();
  db.sessions = db.sessions.filter((s) => s.token !== req.session.token);
  writeDb(db);
  res.json({ ok: true });
});

app.get("/api/avatar", requireAuth, (req, res) => {
  const avatar = req.db.avatars.find((a) => a.userId === req.user.id) || null;
  res.json({ avatar });
});

app.post("/api/avatar", requireAuth, (req, res) => {
  const fitPreference = cleanString(req.body.fitPreference, "regular") || "regular";
  const bodyEstimate = estimateBody({
    heightCm: req.body.heightCm,
    weightKg: req.body.weightKg,
    measurements: req.body.measurements || {}
  });

  const avatar = {
    id: id("ava"),
    userId: req.user.id,
    displayName: cleanString(req.body.displayName, "My Avatar"),
    fitPreference,
    bodyEstimate,
    images: {
      selfie: sanitizeImage(req.body.images?.selfie),
      front: sanitizeImage(req.body.images?.front),
      side: sanitizeImage(req.body.images?.side)
    },
    createdAt: now(),
    updatedAt: now()
  };

  const db = readDb();
  db.avatars = db.avatars.filter((a) => a.userId !== req.user.id);
  db.avatars.push(avatar);
  writeDb(db);
  res.json({ avatar });
});

app.get("/api/clothing", requireAuth, (req, res) => {
  const items = req.db.clothing.filter((c) => c.userId === req.user.id).reverse();
  res.json({ items });
});

app.post("/api/clothing", requireAuth, (req, res) => {
  const url = cleanString(req.body.url);
  const title = cleanString(req.body.title) || (url ? titleFromUrl(url) : "Clothing item");
  const analysis = classifyClothing({
    title,
    url,
    barcode: req.body.barcode,
    category: req.body.category,
    material: req.body.material,
    notes: req.body.notes
  });
  const item = {
    id: id("clo"),
    userId: req.user.id,
    title,
    brand: cleanString(req.body.brand),
    url,
    barcode: cleanString(req.body.barcode),
    notes: cleanString(req.body.notes),
    image: sanitizeImage(req.body.image),
    analysis,
    sizeChart: sizeChartFor(analysis.category),
    createdAt: now()
  };

  const db = readDb();
  db.clothing.push(item);
  writeDb(db);
  res.json({ item });
});

app.post("/api/tryon", requireAuth, (req, res) => {
  const db = readDb();
  const avatar = db.avatars.find((a) => a.userId === req.user.id);
  if (!avatar) return res.status(400).json({ error: "Create an avatar first" });
  const clothing = db.clothing.find((c) => c.id === req.body.clothingId && c.userId === req.user.id);
  if (!clothing) return res.status(404).json({ error: "Clothing item not found" });
  const requestedSize = cleanString(req.body.size, "").toUpperCase();
  const fit = recommendFit(avatar, clothing, requestedSize || null);
  const overlay = overlayFor(clothing, fit);
  const session = {
    id: id("try"),
    userId: req.user.id,
    avatarId: avatar.id,
    clothingId: clothing.id,
    clothingTitle: clothing.title,
    result: fit,
    overlay,
    createdAt: now()
  };
  db.tryOns.push(session);
  writeDb(db);
  res.json({ session, avatar, clothing, fit, overlay });
});

app.get("/api/tryons", requireAuth, (req, res) => {
  const sessions = req.db.tryOns.filter((t) => t.userId === req.user.id).slice(-50).reverse();
  res.json({ sessions });
});

app.get("/", (_req, res) => {
  res.type("html").send(fs.readFileSync(INDEX_FILE, "utf8"));
});

app.get("*", (_req, res) => {
  res.type("html").send(fs.readFileSync(INDEX_FILE, "utf8"));
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "Server error", detail: err.message });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`TryFit running on port ${PORT}`);
});
