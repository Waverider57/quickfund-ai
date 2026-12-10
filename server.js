import express from "express";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { db, json, tx } from "./src/db.js";
import { hashPassword, verifyPassword, createSession, destroySession, sessionCookie, loadUser, requireUser, requireAdmin, createResetToken, resetPassword } from "./src/auth.js";
import { sendEmail } from "./src/email.js";
import * as passkeys from "./src/passkeys.js";
import * as marketingFee from "./src/marketingFee.js";
import { displayedGoalCents } from "./src/goal.js";
import * as payments from "./src/payments.js";
import { BANKS, addBankAccount, confirmMicroDeposits, publicBankAccount } from "./src/banks.js";
import { aiStatus, probeAI, reviewProject, chat } from "./src/ai.js";
import { pool, startMarketing } from "./src/marketing/agents.js";
import { CHANNELS, channelMode } from "./src/marketing/channels.js";
import { AUDIENCES } from "./src/marketing/platform.js";
import { COUNTRY_OPTIONS, REGION_OPTIONS, normalizeLocation } from "./src/geo.js";
import { buildReport } from "./src/reports.js";
import { processPayouts, payoutSummary, projectHasPayouts, refreshCreatorAccount } from "./src/payouts.js";

const PORT = Number(process.env.PORT || 3000);
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || "uploads");
const DEMO_MODE = payments.provider === "demo";
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const app = express();
// Behind a reverse proxy (Caddy, Nginx, Render, Railway...), set TRUST_PROXY=1 so
// req.ip is the visitor's address, not the proxy's. Otherwise all visitors share
// one rate-limit bucket.
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
app.use(express.json({ limit: "1mb" }));
app.use(loadUser);
app.use("/uploads", express.static(UPLOAD_DIR, { fallthrough: false }));
app.use(express.static(path.resolve("public")));
// Map library for creator reports, served locally (no third-party script host).
app.use("/vendor/simplewebauthn", express.static(path.resolve("node_modules/@simplewebauthn/browser/esm"), { fallthrough: false }));
app.use("/vendor/leaflet", express.static(path.resolve("node_modules/leaflet/dist"), { fallthrough: false }));

// ------------------------------------------------------------------ helpers

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, server local time
const dollarsToCents = (v) => Math.round(Number(v) * 100);

function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (req, _res, next) => {
    const key = req.user?.id ? `u${req.user.id}` : req.ip;
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) return next(new HttpError(429, "Too many requests. Please wait a moment."));
    list.push(now);
    hits.set(key, list);
    next();
  };
}

function rowToProject(p) {
  return { ...p, budget_items: json.parse(p.budget_items, []), photos: json.parse(p.photos, []), review: json.parse(p.review, null) };
}

function getProject(id) {
  const p = db.prepare("SELECT * FROM projects WHERE id = ? AND status != 'deleted'").get(Number(id));
  if (!p) throw new HttpError(404, "Project not found.");
  return rowToProject(p);
}

function ownProject(req) {
  const p = getProject(req.params.id);
  if (p.creator_id !== req.user.id) throw new HttpError(403, "This is not your project.");
  return p;
}

function funding(projectId) {
  return db.prepare(`
    SELECT COALESCE(SUM(amount_cents), 0) AS raised, COUNT(*) AS backers,
           COALESCE(SUM(CASE WHEN is_creator = 1 THEN amount_cents END), 0) AS creator
    FROM pledges WHERE project_id = ? AND status = 'succeeded'`).get(projectId);
}

function daysLeft(p) {
  if (!p.end_at) return p.duration_days;
  return Math.max(0, Math.ceil((Date.parse(p.end_at) - Date.now()) / 864e5));
}

function mediaUrl(rel) { return rel ? `/uploads/${rel.replaceAll("\\", "/")}` : null; }

function publicView(p, { owner = false } = {}) {
  const f = funding(p.id);
  const creator = db.prepare("SELECT name FROM users WHERE id = ?").get(p.creator_id);
  const view = {
    id: p.id, title: p.title, category: p.category, description: p.description, story: p.story,
    budgetItems: p.budget_items,
    status: p.status, creatorName: creator?.name, isOwner: owner,
    video: mediaUrl(p.video_path), photos: p.photos.map(mediaUrl),
    launchDate: p.launch_date, startAt: p.start_at, endAt: p.end_at, durationDays: p.duration_days,
    daysLeft: daysLeft(p),
    raisedCents: f.raised, backers: f.backers, creatorContributionCents: f.creator,
    displayedGoalCents: displayedGoalCents(p, f.raised),
  };
  if (owner) {
    Object.assign(view, {
      goalCents: p.goal_cents, review: p.review, reviewedAt: p.reviewed_at, bankAccountId: p.bank_account_id,
      payout: payoutSummary(p),
    });
  }
  return view;
}

// ------------------------------------------------------------------ config & auth

app.get("/api/config", (req, res) => {
  res.json({
    paymentProvider: payments.provider,
    stripePublishableKey: payments.publishableKey,
    stripeTestMode: payments.testMode,
    currency: payments.CURRENCY,
    platformFeePercent: payments.PLATFORM_FEE_PERCENT,
    ai: aiStatus(),
    banks: BANKS.map(({ id, name }) => ({ id, name })),
    channels: Object.fromEntries(Object.entries(CHANNELS).map(([k, v]) => [k, v.name])),
    marketingMode: channelMode(),
    marketingPackages: { enabled: marketingFee.enabled(), minCents: marketingFee.feeCents(), days: marketingFee.packageDays(), adSpendPercent: marketingFee.adSpendPercent() },
    user: req.user || null,
  });
});

app.post("/api/auth/signup", wrap(async (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name?.trim() || !/^\S+@\S+\.\S+$/.test(email || "") || (password || "").length < 8) {
    throw new HttpError(400, "Enter your name, a valid email and a password of at least 8 characters.");
  }
  const exists = db.prepare("SELECT 1 FROM users WHERE email = ?").get(email.toLowerCase());
  if (exists) throw new HttpError(409, "An account with that email already exists.");
  const r = db.prepare("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)").run(name.trim(), email.toLowerCase(), hashPassword(password));
  res.setHeader("Set-Cookie", sessionCookie(createSession(Number(r.lastInsertRowid))));
  res.json({ ok: true });
}));

