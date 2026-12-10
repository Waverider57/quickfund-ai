// Card payments. Two providers:
//  - "stripe": real card processing when STRIPE_SECRET_KEY + STRIPE_PUBLISHABLE_KEY are set.
//    Card numbers never touch this server: the browser confirms the PaymentIntent with
//    Stripe.js (which also handles 3-D Secure), then the server re-reads the intent
//    from Stripe to confirm it succeeded before recording the pledge.
//  - "demo": no money moves. Validates the card format locally and stores only brand
//    and last 4 digits. For development and demos only.
import crypto from "node:crypto";

const STRIPE_KEY = process.env.STRIPE_SECRET_KEY;
// Override only for local testing against a mock Stripe server.
const STRIPE_API = (process.env.STRIPE_API_BASE || "https://api.stripe.com").replace(/\/$/, "");
export const provider = STRIPE_KEY && process.env.STRIPE_PUBLISHABLE_KEY ? "stripe" : "demo";
export const publishableKey = provider === "stripe" ? process.env.STRIPE_PUBLISHABLE_KEY : null;
export const testMode = provider === "stripe" && STRIPE_KEY.startsWith("sk_test_");

// Pledges are charged in this currency, and creators are paid out in it.
export const CURRENCY = (process.env.CURRENCY || "cad").toLowerCase();
// Country of creators' Stripe accounts (they must be able to receive CURRENCY).
export const PAYOUT_COUNTRY = (process.env.PAYOUT_COUNTRY || "CA").toUpperCase();
// FundFast's share of each pledge, taken from the creator's payout.
export const PLATFORM_FEE_PERCENT = Math.min(50, Math.max(0, Number(process.env.PLATFORM_FEE_PERCENT ?? 5)));

export class PaymentError extends Error {
  constructor(message, status = null) { super(message); this.status = status; }
}
// Stripe answered that the object doesn't exist for this API key (e.g. it belongs to
// a different Stripe account, or to test mode when we're live).
export const isMissing = (err) => err instanceof PaymentError && (err.status === 404 || err.status === 403 || /no such/i.test(err.message));

