// Card payments. Two providers:
//  - "stripe": real card processing when STRIPE_SECRET_KEY + STRIPE_PUBLISHABLE_KEY are set.
//    Card numbers never touch this server: the browser confirms the PaymentIntent with
//    Stripe.js (which also handles 3-D Secure), then the server re-reads the intent
//    from Stripe to confirm it succeeded before recording the pledge.
//  - "demo": no money moves. Validates the card format locally and stores only brand
//    and last 4 digits. For development and demos only.
import crypto from "node:crypto";

const STRIPE_KEY = process.env.STRIPE_SECRET_KEY;
export const provider = STRIPE_KEY && process.env.STRIPE_PUBLISHABLE_KEY ? "stripe" : "demo";
export const publishableKey = provider === "stripe" ? process.env.STRIPE_PUBLISHABLE_KEY : null;

export class PaymentError extends Error {}

async function stripe(method, pathname, params) {
  const body = params ? new URLSearchParams(params).toString() : undefined;
  const res = await fetch(`https://api.stripe.com/v1/${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${STRIPE_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const data = await res.json();
  if (!res.ok) throw new PaymentError(data.error?.message || `Stripe error ${res.status}`);
  return data;
}

// ---------- Stripe ----------

export async function createIntent({ amountCents, projectId, email }) {
  const pi = await stripe("POST", "payment_intents", {
    amount: String(amountCents),
    currency: "usd",
    "payment_method_types[]": "card",
    receipt_email: email,
    "metadata[project_id]": String(projectId),
  });
  return { intentId: pi.id, clientSecret: pi.client_secret };
}

export async function verifyIntent({ intentId, amountCents, projectId }) {
  const pi = await stripe("GET", `payment_intents/${encodeURIComponent(intentId)}?expand[]=latest_charge`);
  if (pi.status !== "succeeded") throw new PaymentError("Payment has not completed.");
  if (pi.amount !== amountCents || pi.metadata?.project_id !== String(projectId)) {
    throw new PaymentError("Payment does not match this pledge.");
  }
  const card = pi.latest_charge?.payment_method_details?.card || {};
  return { ref: pi.id, brand: card.brand || "card", last4: card.last4 || "", funding: card.funding || "unknown" };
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

// ---------- Refunds (both providers) ----------

export async function refund(pledge) {
  if (pledge.provider === "stripe") {
    const r = await stripe("POST", "refunds", { payment_intent: pledge.provider_ref });
    return r.id;
  }
  return `demo_re_${crypto.randomBytes(8).toString("hex")}`;
}