app.post("/api/auth/login", rateLimit({ windowMs: 60000, max: 10 }), wrap(async (req, res) => {
  const { email, password } = req.body || {};
  const u = db.prepare("SELECT * FROM users WHERE email = ?").get(String(email || "").toLowerCase());
  if (!u || !verifyPassword(String(password || ""), u.password_hash)) throw new HttpError(401, "Email or password is incorrect.");
  res.setHeader("Set-Cookie", sessionCookie(createSession(u.id)));
  res.json({ ok: true });
}));

// Always answers the same way, so this can't be used to find out who has an account.
app.post("/api/auth/forgot", rateLimit({ windowMs: 15 * 60e3, max: 5 }), wrap(async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const u = email && db.prepare("SELECT id, name, email FROM users WHERE email = ?").get(email);
  if (u) {
    const link = `${siteBase(req)}/#/reset/${createResetToken(u.id)}`;
    sendEmail({
      to: u.email,
      subject: "Reset your FundFast AI password",
      text: `Hi ${u.name},\n\nSomeone asked to reset the password for your FundFast AI account. To choose a new password, open this link within 60 minutes:\n\n${link}\n\nIf you didn't ask for this, ignore this email. Your password won't change.\n\nFundFast AI`,
    }).catch((err) => console.error("Password reset email failed:", err.message));
  }
  res.json({ ok: true });
}));

app.post("/api/auth/reset", rateLimit({ windowMs: 15 * 60e3, max: 10 }), wrap(async (req, res) => {
  const { token, password } = req.body || {};
  if (String(password || "").length < 8) throw new HttpError(400, "Your new password must be at least 8 characters.");
  const userId = resetPassword(token, String(password));
  if (!userId) throw new HttpError(400, "This reset link is invalid or has expired. Please request a new one.");
  res.setHeader("Set-Cookie", sessionCookie(createSession(userId)));
  res.json({ ok: true });
}));

// ---- passkeys (fingerprint / face / device PIN)

const passkeyErrors = (fn) => wrap(async (req, res, next) => {
  try { return await fn(req, res, next); }
  catch (err) { throw err instanceof passkeys.PasskeyError ? new HttpError(400, err.message) : err; }
});

app.post("/api/auth/passkey/options", rateLimit({ windowMs: 60000, max: 20 }), passkeyErrors(async (req, res) => {
  res.json(await passkeys.authenticationOptions(req));
}));

app.post("/api/auth/passkey/verify", rateLimit({ windowMs: 60000, max: 10 }), passkeyErrors(async (req, res) => {
  const userId = await passkeys.verifyPasskeyLogin(req, req.body || {});
  res.setHeader("Set-Cookie", sessionCookie(createSession(userId)));
  res.json({ ok: true });
}));

app.get("/api/passkeys", requireUser, (req, res) => res.json(passkeys.listPasskeys(req.user.id)));

app.post("/api/passkeys/options", requireUser, rateLimit({ windowMs: 60000, max: 10 }), passkeyErrors(async (req, res) => {
  res.json(await passkeys.registrationOptions(req));
}));

app.post("/api/passkeys", requireUser, rateLimit({ windowMs: 60000, max: 10 }), passkeyErrors(async (req, res) => {
  await passkeys.registerPasskey(req, req.body || {});
  res.json(passkeys.listPasskeys(req.user.id));
}));

app.delete("/api/passkeys/:id", requireUser, (req, res) => {
  if (!passkeys.removePasskey(req.user.id, req.params.id)) throw new HttpError(404, "Passkey not found.");
  res.json(passkeys.listPasskeys(req.user.id));
});

app.post("/api/auth/logout", (req, res) => {
  if (req.sessionToken) destroySession(req.sessionToken);
  res.setHeader("Set-Cookie", sessionCookie("", 0));
  res.json({ ok: true });
});

// ------------------------------------------------------------------ projects

app.get("/api/projects", (req, res) => {
  const rows = req.query.status === "ended"
    ? db.prepare("SELECT * FROM projects WHERE status = 'ended' ORDER BY end_at DESC LIMIT 100").all()
    : req.query.status === "live"
      ? db.prepare("SELECT * FROM projects WHERE status = 'live' ORDER BY start_at DESC LIMIT 100").all()
      : db.prepare("SELECT * FROM projects WHERE status IN ('live', 'ended') ORDER BY status = 'ended', start_at DESC LIMIT 100").all();
  res.json(rows.map((r) => publicView(rowToProject(r))));
});

// Test mode only: end a live campaign now, so payouts can be tried without
// waiting for the end date. Refused when real money is being charged.
app.post("/api/projects/:id/end-now", requireUser, (req, res) => {
  if (!DEMO_MODE && !payments.testMode) throw new HttpError(403, "Campaigns can only be ended early in test mode.");
  const p = ownProject(req);
  if (p.status !== "live") throw new HttpError(400, "Only a live campaign can be ended.");
  db.prepare("UPDATE projects SET end_at = ? WHERE id = ?").run(new Date().toISOString(), p.id);
  console.log(`[test] Project ${p.id} ended early by its creator`);
  launchDueProjects();
  res.json({ ok: true });
});

// Platform track record: how many completed (ended) campaigns reached their goal.
app.get("/api/stats", (_req, res) => {
  const s = db.prepare(`
    SELECT COUNT(*) AS completed,
           COALESCE(SUM(CASE WHEN p.goal_cents > 0 AND COALESCE(f.raised, 0) >= p.goal_cents THEN 1 ELSE 0 END), 0) AS funded
    FROM projects p
    LEFT JOIN (SELECT project_id, SUM(amount_cents) AS raised FROM pledges WHERE status = 'succeeded' GROUP BY project_id) f
      ON f.project_id = p.id
    WHERE p.status = 'ended'`).get();
  const live = db.prepare("SELECT COUNT(*) AS n FROM projects WHERE status = 'live'").get().n;
  res.json({
    liveCount: live, completedCount: s.completed, fundedCount: s.funded,
    fundedPercent: s.completed ? Math.round((s.funded / s.completed) * 100) : null,
  });
});

app.get("/api/projects/:id", (req, res) => {
  const p = getProject(req.params.id);
  const owner = req.user?.id === p.creator_id;
  if (!owner && !["live", "ended"].includes(p.status)) throw new HttpError(404, "Project not found.");
  const view = publicView(p, { owner });
  view.recentBackers = db.prepare(`
    SELECT CASE WHEN anonymous = 1 THEN 'Anonymous' ELSE backer_name END AS name, amount_cents AS amountCents, is_creator AS isCreator, message, created_at AS createdAt
    FROM pledges WHERE project_id = ? AND status = 'succeeded' ORDER BY id DESC LIMIT 20`).all(p.id);
  res.json(view);
});

