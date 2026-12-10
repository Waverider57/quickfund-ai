// AI marketing packages: a creator pays a fee and the project's marketing campaign
// runs for a set number of days. When a package ends the campaign stops; buying
// another package resumes it (keeping everything the agents have learned).
//
// Switched OFF unless MARKETING_FEE_ENABLED=1. It stays off until the agents place
// real ads: charging for simulated campaigns would mislead creators. While off,
// marketing works as before (free, simulation mode).
//
// Refunds: every paid package is refunded in full, automatically, if the AI review
// rejects the project or the creator deletes it before it launches. Once a project
// is live, packages aren't refunded.
//
// Updates to the creator: an email when a package starts, 3 days before it ends,
// and when it ends; the marketing tab shows the dates and days left.
import { db } from "./db.js";
import * as payments from "./payments.js";
import { sendEmail } from "./email.js";

export const FEE_KIND = "marketing_fee";
const REMINDER_DAYS = 3;
// Less than this left can't buy a meaningful ad click, so the budget counts as used up
// (otherwise a package with a few cents left would sit idle until its end date).
const USED_UP_MARGIN_CENTS = 100;
const usedUp = (p) => p.ad_budget_cents - p.spent_cents < USED_UP_MARGIN_CENTS;
export const enabled = () => process.env.MARKETING_FEE_ENABLED === "1";
const intEnv = (name, def, min, max) => {
  const n = Number(process.env[name] ?? def);
  return Number.isInteger(n) && n >= min && n <= max ? n : def;
};
// The creator chooses how much to pay for a package: at least the minimum (also
// the default shown), at most MAX_PACKAGE_CENTS.
export const feeCents = () => intEnv("MARKETING_FEE_CENTS", 25000, 100, 10_000_000);
export const MAX_PACKAGE_CENTS = 10_000_000;
export const packageDays = () => intEnv("MARKETING_PACKAGE_DAYS", 30, 1, 365);
// Share of what the creator pays that may go to ad spend. The rest covers card
// processing, AI costs and FundFast's margin, so spending can never exceed what
// the creator paid.
export const adSpendPercent = () => intEnv("MARKETING_AD_SPEND_PERCENT", 80, 1, 100);
export const adBudgetFor = (amountCents) => Math.min(amountCents, Math.floor(amountCents * adSpendPercent() / 100));
export const adBudgetCents = () => adBudgetFor(feeCents());

// Checks a creator-chosen package amount (in cents). Returns an error message or null.
export function amountError(amountCents) {
  if (!Number.isInteger(amountCents) || amountCents < feeCents() || amountCents > MAX_PACKAGE_CENTS) {
    return `Choose an amount from ${dollars(feeCents())} to ${dollars(MAX_PACKAGE_CENTS)}.`;
  }
  return null;
}

const nowIso = () => new Date().toISOString();
const siteBase = () => (process.env.BASE_URL || "https://fundfastai.ca").replace(/\/$/, "");
const fmtDate = (iso) => new Date(iso).toLocaleDateString("en-CA", { month: "long", day: "numeric", year: "numeric", timeZone: "America/Edmonton" });
const dollars = (cents) => `$${(cents / 100).toFixed(2)} ${payments.CURRENCY.toUpperCase()}`;

// A paid package that hasn't started yet, or is running now.
const currentPackage = (projectId) => db.prepare(`SELECT * FROM marketing_purchases
  WHERE project_id = ? AND status = 'paid' AND (ends_at IS NULL OR ends_at > ?) ORDER BY id LIMIT 1`).get(projectId, nowIso());

// Marketing is unlocked when the fee is off, or a package is waiting or running.
export const unlocked = (projectId) => !enabled() || Boolean(currentPackage(projectId));

const PURCHASABLE = ["draft", "needs_changes", "scheduled", "live"];
export function canBuy(project) {
  if (!enabled()) return "AI marketing packages aren't available yet.";
  if (!PURCHASABLE.includes(project.status)) return "Marketing packages can't be bought for this project now.";
  if (currentPackage(project.id)) return "This project already has a marketing package. You can buy another when it ends.";
  return null;
}

const view = (r) => r && {
  status: r.status, amountCents: r.amount_cents, days: r.days,
  adBudgetCents: r.ad_budget_cents, spentCents: r.spent_cents,
  budgetUsedUp: usedUp(r),
  card: r.card_last4 ? `${r.card_brand} •••• ${r.card_last4}` : null,
  paidAt: r.created_at, startsAt: r.starts_at, endsAt: r.ends_at,
  refundedAt: r.refunded_at, refundReason: r.refund_reason,
};

