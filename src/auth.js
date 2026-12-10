import crypto from "node:crypto";
import { db } from "./db.js";

const SESSION_DAYS = 14;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPassword(password, stored) {
  const [, saltHex, hashHex] = stored.split("$");
  const expected = Buffer.from(hashHex, "hex");
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  db.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)").run(token, userId, expires);
  return token;
}

export function destroySession(token) {
  db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
}

// ------------------------------------------------------------ password reset

const RESET_MINUTES = 60;
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

// Returns a one-time token for the reset link. Any earlier unused link for the
// same user stops working.
export function createResetToken(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + RESET_MINUTES * 60e3).toISOString();
  db.prepare("DELETE FROM password_resets WHERE user_id = ? OR expires_at <= ?").run(userId, new Date().toISOString());
  db.prepare("INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(sha256(token), userId, expires);
  return token;
}

// Sets the new password and signs the user out everywhere. Returns the user id,
// or null if the token is unknown, used or expired.
export function resetPassword(token, newPassword) {
  const row = db.prepare("SELECT user_id FROM password_resets WHERE token_hash = ? AND expires_at > ?")
    .get(sha256(String(token || "")), new Date().toISOString());
  if (!row) return null;
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(newPassword), row.user_id);
  db.prepare("DELETE FROM password_resets WHERE user_id = ?").run(row.user_id);
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(row.user_id);
  return row.user_id;
}

function readCookie(req, name) {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export function sessionCookie(token, maxAgeDays = SESSION_DAYS) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `qf_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeDays * 86400}${secure}`;
}

// Platform admins (can run marketing for FundFast AI itself). There's no email
// verification, so create the admin account before adding its email here.
const ADMIN_EMAILS = new Set((process.env.ADMIN_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean));

export function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Please sign in first." });
  if (!req.user.isAdmin) return res.status(403).json({ error: "Only platform admins can do that." });
  next();
}

// Attaches req.user when a valid session cookie is present.
export function loadUser(req, _res, next) {
  const token = readCookie(req, "qf_session");
  req.sessionToken = token;
  if (token) {
    const row = db.prepare(`
      SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token = ? AND s.expires_at > ?`).get(token, new Date().toISOString());
    if (row) req.user = { ...row, isAdmin: ADMIN_EMAILS.has(row.email.toLowerCase()) };
  }
  next();
}

export function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Please sign in first." });
  next();
}