app.get("/api/my/projects", requireUser, (req, res) => {
  const rows = db.prepare("SELECT * FROM projects WHERE creator_id = ? AND status != 'deleted' ORDER BY id DESC").all(req.user.id);
  res.json(rows.map((r) => publicView(rowToProject(r), { owner: true })));
});

const EDITABLE = ["draft", "needs_changes", "scheduled"];

function applyFields(body) {
  const out = {};
  const str = (k, max) => { if (body[k] !== undefined) out[k] = String(body[k]).slice(0, max); };
  str("title", 120); str("category", 40); str("description", 2000); str("story", 20000);
  if (body.goal !== undefined) {
    const c = dollarsToCents(body.goal);
    if (!Number.isFinite(c) || c < 0 || c > 1e10) throw new HttpError(400, "Goal must be a positive amount.");
    out.goal_cents = c;
  }
  if (body.duration_days !== undefined) {
    const d = Number(body.duration_days);
    if (!Number.isInteger(d) || d < 30 || d > 60) throw new HttpError(400, "Campaign length must be 30 to 60 days.");
    out.duration_days = d;
  }
  if (body.launch_date !== undefined) {
    if (body.launch_date && (!/^\d{4}-\d{2}-\d{2}$/.test(body.launch_date) || body.launch_date < today())) {
      throw new HttpError(400, "Launch date must be today or later.");
    }
    out.launch_date = body.launch_date || null;
  }
  if (body.budget_items !== undefined) {
    if (!Array.isArray(body.budget_items) || body.budget_items.length > 50) throw new HttpError(400, "Invalid budget items.");
    out.budget_items = JSON.stringify(body.budget_items
      .map((b) => ({ item: String(b.item || "").slice(0, 120).trim(), amount: Math.max(0, Math.round(Number(b.amount) * 100) / 100 || 0) }))
      .filter((b) => b.item));
  }
  if (body.bank_account_id !== undefined) out.bank_account_id = body.bank_account_id ? Number(body.bank_account_id) : null;
  return out;
}