export function status(project) {
  const cur = currentPackage(project.id);
  const history = db.prepare("SELECT * FROM marketing_purchases WHERE project_id = ? ORDER BY id DESC").all(project.id);
  return {
    enabled: enabled(),
    feeCents: feeCents(),
    maxCents: MAX_PACKAGE_CENTS,
    adSpendPercent: adSpendPercent(),
    packageDays: packageDays(),
    adBudgetCents: adBudgetCents(),
    currency: payments.CURRENCY,
    unlocked: unlocked(project.id),
    canBuy: !canBuy(project),
    current: view(cur),
    lastEnded: view(history.find((r) => r.status === "paid" && r.ends_at && r.ends_at <= nowIso())),
    packagesBought: history.filter((r) => r.status === "paid").length,
    history: history.map(view),
  };
}

export function recordPurchase({ project, userId, amountCents, charge, stripePlatform }) {
  const why = canBuy(project) || amountError(amountCents);
  if (why) throw new Error(why);
  db.prepare(`INSERT INTO marketing_purchases (project_id, user_id, amount_cents, days, ad_budget_cents, currency, provider, provider_ref, card_brand, card_last4, stripe_platform)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(project.id, userId, amountCents, packageDays(), adBudgetFor(amountCents), payments.CURRENCY, payments.provider, charge.ref, charge.brand, charge.last4, stripePlatform);
  // A campaign that stopped because its last package ended picks up again.
  if (project.status === "live") db.prepare("UPDATE campaigns SET status = 'running' WHERE project_id = ? AND status = 'stopped'").run(project.id);
}

// Refunds every paid package on this project (only used before launch, when none
// has started). Returns the refunded total in cents. Throws if Stripe refuses, so
// the caller can stop before changing anything else.
export async function refundAll(projectId, reason) {
  let total = 0;
  for (const p of db.prepare("SELECT * FROM marketing_purchases WHERE project_id = ? AND status = 'paid'").all(projectId)) {
    // Paid through a different Stripe account (keys changed): these keys can't refund it.
    if (p.provider === "stripe" && p.stripe_platform && p.stripe_platform !== await payments.platformKey()) {
      db.prepare("UPDATE marketing_purchases SET status = 'refund_elsewhere', refund_reason = ? WHERE id = ?").run(reason, p.id);
      console.warn(`[marketing] Package ${p.id} was paid through a previous Stripe account; refund it there (${reason}).`);
      continue;
    }
    const ref = await payments.refund({ provider: p.provider, provider_ref: p.provider_ref });
    db.prepare("UPDATE marketing_purchases SET status = 'refunded', refund_ref = ?, refund_reason = ?, refunded_at = datetime('now') WHERE id = ?").run(ref, reason, p.id);
    total += p.amount_cents;
  }
  return total;
}

// A package's ad budget spread evenly over its days (at least 1 cent).
const packageDaily = (p) => Math.max(1, Math.floor(p.ad_budget_cents / p.days));
// Daily budget for a project campaign: from its current package, or the minimum package.
export const dailyBudgetCents = (projectId) => {
  const p = projectId && currentPackage(projectId);
  return p ? packageDaily(p) : Math.max(1, Math.floor(adBudgetCents() / packageDays()));
};

// Spending limit for one ad cycle of a project campaign.
//   null                      no limit applies (fee switched off)
//   { purchaseId: null }      no package is running: don't spend anything
//   { purchaseId, remainingCents }
// A cycle's channel budgets must add up to no more than remainingCents.
export function cycleLimit(projectId) {
  if (!enabled()) return null;
  const p = db.prepare(`SELECT * FROM marketing_purchases WHERE project_id = ? AND status = 'paid'
    AND starts_at IS NOT NULL AND ends_at > ? ORDER BY id LIMIT 1`).get(projectId, nowIso());
  if (!p) return { purchaseId: null, remainingCents: 0 };
  return { purchaseId: p.id, remainingCents: usedUp(p) ? 0 : p.ad_budget_cents - p.spent_cents };
}

export function addSpend(purchaseId, cents) {
  if (purchaseId && cents > 0) db.prepare("UPDATE marketing_purchases SET spent_cents = spent_cents + ? WHERE id = ?").run(cents, purchaseId);
}

// The budget is used up before the days are: end the package now (tickPackages
// stops the campaign and tells the creator).
export function endPackageNow(purchaseId) {
  db.prepare("UPDATE marketing_purchases SET ends_at = ? WHERE id = ? AND ends_at > ?").run(nowIso(), purchaseId, nowIso());
  tickPackages();
}

function notify(purchase, subject, lines) {
  const u = db.prepare("SELECT u.name, u.email, p.title FROM users u JOIN projects p ON p.id = ? WHERE u.id = ?").get(purchase.project_id, purchase.user_id);
  if (!u) return;
  const link = `${siteBase()}/#/manage/${purchase.project_id}/marketing`;
  sendEmail({
    to: u.email,
    subject: `${subject}: ${u.title || "your project"}`,
    text: `Hi ${u.name},\n\n${lines.join("\n\n")}\n\nSee your campaign: ${link}\n\nFundFast AI`,
  }).catch((err) => console.error("[marketing] Email failed:", err.message));
}

// Runs every minute: starts packages, sends reminders, ends packages.
export function tickPackages() {
  const now = nowIso();

  // Start: the project is live and its campaign is running.
  for (const p of db.prepare(`SELECT m.* FROM marketing_purchases m
      JOIN projects pr ON pr.id = m.project_id JOIN campaigns c ON c.project_id = m.project_id
      WHERE m.status = 'paid' AND m.starts_at IS NULL AND pr.status = 'live' AND c.status = 'running'`).all()) {
    // Only one package runs at a time.
    if (db.prepare("SELECT 1 FROM marketing_purchases WHERE project_id = ? AND status = 'paid' AND starts_at IS NOT NULL AND ends_at > ?").get(p.project_id, now)) continue;
    const ends = new Date(Date.now() + p.days * 864e5).toISOString();
    db.prepare("UPDATE marketing_purchases SET starts_at = ?, ends_at = ? WHERE id = ?").run(now, ends, p.id);
    // Spread this package's ad budget evenly over its days.
    db.prepare("UPDATE campaigns SET daily_budget_cents = ? WHERE project_id = ?").run(packageDaily(p), p.project_id);
    notify(p, "Your AI marketing has started", [
      `Your ${p.days}-day AI marketing package is now running, with an ad budget of up to ${dollars(p.ad_budget_cents)}. It will never spend more than that.`,
      `It ends on ${fmtDate(ends)}. We'll remind you ${REMINDER_DAYS} days before.`,
    ]);
  }

  // Reminder a few days before the end.
  const soon = new Date(Date.now() + REMINDER_DAYS * 864e5).toISOString();
  for (const p of db.prepare("SELECT * FROM marketing_purchases WHERE status = 'paid' AND reminder_sent = 0 AND ends_at > ? AND ends_at <= ?").all(now, soon)) {
    db.prepare("UPDATE marketing_purchases SET reminder_sent = 1 WHERE id = ?").run(p.id);
    notify(p, "Your AI marketing ends soon", [
      `Your AI marketing package ends on ${fmtDate(p.ends_at)}.`,
      `To keep your campaign running, buy another package (you choose the amount, from ${dollars(feeCents())}, for ${packageDays()} days) from your project's Marketing tab after it ends.`,
    ]);
  }

  // End: stop the campaign unless another package is waiting to start.
  for (const p of db.prepare("SELECT * FROM marketing_purchases WHERE status = 'paid' AND ended_notice_sent = 0 AND ends_at <= ?").all(now)) {
    db.prepare("UPDATE marketing_purchases SET ended_notice_sent = 1 WHERE id = ?").run(p.id);
    const next = currentPackage(p.project_id);
    if (!next) db.prepare("UPDATE campaigns SET status = 'stopped' WHERE project_id = ? AND status IN ('running', 'paused')").run(p.project_id);
    const live = db.prepare("SELECT status FROM projects WHERE id = ?").get(p.project_id)?.status === "live";
    const spentAll = usedUp(p);
    notify(p, "Your AI marketing has ended", [
      spentAll
        ? `Your AI marketing package has spent its full ad budget of ${dollars(p.ad_budget_cents)}, so the campaign has stopped. It never spends more than your package includes.`
        : `Your AI marketing package ended on ${fmtDate(p.ends_at)}, and the campaign has stopped. It spent ${dollars(p.spent_cents)} of its ${dollars(p.ad_budget_cents)} ad budget.`,
      live && !next ? `Your project is still live. To start marketing again, buy another package (you choose the amount, from ${dollars(feeCents())}, for ${packageDays()} days) from the Marketing tab. Your campaign picks up where it left off.` : "",
    ].filter(Boolean));
  }
}
