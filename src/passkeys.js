// Passkeys (WebAuthn): sign in with a fingerprint, face or device PIN. The
// fingerprint never leaves the device; the device signs a one-time challenge
// with a key it created for this site, and we check that signature against the
// public key saved when the passkey was set up.
import crypto from "node:crypto";
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { db } from "./db.js";

const RP_NAME = "FundFast AI";
const CHALLENGE_MS = 5 * 60e3;
const challenges = new Map(); // flowId -> { challenge, userId, expires }

function remember(challenge, userId = null) {
  const now = Date.now();
  for (const [k, v] of challenges) if (v.expires < now) challenges.delete(k);
  const flowId = crypto.randomBytes(16).toString("hex");
  challenges.set(flowId, { challenge, userId, expires: now + CHALLENGE_MS });
  return flowId;
}

// Each challenge can be used once.
function takeChallenge(flowId, userId = null) {
  const c = challenges.get(String(flowId || ""));
  challenges.delete(String(flowId || ""));
  if (!c || c.expires < Date.now() || c.userId !== userId) return null;
  return c.challenge;
}

// The passkey is bound to the site's domain. The browser puts the page's origin
// in what it signs, so a passkey made for fundfastai.ca can't be used elsewhere.
export function relyingParty(req) {
  const rpID = req.hostname;
  const local = rpID === "localhost" || rpID === "127.0.0.1";
  return { rpID, origin: `${local ? "http" : "https"}://${req.get("host")}` };
}

function deviceName(ua = "") {
  if (/iPhone|iPad/.test(ua)) return "iPhone / iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  return "This device";
}

export class PasskeyError extends Error {}

// ---------- setting one up (signed in)

export async function registrationOptions(req) {
  const { rpID } = relyingParty(req);
  const existing = db.prepare("SELECT id, transports FROM passkeys WHERE user_id = ?").all(req.user.id);
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID,
    userName: req.user.email,
    userDisplayName: req.user.name,
    userID: new TextEncoder().encode(`fundfast-${req.user.id}`),
    attestationType: "none",
    excludeCredentials: existing.map((p) => ({ id: p.id, transports: JSON.parse(p.transports || "[]") })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  return { options, flowId: remember(options.challenge, req.user.id) };
}

export async function registerPasskey(req, { flowId, response }) {
  const expectedChallenge = takeChallenge(flowId, req.user.id);
  if (!expectedChallenge) throw new PasskeyError("That took too long. Please try again.");
  const { rpID, origin } = relyingParty(req);
  let result;
  try {
    result = await verifyRegistrationResponse({ response, expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
  } catch (err) {
    console.warn("Passkey registration rejected:", err.message);
    throw new PasskeyError("Couldn't set up fingerprint sign-in. Please try again.");
  }
  if (!result.verified) throw new PasskeyError("Couldn't set up fingerprint sign-in. Please try again.");
  const { credential, credentialDeviceType, credentialBackedUp } = result.registrationInfo;
  db.prepare(`INSERT INTO passkeys (id, user_id, public_key, counter, transports, device_type, backed_up, name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
    credential.id, req.user.id, credential.publicKey, credential.counter,
    JSON.stringify(credential.transports || []), credentialDeviceType, credentialBackedUp ? 1 : 0,
    deviceName(req.get("user-agent")),
  );
}

export function listPasskeys(userId) {
  return db.prepare("SELECT id, name, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY created_at")
    .all(userId).map((p) => ({ id: p.id, name: p.name, createdAt: p.created_at, lastUsedAt: p.last_used_at }));
}

export function removePasskey(userId, id) {
  return db.prepare("DELETE FROM passkeys WHERE user_id = ? AND id = ?").run(userId, String(id)).changes > 0;
}

// ---------- signing in (no email needed: the device offers its passkeys for this site)

export async function authenticationOptions(req) {
  const { rpID } = relyingParty(req);
  const options = await generateAuthenticationOptions({ rpID, userVerification: "required" });
  return { options, flowId: remember(options.challenge) };
}

// Returns the user id on success.
export async function verifyPasskeyLogin(req, { flowId, response }) {
  const expectedChallenge = takeChallenge(flowId);
  if (!expectedChallenge) throw new PasskeyError("That took too long. Please try again.");
  const pk = db.prepare("SELECT * FROM passkeys WHERE id = ?").get(String(response?.id || ""));
  if (!pk) throw new PasskeyError("This passkey isn't registered with FundFast AI. Sign in with your password, then set up fingerprint sign-in from your dashboard.");
  const { rpID, origin } = relyingParty(req);
  let result;
  try {
    result = await verifyAuthenticationResponse({
      response, expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
      credential: { id: pk.id, publicKey: new Uint8Array(pk.public_key), counter: pk.counter, transports: JSON.parse(pk.transports || "[]") },
    });
  } catch (err) {
    console.warn("Passkey sign-in rejected:", err.message);
    throw new PasskeyError("Fingerprint sign-in failed. Please try again.");
  }
  if (!result.verified) throw new PasskeyError("Fingerprint sign-in failed. Please try again.");
  db.prepare("UPDATE passkeys SET counter = ?, last_used_at = datetime('now') WHERE id = ?").run(result.authenticationInfo.newCounter, pk.id);
  return pk.user_id;
}