async function stripe(method, pathname, params, { idempotencyKey } = {}) {
  const body = params ? new URLSearchParams(params).toString() : undefined;
  const headers = {
    Authorization: `Bearer ${STRIPE_KEY}`,
    "Content-Type": "application/x-www-form-urlencoded",
  };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const res = await fetch(`${STRIPE_API}/v1/${pathname}`, { method, headers, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new PaymentError(data.error?.message || `Stripe error ${res.status}`, res.status);
  return data;
}

// Stripe API v2 (JSON bodies, pinned version). New Connect platforms must create
// and onboard connected accounts with Accounts v2; charges and transfers stay on v1.
const STRIPE_V2_VERSION = process.env.STRIPE_V2_VERSION || "2026-11-18.endive";
async function stripeV2(method, pathname, json) {
  const headers = { Authorization: `Bearer ${STRIPE_KEY}`, "Stripe-Version": STRIPE_V2_VERSION };
  if (json) headers["Content-Type"] = "application/json";
  const res = await fetch(`${STRIPE_API}/v2/${pathname}`, { method, headers, body: json ? JSON.stringify(json) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new PaymentError(data.error?.message || data.error?.code || `Stripe error ${res.status}`, res.status);
  return data;
}

// Which Stripe account (and mode) the keys belong to, e.g. "acct_123:test". Connected
// accounts and charges only exist under the account that created them.
let platformKeyCache = null;
export async function platformKey() {
  if (!platformKeyCache) {
    const a = await stripe("GET", "account");
    platformKeyCache = `${a.id}:${testMode ? "test" : "live"}`;
  }
  return platformKeyCache;
}
export async function intentExists(intentId) {
  try { await stripe("GET", `payment_intents/${encodeURIComponent(intentId)}`); return true; }
  catch (err) { if (isMissing(err)) return false; throw err; }
}

// ---------- Stripe: charging backers ----------
// "Separate charges and transfers": the backer pays FundFast AI's Stripe account.
// The money is held there until the campaign ends, then transferred to the
// creator's connected account (see payouts.js).

export async function createIntent({ amountCents, projectId, email }) {
  const pi = await stripe("POST", "payment_intents", {
    amount: String(amountCents),
    currency: CURRENCY,
    // No payment_method_types: Stripe now takes payment methods from the Dashboard
    // settings. The browser confirms with a card (confirmCardPayment).
    receipt_email: email,
    transfer_group: `project_${projectId}`,
    "metadata[project_id]": String(projectId),
  });
  return { intentId: pi.id, clientSecret: pi.client_secret };
}

export async function verifyIntent({ intentId, amountCents, projectId }) {
  const pi = await stripe("GET", `payment_intents/${encodeURIComponent(intentId)}?expand[]=latest_charge.balance_transaction`);
  if (pi.status !== "succeeded") throw new PaymentError("Payment has not completed.");
  // kind is only set on non-pledge payments (e.g. the marketing fee), which must
  // never be recorded as a pledge.
  if (pi.amount !== amountCents || pi.currency !== CURRENCY || pi.metadata?.project_id !== String(projectId) || pi.metadata?.kind) {
    throw new PaymentError("Payment does not match this pledge.");
  }
  const charge = pi.latest_charge || {};
  const card = charge.payment_method_details?.card || {};
  const bt = charge.balance_transaction;
  return {
    ref: pi.id, chargeId: charge.id || null,
    brand: card.brand || "card", last4: card.last4 || "", funding: card.funding || "unknown",
    // Stripe's processing fee, when the balance is in the same currency.
    feeCents: bt && typeof bt === "object" && bt.currency === CURRENCY ? bt.fee : null,
  };
}

// ---------- Stripe: creator fees (paid to FundFast AI, never transferred) ----------

export async function createFeeIntent({ amountCents, projectId, userId, email, kind, description }) {
  const pi = await stripe("POST", "payment_intents", {
    amount: String(amountCents),
    currency: CURRENCY,
    receipt_email: email,
    description,
    "metadata[kind]": kind,
    "metadata[project_id]": String(projectId),
    "metadata[user_id]": String(userId),
  });
  return { intentId: pi.id, clientSecret: pi.client_secret };
}

export async function verifyFeeIntent({ intentId, amountCents, projectId, userId, kind }) {
  const pi = await stripe("GET", `payment_intents/${encodeURIComponent(intentId)}?expand[]=latest_charge`);
  if (pi.status !== "succeeded") throw new PaymentError("Payment has not completed.");
  const m = pi.metadata || {};
  if (pi.amount !== amountCents || pi.currency !== CURRENCY || m.kind !== kind || m.project_id !== String(projectId) || m.user_id !== String(userId)) {
    throw new PaymentError("Payment does not match this purchase.");
  }
  const card = pi.latest_charge?.payment_method_details?.card || {};
  return { ref: pi.id, brand: card.brand || "card", last4: card.last4 || "" };
}

// Stripe's fee for a charge, for pledges where it wasn't known at payment time.
export async function chargeFee(chargeId) {
  const ch = await stripe("GET", `charges/${encodeURIComponent(chargeId)}?expand[]=balance_transaction`);
  const bt = ch.balance_transaction;
  if (!bt || typeof bt !== "object") throw new PaymentError("Stripe hasn't settled this charge yet.");
  if (bt.currency !== CURRENCY) throw new PaymentError(`Charge settled in ${bt.currency.toUpperCase()}, expected ${CURRENCY.toUpperCase()}.`);
  return bt.fee;
}

// Charge id and fee for a PaymentIntent (pledges recorded before charge ids were stored).
export async function intentCharge(intentId) {
  const pi = await stripe("GET", `payment_intents/${encodeURIComponent(intentId)}?expand[]=latest_charge.balance_transaction`);
  const ch = pi.latest_charge;
  if (!ch || typeof ch !== "object") throw new PaymentError("No charge found for this payment.");
  const bt = ch.balance_transaction;
  return { chargeId: ch.id, feeCents: bt && typeof bt === "object" && bt.currency === CURRENCY ? bt.fee : null };
}

// ---------- Stripe Connect: paying creators ----------

// Creators get an Accounts v2 "recipient" account: it can receive transfers from
// FundFast AI, has the Express dashboard, and FundFast AI collects fees and is
// liable for losses (Stripe requires both for Express).
export async function createConnectedAccount({ email, userId }) {
  const acct = await stripeV2("POST", "core/accounts", {
    contact_email: email,
    identity: { country: PAYOUT_COUNTRY },
    dashboard: "express",
    defaults: { responsibilities: { fees_collector: "application", losses_collector: "application" } },
    configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
    metadata: { user_id: String(userId) },
  });
  return acct.id;
}

// One-time link to Stripe's hosted onboarding (identity + bank account).
export async function onboardingLink(accountId, { returnUrl, refreshUrl }) {
  const link = await stripeV2("POST", "core/account_links", {
    account: accountId,
    use_case: {
      type: "account_onboarding",
      account_onboarding: { return_url: returnUrl, refresh_url: refreshUrl },
    },
  });
  return link.url;
}

export async function accountStatus(accountId) {
  const a = await stripeV2("GET", `core/accounts/${encodeURIComponent(accountId)}?include[0]=configuration.recipient&include[1]=requirements`);
  const transfers = a.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers || {};
  const active = transfers.status === "active";
  // Things the creator still has to provide (not ones waiting on Stripe's review).
  const due = (a.requirements?.entries || []).filter((e) =>
    e.awaiting_action_from !== "stripe" && ["currently_due", "past_due"].includes(e.minimum_deadline?.status));
  return {
    detailsSubmitted: active || due.length === 0,
    payoutsEnabled: active,
    transfersActive: active,
    ready: active,
    requirementsDue: [...new Set(due.map((e) => e.description || e.reference?.resource || "item"))],
    disabledReason: active ? null : transfers.status_details?.[0]?.code || transfers.status || null,
  };
}

// Link to the creator's Stripe Express dashboard (payout history, bank details).
export async function dashboardLink(accountId) {
  const l = await stripe("POST", `accounts/${encodeURIComponent(accountId)}/login_links`);
  return l.url;
}

// Send one pledge's net amount to the creator. source_transaction ties the
// transfer to the backer's charge, so it goes through even while those funds
// are still pending in FundFast's balance. The idempotency key makes retries safe.
export async function transferToCreator({ pledgeId, amountCents, accountId, chargeId, projectId }) {
  const tr = await stripe("POST", "transfers", {
    amount: String(amountCents),
    currency: CURRENCY,
    destination: accountId,
    source_transaction: chargeId,
    transfer_group: `project_${projectId}`,
    "metadata[pledge_id]": String(pledgeId),
    "metadata[project_id]": String(projectId),
  }, { idempotencyKey: `qf_transfer_pledge_${pledgeId}` });
  return tr.id;
}

// ---------- Demo ----------

function luhnValid(num) {
  let sum = 0;
  for (let i = 0; i < num.length; i++) {
    let d = Number(num[num.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

function cardBrand(num) {
  if (/^4/.test(num)) return "visa";
  if (/^(5[1-5]|2[2-7])/.test(num)) return "mastercard";
  if (/^3[47]/.test(num)) return "amex";
  if (/^6(011|5)/.test(num)) return "discover";
  return "card";
}

export function chargeDemoCard({ number, expMonth, expYear, cvc, funding }) {
  const num = String(number || "").replace(/\D/g, "");
  if (num.length < 13 || num.length > 19 || !luhnValid(num)) throw new PaymentError("Card number is not valid.");
  const month = Number(expMonth), year = Number(expYear) < 100 ? 2000 + Number(expYear) : Number(expYear);
  const now = new Date();
  if (!(month >= 1 && month <= 12) || year < now.getFullYear() || (year === now.getFullYear() && month < now.getMonth() + 1)) {
    throw new PaymentError("Card has expired or the expiry date is invalid.");
  }
  if (!/^\d{3,4}$/.test(String(cvc || ""))) throw new PaymentError("Security code (CVC) is invalid.");
  if (!["credit", "debit"].includes(funding)) throw new PaymentError("Choose credit or debit card.");
  if (num === "4000000000000002") throw new PaymentError("Your card was declined.");
  return {
    ref: `demo_ch_${crypto.randomBytes(8).toString("hex")}`,
    brand: cardBrand(num),
    last4: num.slice(-4),
    funding,
  };
}

export function demoTransfer() {
  return `demo_tr_${crypto.randomBytes(8).toString("hex")}`;
}

// ---------- Refunds (both providers) ----------

export async function refund(pledge) {
  if (pledge.provider === "stripe_other") {
    throw new PaymentError("This pledge was paid through a previous Stripe account. Refund it from that account's Stripe dashboard.");
  }
  if (pledge.provider === "stripe") {
    const r = await stripe("POST", "refunds", { payment_intent: pledge.provider_ref });
    return r.id;
  }
  return `demo_re_${crypto.randomBytes(8).toString("hex")}`;
}