function saveFields(id, fields, extra = {}) {
  const all = { ...fields, ...extra, updated_at: new Date().toISOString() };
  const keys = Object.keys(all);
  db.prepare(`UPDATE projects SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => all[k]), id);
}

app.post("/api/projects", requireUser, (req, res) => {
  const fields = applyFields(req.body || {});
  const r = db.prepare("INSERT INTO projects (creator_id) VALUES (?)").run(req.user.id);
  const id = Number(r.lastInsertRowid);
  saveFields(id, fields);
  res.json({ id });
});

app.put("/api/projects/:id", requireUser, (req, res) => {
  const p = ownProject(req);
  if (!EDITABLE.includes(p.status)) throw new HttpError(400, "Live projects can't be edited. Contact support for corrections.");
  const fields = applyFields(req.body || {});
  if (fields.bank_account_id) {
    const acct = db.prepare("SELECT 1 FROM bank_accounts WHERE id = ? AND user_id = ?").get(fields.bank_account_id, req.user.id);
    if (!acct) throw new HttpError(400, "Bank account not found.");
  }
  // Any edit after approval sends the project back for a fresh review.
  saveFields(p.id, fields, p.status === "scheduled" ? { status: "draft" } : {});
  res.json(publicView(getProject(p.id), { owner: true }));
});

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const dir = path.join(UPLOAD_DIR, String(Number(req.params.id)));
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => cb(null, `${crypto.randomBytes(8).toString("hex")}${path.extname(file.originalname).toLowerCase().slice(0, 6)}`),
  }),
  limits: { fileSize: 200 * 1024 * 1024, files: 6 },
  fileFilter: (_req, file, cb) => {
    const ok = file.fieldname === "video" ? VIDEO_TYPES.has(file.mimetype) : file.fieldname === "photos" && IMAGE_TYPES.has(file.mimetype);
    cb(ok ? null : new HttpError(400, `Unsupported file type: ${file.originalname}. Photos: JPG, PNG, WEBP, GIF. Video: MP4, WEBM, MOV.`), ok);
  },
});

const rel = (abs) => path.relative(UPLOAD_DIR, abs);
const removeUpload = (r) => { if (r) fs.rm(path.join(UPLOAD_DIR, r), { force: true }, () => {}); };

app.post("/api/projects/:id/media", requireUser, (req, res, next) => {
  try { const p = ownProject(req); if (!EDITABLE.includes(p.status)) throw new HttpError(400, "Media can't be changed on a live project."); }
  catch (e) { return next(e); }
  next();
}, upload.fields([{ name: "video", maxCount: 1 }, { name: "photos", maxCount: 5 }]), (req, res) => {
  const p = getProject(req.params.id);
  const newPhotos = req.files?.photos || [];
  const newVideo = req.files?.video?.[0];
  const cleanup = () => [...newPhotos, ...(newVideo ? [newVideo] : [])].forEach((f) => fs.rm(f.path, { force: true }, () => {}));
  if (newPhotos.some((f) => f.size > 10 * 1024 * 1024)) { cleanup(); throw new HttpError(400, "Each photo must be 10 MB or smaller."); }
  if (p.photos.length + newPhotos.length > 5) { cleanup(); throw new HttpError(400, `A project can have at most 5 photos (you have ${p.photos.length}).`); }
  const photos = [...p.photos, ...newPhotos.map((f) => rel(f.path))];
  const extra = { photos: JSON.stringify(photos) };
  if (newVideo) { removeUpload(p.video_path); extra.video_path = rel(newVideo.path); }
  saveFields(p.id, {}, { ...extra, ...(p.status === "scheduled" ? { status: "draft" } : {}) });
  res.json(publicView(getProject(p.id), { owner: true }));
});

app.delete("/api/projects/:id/photos/:index", requireUser, (req, res) => {
  const p = ownProject(req);
  if (!EDITABLE.includes(p.status)) throw new HttpError(400, "Media can't be changed on a live project.");
  const i = Number(req.params.index);
  if (!(i >= 0 && i < p.photos.length)) throw new HttpError(404, "Photo not found.");
  removeUpload(p.photos[i]);
  const photos = p.photos.filter((_, j) => j !== i);
  saveFields(p.id, {}, { photos: JSON.stringify(photos), ...(p.status === "scheduled" ? { status: "draft" } : {}) });
  res.json(publicView(getProject(p.id), { owner: true }));
});

app.delete("/api/projects/:id/video", requireUser, (req, res) => {
  const p = ownProject(req);
  if (!EDITABLE.includes(p.status)) throw new HttpError(400, "Media can't be changed on a live project.");
  removeUpload(p.video_path);
  saveFields(p.id, {}, { video_path: null, ...(p.status === "scheduled" ? { status: "draft" } : {}) });
  res.json(publicView(getProject(p.id), { owner: true }));
});

// Submit for AI review. Approved projects are scheduled and go live on the launch date.
app.post("/api/projects/:id/submit", requireUser, rateLimit({ windowMs: 3600e3, max: 15 }), wrap(async (req, res) => {
  const p = ownProject(req);
  if (!["draft", "needs_changes"].includes(p.status)) throw new HttpError(400, "This project has already been reviewed.");
  if (payments.provider === "stripe") {
    // Creators are paid through Stripe Connect: their account must be able to receive transfers.
    const u = db.prepare("SELECT stripe_account_id, payouts_ready FROM users WHERE id = ?").get(req.user.id);
    let ready = Boolean(u.payouts_ready);
    if (!ready && u.stripe_account_id) ready = Boolean((await refreshCreatorAccount(req.user.id))?.ready);
    if (!ready) throw new HttpError(400, "Set up payouts with Stripe before submitting, so you can receive your funds.");
  } else {
    const bank = p.bank_account_id && db.prepare("SELECT status FROM bank_accounts WHERE id = ? AND user_id = ?").get(p.bank_account_id, req.user.id);
    if (bank?.status !== "verified") throw new HttpError(400, "Select a verified payout bank account before submitting.");
  }
  if (p.launch_date && p.launch_date < today()) throw new HttpError(400, "Launch date is in the past. Choose a new one.");

  saveFields(p.id, {}, { status: "in_review" });
  let review;
  try {
    review = await reviewProject(p, p.photos.map((r) => path.join(UPLOAD_DIR, r)));
  } catch (err) {
    saveFields(p.id, {}, { status: p.status });
    throw err;
  }
  const status = review.decision === "approve" ? "scheduled" : "needs_changes";
  saveFields(p.id, {}, { status, review: JSON.stringify(review), reviewed_at: new Date().toISOString() });
  // A rejected project gets its marketing packages back in full.
  let marketingRefundedCents = 0;
  if (review.decision === "reject") {
    try { marketingRefundedCents = await marketingFee.refundAll(p.id, "project rejected in AI review"); }
    catch (err) { console.error(`[marketing] Refund after rejection failed for project ${p.id}: ${err.message}`); }
  }
  launchDueProjects();
  res.json({ ...publicView(getProject(p.id), { owner: true }), marketingRefundedCents });
}));

// Delete a project: every successful pledge is refunded to the original card.
app.delete("/api/projects/:id", requireUser, wrap(async (req, res) => {
  const p = ownProject(req);
  if (projectHasPayouts(p.id)) {
    throw new HttpError(400, "Funds from this project have already been paid out to you, so it can't be deleted with automatic refunds. Contact support for help with refunds.");
  }
  const pledges = db.prepare("SELECT * FROM pledges WHERE project_id = ? AND status = 'succeeded'").all(p.id);
  const failures = [];
  let refunded = 0, elsewhere = 0;
  for (const pl of pledges) {
    // Paid through a previous Stripe account (or a sandbox): these keys can't refund
    // it, so it mustn't block deletion. It's marked so it can be refunded from that
    // account's dashboard; sandbox pledges were never real money.
    if (pl.provider === "stripe_other") {
      db.prepare("UPDATE pledges SET status = 'refund_elsewhere' WHERE id = ?").run(pl.id);
      elsewhere++;
      continue;
    }
    try {
      const ref = await payments.refund(pl);
      db.prepare("UPDATE pledges SET status = 'refunded', refund_ref = ?, refunded_at = datetime('now') WHERE id = ?").run(ref, pl.id);
      refunded += pl.amount_cents;
    } catch (err) {
      failures.push({ pledgeId: pl.id, error: err.message });
    }
  }
  if (failures.length) {
    // Keep the project live so nobody is left without a refund path; creator can retry.
    throw new HttpError(502, `${failures.length} refund(s) failed; the project was not deleted. Please try again. (${failures[0].error})`);
  }
  // Deleted before launch: marketing packages are refunded in full.
  let marketingRefundedCents = 0;
  if (!["live", "ended"].includes(p.status)) {
    try { marketingRefundedCents = await marketingFee.refundAll(p.id, "project deleted before launch"); }
    catch (err) { throw new HttpError(502, `Your marketing package couldn't be refunded, so the project was not deleted. Please try again. (${err.message})`); }
  }
  tx(() => {
    db.prepare("UPDATE campaigns SET status = 'stopped' WHERE project_id = ?").run(p.id);
    saveFields(p.id, {}, { status: "deleted" });
  });
  res.json({ ok: true, refundedCents: refunded, refundCount: pledges.length - elsewhere, elsewhereCount: elsewhere, marketingRefundedCents });
}));

// ------------------------------------------------------------------ pledges

function validatePledge(req, p) {
  if (p.status !== "live") throw new HttpError(400, "This project is not accepting pledges right now.");
  const amount = dollarsToCents(req.body?.amount);
  if (!(amount >= 100 && amount <= 10_000_000)) throw new HttpError(400, "Pledge between $1 and $100,000.");
  const name = String(req.body?.name || req.user?.name || "").trim().slice(0, 80);
  const email = String(req.body?.email || req.user?.email || "").trim().toLowerCase();
  if (!name || !/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, "Enter your name and a valid email for the receipt.");
  const loc = normalizeLocation(req.body?.country, req.body?.region);
  if (loc.error) throw new HttpError(400, loc.error);
  return { amount, name, email, country: loc.country, region: loc.region };
}

app.post("/api/projects/:id/pledges/intent", rateLimit({ windowMs: 60000, max: 10 }), wrap(async (req, res) => {
  if (payments.provider !== "stripe") throw new HttpError(400, "Card intents are only used with Stripe.");
  const p = getProject(req.params.id);
  const { amount, email } = validatePledge(req, p);
  try {
    res.json(await payments.createIntent({ amountCents: amount, projectId: p.id, email }));
  } catch (err) {
    if (!(err instanceof payments.PaymentError)) throw err;
    console.error(`[pledges] Stripe couldn't create a payment for project ${p.id}: ${err.message}`);
    throw new HttpError(502, "We couldn't start the card payment right now. Your card hasn't been charged. Please try again in a few minutes.");
  }
}));

app.post("/api/projects/:id/pledges", rateLimit({ windowMs: 60000, max: 10 }), wrap(async (req, res) => {
  const p = getProject(req.params.id);
  const { amount, name, email, country, region } = validatePledge(req, p);
  let charge;
  try {
    charge = payments.provider === "stripe"
      ? await payments.verifyIntent({ intentId: String(req.body.intentId || ""), amountCents: amount, projectId: p.id })
      : payments.chargeDemoCard(req.body.card || {});
  } catch (err) {
    if (err instanceof payments.PaymentError) throw new HttpError(402, err.message);
    throw err;
  }
  const stripePlatform = payments.provider === "stripe" ? await payments.platformKey() : null;
  const dupe = db.prepare("SELECT 1 FROM pledges WHERE provider_ref = ?").get(charge.ref);
  if (dupe) throw new HttpError(409, "This payment was already recorded.");
  const isCreator = req.user?.id === p.creator_id ? 1 : 0;
  db.prepare(`INSERT INTO pledges (project_id, backer_id, backer_name, backer_email, amount_cents, is_creator, anonymous, message, card_brand, card_last4, card_funding, provider, provider_ref, backer_country, backer_region, currency, charge_id, stripe_fee_cents, stripe_platform)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(p.id, req.user?.id ?? null, name, email, amount, isCreator, req.body.anonymous ? 1 : 0, String(req.body.message || "").slice(0, 280) || null,
      charge.brand, charge.last4, charge.funding, payments.provider, charge.ref, country, region,
      payments.CURRENCY, charge.chargeId ?? null, charge.feeCents ?? (payments.provider === "demo" ? 0 : null), stripePlatform);
  res.json({ ok: true, isCreator: Boolean(isCreator), card: `${charge.brand} ${charge.funding} •••• ${charge.last4}`, project: publicView(getProject(p.id)) });
}));

app.get("/api/projects/:id/pledges", requireUser, (req, res) => {
  const p = ownProject(req);
  res.json(db.prepare(`SELECT id, backer_name AS name, backer_email AS email, amount_cents AS amountCents, is_creator AS isCreator, anonymous, message,
    card_brand AS cardBrand, card_last4 AS cardLast4, card_funding AS cardFunding, status, created_at AS createdAt, refunded_at AS refundedAt
    FROM pledges WHERE project_id = ? ORDER BY id DESC`).all(p.id));
});

// Country and state lists for the pledge form.
app.get("/api/geo", (_req, res) => {
  res.setHeader("Cache-Control", "public, max-age=86400");
  res.json({ countries: COUNTRY_OPTIONS, regions: REGION_OPTIONS });
});

// ------------------------------------------------------------------ reports

function projectReport(p) {
  const rows = db.prepare(`SELECT backer_name, backer_email, amount_cents, is_creator, anonymous, status, created_at, backer_country, backer_region
    FROM pledges WHERE project_id = ?`).all(p.id);
  return buildReport(rows, { startAt: p.start_at, endAt: p.end_at });
}

app.get("/api/projects/:id/report", requireUser, (req, res) => {
  res.json(projectReport(ownProject(req)));
});

app.get("/api/projects/:id/report/backers.csv", requireUser, (req, res) => {
  const p = ownProject(req);
  const { backers } = projectReport(p);
  const csv = toCsv(["Rank", "Name", "Email", "State/Province", "Country", `Total (${payments.CURRENCY.toUpperCase()})`, "Pledges", `Largest pledge (${payments.CURRENCY.toUpperCase()})`, "First pledge (UTC)", "Last pledge (UTC)", "Anonymous publicly", "Creator"],
    backers.map((b) => [b.rank, b.name, b.email, b.regionName || "", b.countryName || "", (b.totalCents / 100).toFixed(2), b.pledges, (b.largestCents / 100).toFixed(2),
      b.firstAt, b.lastAt, b.anonymous ? "yes" : "no", b.isCreator ? "yes" : "no"]));
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="project-${p.id}-backers.csv"`);
  res.send("﻿" + csv);
});

// ------------------------------------------------------------------ bank accounts

app.get("/api/bank-accounts", requireUser, (req, res) => {
  const rows = db.prepare("SELECT * FROM bank_accounts WHERE user_id = ? ORDER BY id DESC").all(req.user.id);
  res.json(rows.map((a) => publicBankAccount(a, { demo: DEMO_MODE })));
});

app.post("/api/bank-accounts", requireUser, rateLimit({ windowMs: 3600e3, max: 10 }), (req, res) => {
  const result = addBankAccount(req.user.id, req.body || {});
  if (result.errors) throw new HttpError(400, result.errors.join(" "));
  const a = db.prepare("SELECT * FROM bank_accounts WHERE id = ?").get(result.id);
  res.json(publicBankAccount(a, { demo: DEMO_MODE }));
});

app.post("/api/bank-accounts/:id/verify", requireUser, (req, res) => {
  const r = confirmMicroDeposits(req.user.id, Number(req.params.id), req.body?.amount1, req.body?.amount2);
  if (r.error) throw new HttpError(400, r.error);
  res.json({ ok: true });
});

// ------------------------------------------------------------------ creator payouts (Stripe Connect)

const siteBase = (req) => (process.env.BASE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");

app.get("/api/payouts/account", requireUser, wrap(async (req, res) => {
  const out = { provider: payments.provider, currency: payments.CURRENCY, feePercent: payments.PLATFORM_FEE_PERCENT, testMode: payments.testMode };
  if (payments.provider !== "stripe") return res.json({ ...out, connected: false, ready: false });
  const u = db.prepare("SELECT stripe_account_id, payouts_ready FROM users WHERE id = ?").get(req.user.id);
  if (!u.stripe_account_id) return res.json({ ...out, connected: false, ready: false });
  const st = await refreshCreatorAccount(req.user.id);
  if (!st) return res.json({ ...out, connected: false, ready: false }); // account was under other Stripe keys
  res.json({ ...out, connected: true, ready: st.ready, detailsSubmitted: st.detailsSubmitted, requirementsDue: st.requirementsDue.length, disabledReason: st.disabledReason });
}));

// Start or continue Stripe's hosted onboarding (identity and bank account).
app.post("/api/payouts/onboard", requireUser, rateLimit({ windowMs: 60000, max: 10 }), wrap(async (req, res) => {
  if (payments.provider !== "stripe") throw new HttpError(400, "Stripe isn't turned on. In demo mode, add a demo bank account on your dashboard.");
  if (onboarding.has(req.user.id)) throw new HttpError(409, "Already opening Stripe. Wait a moment and try again.");
  onboarding.add(req.user.id);
  try {
    let { stripe_account_id: acct } = db.prepare("SELECT stripe_account_id FROM users WHERE id = ?").get(req.user.id);
    if (!acct) {
      acct = await payments.createConnectedAccount({ email: req.user.email, userId: req.user.id });
      db.prepare("UPDATE users SET stripe_account_id = ?, stripe_platform = ? WHERE id = ?").run(acct, await payments.platformKey(), req.user.id);
    }
    const base = siteBase(req);
    const url = await payments.onboardingLink(acct, { returnUrl: `${base}/payouts/return`, refreshUrl: `${base}/payouts/return?expired=1` });
    res.json({ url });
  } catch (err) {
    if (!(err instanceof payments.PaymentError)) throw err;
    // Stripe's message can be long and include account details, so it goes to the log only.
    console.error(`[payouts] Stripe onboarding failed for user ${req.user.id}: ${err.message}`);
    throw new HttpError(502, "Stripe couldn't start payout setup right now. Please try again in a few minutes, or contact support if it keeps happening.");
  } finally {
    onboarding.delete(req.user.id);
  }
}));
// Users with an onboarding request in flight (stops a double click creating two Stripe accounts).
const onboarding = new Set();

app.post("/api/payouts/dashboard", requireUser, wrap(async (req, res) => {
  const u = db.prepare("SELECT stripe_account_id FROM users WHERE id = ?").get(req.user.id);
  if (payments.provider !== "stripe" || !u.stripe_account_id) throw new HttpError(400, "You haven't set up Stripe payouts yet.");
  try {
    res.json({ url: await payments.dashboardLink(u.stripe_account_id) });
  } catch (err) {
    if (!(err instanceof payments.PaymentError)) throw err;
    console.error(`[payouts] Stripe dashboard link failed for user ${req.user.id}: ${err.message}`);
    throw new HttpError(502, "Couldn't open your Stripe dashboard right now. Please try again in a few minutes.");
  }
}));

// Stripe sends the creator back here after onboarding (or when a link expires).
app.get("/payouts/return", (req, res) => res.redirect(req.query.expired ? "/#/payouts/expired" : "/#/payouts/done"));

// ------------------------------------------------------------------ chatbot

app.post("/api/chat", rateLimit({ windowMs: 60000, max: 20 }), wrap(async (req, res) => {
  const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
  if (!messages.length) throw new HttpError(400, "Send a message.");
  let context = null;
  if (req.body.projectId) {
    try {
      const p = getProject(req.body.projectId);
      const owner = req.user?.id === p.creator_id;
      if (owner || ["live", "ended"].includes(p.status)) {
        const v = publicView(p, { owner });
        context = `Project "${v.title}" (${v.category}), status ${v.status}. Raised $${(v.raisedCents / 100).toFixed(0)} from ${v.backers} backers; projected goal shown to supporters $${(v.displayedGoalCents / 100).toFixed(0)}${owner ? `; full goal $${(v.goalCents / 100).toFixed(0)}` : ""}; ${v.daysLeft} days left. ${owner ? "The user is this project's creator." : "The user is a potential supporter."}\nDescription: ${v.description.slice(0, 600)}`;
        if (owner && v.review) context += `\nLatest AI review: ${v.review.decision}. ${v.review.summary} Issues: ${v.review.issues.map((i) => `[${i.severity}] ${i.message}`).join(" ")}`;
      }
    } catch { /* ignore missing project */ }
  }
  res.json(await chat(messages, context));
}));

// ------------------------------------------------------------------ marketing

const ALL_CHANNELS = Object.keys(CHANNELS);

// Validates campaign settings from the request body.
function campaignSettings(body, { platform = false } = {}) {
  const daily = dollarsToCents(body?.dailyBudget);
  const cpa = dollarsToCents(body?.targetCpa);
  const channels = (body?.channels || []).filter((c) => ALL_CHANNELS.includes(c));
  if (!(daily >= 500 && daily <= 1_000_000)) throw new HttpError(400, "Daily budget must be between $5 and $10,000.");
  if (!(cpa >= 100)) throw new HttpError(400, `Target cost per ${platform ? "sign-up" : "backer"} must be at least $1.`);
  if (!channels.length) throw new HttpError(400, "Choose at least one channel.");
  const out = { daily, cpa, channels };
  if (platform) {
    out.value = dollarsToCents(body?.conversionValue);
    if (!(out.value >= 100 && out.value <= 1_000_000)) throw new HttpError(400, "Value of a sign-up must be between $1 and $10,000.");
  }
  return out;
}

// Creates or restarts a campaign. Changing settings re-runs research and copywriting.
function saveCampaign(existing, s, insert) {
  const allocation = JSON.stringify(Object.fromEntries(s.channels.map((c) => [c, Math.round(1000 / s.channels.length) / 1000])));
  if (existing) {
    db.prepare("UPDATE campaigns SET daily_budget_cents = ?, target_cpa_cents = ?, channels = ?, allocation = ?, conversion_value_cents = ?, status = 'running' WHERE id = ?")
      .run(s.daily, s.cpa, JSON.stringify(s.channels), allocation, s.value ?? null, existing.id);
    pool.setupStarted.delete(existing.id);
    pool.ready.delete(existing.id);
  } else {
    insert(allocation);
  }
}

function campaignView(c, phase) {
  const channels = json.parse(c.channels, []);
  const totals = db.prepare(`SELECT channel, SUM(impressions) AS impressions, SUM(clicks) AS clicks, SUM(conversions) AS conversions,
    SUM(spend_cents) AS spendCents, SUM(revenue_cents) AS revenueCents FROM channel_stats WHERE campaign_id = ? GROUP BY channel`).all(c.id);
  const series = db.prepare("SELECT period, channel, spend_cents AS spendCents, conversions, revenue_cents AS revenueCents FROM channel_stats WHERE campaign_id = ? ORDER BY period").all(c.id);
  const kwCounts = db.prepare("SELECT status, COUNT(*) AS n FROM keywords WHERE campaign_id = ? GROUP BY status").all(c.id);
  const topKeywords = db.prepare(`SELECT channel, text, match_type AS matchType, intent_score AS intent, bid_cents AS bidCents, status, impressions, clicks, conversions, spend_cents AS spendCents
    FROM keywords WHERE campaign_id = ? ORDER BY conversions DESC, intent_score DESC, clicks DESC LIMIT 40`).all(c.id);
  const creatives = db.prepare("SELECT channel, kind, content, impressions, clicks, status FROM creatives WHERE campaign_id = ? ORDER BY channel, (clicks * 1.0 / MAX(impressions, 1)) DESC").all(c.id);
  const logs = db.prepare("SELECT agent_name AS agent, message, created_at AS at FROM agent_log WHERE campaign_id = ? ORDER BY id DESC LIMIT 40").all(c.id);
  return {
    id: c.id, kind: c.kind, audience: c.audience, conversionValueCents: c.conversion_value_cents,
    status: c.status, dailyBudgetCents: c.daily_budget_cents, targetCpaCents: c.target_cpa_cents,
    channels, allocation: json.parse(c.allocation, {}), totals, series, mode: channelMode(),
    keywordCounts: Object.fromEntries(kwCounts.map((r) => [r.status, r.n])), topKeywords, creatives, logs,
    phase: phase ?? (pool.ready.has(c.id) ? "optimizing" : "setting up"),
  };
}

// Text that starts with = + - @ is prefixed with ' so spreadsheets don't run it as a formula.
const csvCell = (v) => {
  let s = String(v ?? "");
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
};
const toCsv = (header, rows) => [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

// Keywords or ad copy as CSV, for loading into real ad accounts.
function sendCampaignExport(res, c, type, filename) {
  let csv;
  if (type === "keywords") {
    const rows = db.prepare("SELECT channel, text, match_type, intent_score, bid_cents, status FROM keywords WHERE campaign_id = ? ORDER BY channel, intent_score DESC").all(c.id);
    csv = toCsv(["Channel", "Keyword", "Match type", "Intent score", "Max CPC (USD)", "Status"],
      rows.map((r) => [CHANNELS[r.channel].name, r.text, r.match_type, r.intent_score, (r.bid_cents / 100).toFixed(2), r.status]));
  } else if (type === "creatives") {
    const rows = db.prepare("SELECT channel, kind, content, status FROM creatives WHERE campaign_id = ? ORDER BY channel, kind, id").all(c.id);
    csv = toCsv(["Channel", "Type", "Content", "Characters", "Status"], rows.map((r) => [CHANNELS[r.channel].name, r.kind, r.content, r.content.length, r.status]));
  } else {
    throw new HttpError(400, "Export type must be keywords or creatives.");
  }
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}-${type}.csv"`);
  res.send("﻿" + csv);
}

// ---- project campaigns (a creator markets their own project)

app.post("/api/projects/:id/campaign", requireUser, (req, res) => {
  const p = ownProject(req);
  if (!["live", "scheduled"].includes(p.status)) throw new HttpError(400, "Marketing can start once your project is approved.");
  if (!marketingFee.unlocked(p.id)) throw new HttpError(402, "Buy an AI marketing package for this project first.");
  // Projects are marketed on every available platform.
  const body = { ...req.body, channels: ALL_CHANNELS };
  // With paid packages the package sets the budget, spread evenly over its days.
  if (marketingFee.enabled()) body.dailyBudget = Math.max(5, marketingFee.dailyBudgetCents(p.id) / 100);
  const s = campaignSettings(body);
  if (marketingFee.enabled()) s.daily = marketingFee.dailyBudgetCents(p.id);
  const existing = db.prepare("SELECT id FROM campaigns WHERE project_id = ?").get(p.id);
  saveCampaign(existing, s, (allocation) => db.prepare("INSERT INTO campaigns (kind, project_id, daily_budget_cents, target_cpa_cents, channels, allocation) VALUES ('project', ?, ?, ?, ?, ?)")
    .run(p.id, s.daily, s.cpa, JSON.stringify(s.channels), allocation));
  res.json({ ok: true });
});

app.patch("/api/projects/:id/campaign", requireUser, (req, res) => {
  const p = ownProject(req);
  const status = req.body?.status;
  if (!["running", "paused"].includes(status)) throw new HttpError(400, "Status must be running or paused.");
  if (status === "running" && !marketingFee.unlocked(p.id)) throw new HttpError(402, "Your marketing package has ended. Buy another package to keep marketing.");
  db.prepare("UPDATE campaigns SET status = ? WHERE project_id = ? AND status != 'stopped'").run(status, p.id);
  res.json({ ok: true });
});

app.get("/api/projects/:id/campaign", requireUser, (req, res) => {
  const p = ownProject(req);
  const c = db.prepare("SELECT * FROM campaigns WHERE project_id = ?").get(p.id);
  if (!c) return res.json(null);
  res.json(campaignView(c, p.status !== "live" ? "waiting for launch" : undefined));
});

app.get("/api/projects/:id/campaign/export/:type", requireUser, (req, res) => {
  const p = ownProject(req);
  const c = db.prepare("SELECT * FROM campaigns WHERE project_id = ?").get(p.id);
  if (!c) throw new HttpError(404, "This project has no marketing campaign.");
  sendCampaignExport(res, c, req.params.type, `project-${p.id}`);
});

// ---- AI marketing packages (paid; switched off until real ads run, see marketingFee.js)

app.get("/api/projects/:id/marketing-package", requireUser, (req, res) => {
  res.json(marketingFee.status(ownProject(req)));
});

function packageAmount(req) {
  const cents = dollarsToCents(req.body?.amount);
  const err = marketingFee.amountError(cents);
  if (err) throw new HttpError(400, err);
  return cents;
}

app.post("/api/projects/:id/marketing-package/intent", requireUser, rateLimit({ windowMs: 60000, max: 10 }), wrap(async (req, res) => {
  if (payments.provider !== "stripe") throw new HttpError(400, "Card intents are only used with Stripe.");
  const p = ownProject(req);
  const why = marketingFee.canBuy(p);
  if (why) throw new HttpError(400, why);
  const amountCents = packageAmount(req);
  try {
    res.json(await payments.createFeeIntent({
      amountCents, projectId: p.id, userId: req.user.id, email: req.user.email, kind: marketingFee.FEE_KIND,
      description: `FundFast AI marketing package: ${p.title || `project ${p.id}`}`,
    }));
  } catch (err) {
    if (!(err instanceof payments.PaymentError)) throw err;
    console.error(`[marketing] Stripe couldn't create a package payment for project ${p.id}: ${err.message}`);
    throw new HttpError(502, "We couldn't start the card payment right now. Your card hasn't been charged. Please try again in a few minutes.");
  }
}));

app.post("/api/projects/:id/marketing-package", requireUser, rateLimit({ windowMs: 60000, max: 10 }), wrap(async (req, res) => {
  const p = ownProject(req);
  const amountCents = packageAmount(req);
  let charge;
  try {
    charge = payments.provider === "stripe"
      ? await payments.verifyFeeIntent({ intentId: String(req.body.intentId || ""), amountCents, projectId: p.id, userId: req.user.id, kind: marketingFee.FEE_KIND })
      : payments.chargeDemoCard(req.body.card || {});
  } catch (err) {
    if (err instanceof payments.PaymentError) throw new HttpError(402, err.message);
    throw err;
  }
  if (db.prepare("SELECT 1 FROM marketing_purchases WHERE provider_ref = ?").get(charge.ref)) throw new HttpError(409, "This payment was already recorded.");
  const stripePlatform = payments.provider === "stripe" ? await payments.platformKey() : null;
  try {
    marketingFee.recordPurchase({ project: p, userId: req.user.id, amountCents, charge, stripePlatform });
  } catch (err) {
    // Paid but can't be used (e.g. a package was bought in another tab): give the money back.
    console.error(`[marketing] Package for project ${p.id} not recorded, refunding: ${err.message}`);
    await payments.refund({ provider: payments.provider, provider_ref: charge.ref }).catch((e) => console.error(`[marketing] Refund failed for ${charge.ref}: ${e.message}`));
    throw new HttpError(409, `${err.message} Your payment has been refunded.`);
  }
  res.json(marketingFee.status(getProject(p.id)));
}));

// ---- platform campaigns (admins market FundFast AI to creators and backers)

function platformAudience(req) {
  const a = req.params.audience;
  if (!Object.hasOwn(AUDIENCES, a)) throw new HttpError(404, "Unknown audience.");
  return a;
}
const platformCampaign = (audience) => db.prepare("SELECT * FROM campaigns WHERE kind = 'platform' AND audience = ?").get(audience);

app.get("/api/platform/campaigns", requireAdmin, (_req, res) => {
  res.json(Object.fromEntries(Object.keys(AUDIENCES).map((a) => {
    const c = platformCampaign(a);
    return [a, c ? campaignView(c) : null];
  })));
});

app.post("/api/platform/campaigns/:audience", requireAdmin, (req, res) => {
  const audience = platformAudience(req);
  const s = campaignSettings(req.body, { platform: true });
  saveCampaign(platformCampaign(audience), s, (allocation) => db.prepare(`INSERT INTO campaigns (kind, audience, conversion_value_cents, daily_budget_cents, target_cpa_cents, channels, allocation)
    VALUES ('platform', ?, ?, ?, ?, ?, ?)`).run(audience, s.value, s.daily, s.cpa, JSON.stringify(s.channels), allocation));
  res.json({ ok: true });
});

app.patch("/api/platform/campaigns/:audience", requireAdmin, (req, res) => {
  const audience = platformAudience(req);
  const status = req.body?.status;
  if (!["running", "paused"].includes(status)) throw new HttpError(400, "Status must be running or paused.");
  db.prepare("UPDATE campaigns SET status = ? WHERE kind = 'platform' AND audience = ?").run(status, audience);
  res.json({ ok: true });
});

app.get("/api/platform/campaigns/:audience/export/:type", requireAdmin, (req, res) => {
  const audience = platformAudience(req);
  const c = platformCampaign(audience);
  if (!c) throw new HttpError(404, "That campaign hasn't been started.");
  sendCampaignExport(res, c, req.params.type, `fundfast-${audience}`);
});

app.get("/api/marketing/pool", requireUser, (_req, res) => res.json(pool.snapshot()));

// ------------------------------------------------------------------ errors & SPA

app.use("/api", (_req, _res, next) => next(new HttpError(404, "Not found.")));
app.use((err, _req, res, _next) => {
  const status = err.status || (err instanceof multer.MulterError ? 400 : 500);
  if (status >= 500) console.error(err);
  const message = err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE" ? "Video must be 200 MB or smaller." : status >= 500 && !err.status ? "Something went wrong." : err.message;
  res.status(status).json({ error: message });
});

// ------------------------------------------------------------------ scheduler

function launchDueProjects() {
  const due = db.prepare("SELECT * FROM projects WHERE status = 'scheduled' AND launch_date <= ?").all(today());
  for (const p of due) {
    const start = new Date();
    const end = new Date(start.getTime() + p.duration_days * 864e5);
    saveFields(p.id, {}, { status: "live", start_at: start.toISOString(), end_at: end.toISOString() });
    console.log(`Project ${p.id} "${p.title}" is now live until ${end.toISOString()}`);
  }
  const ended = db.prepare("UPDATE projects SET status = 'ended' WHERE status = 'live' AND end_at <= ? RETURNING id").all(new Date().toISOString());
  for (const { id } of ended) db.prepare("UPDATE campaigns SET status = 'stopped' WHERE project_id = ?").run(id);
  // Pay creators of ended campaigns (retries anything that failed or was waiting).
  processPayouts().then((r) => { if (r.transferred || r.failed) console.log(`Payouts: ${r.transferred} sent, ${r.failed} failed, ${r.waiting} waiting on creator setup`); })
    .catch((err) => console.error("Payout run failed:", err));
}

launchDueProjects();
setInterval(() => { try { marketingFee.tickPackages(); } catch (err) { console.error("[marketing] Package check failed:", err); } }, 60_000);
setInterval(launchDueProjects, 60_000);
startMarketing();

app.listen(PORT, async () => {
  console.log(`FundFast AI running at http://localhost:${PORT}`);
  const ai = await probeAI();
  console.log(`Payments: ${payments.provider}${DEMO_MODE ? " (no real money moves)" : payments.testMode ? " TEST MODE" : " LIVE"} in ${payments.CURRENCY.toUpperCase()}, platform fee ${payments.PLATFORM_FEE_PERCENT}% | AI: ${ai.enabled ? ai.model : `offline, using rule-based fallbacks (${ai.lastError})`} | Marketing channels: ${channelMode()}`);
});
