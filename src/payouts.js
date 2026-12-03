// Paying creators. Model: "keep what you raise". Backers are charged when they
// pledge; the money is held in Quikfund AI's Stripe balance while the campaign
// runs (so deleting a project can still refund everyone), and when the campaign
// ends each pledge is transferred to the creator's Stripe Connect account:
//
//   creator receives = pledge − Stripe's processing fee − Quikfund's fee (PLATFORM_FEE_PERCENT)
//
// Stripe then pays the creator's bank on their payout schedule.
import { db } from "./db.js";
import * as payments from "./payments.js";

const RECHECK_MS = 10 * 60 * 1000; // how often to re-ask Stripe whether a creator's account is ready

export function splitPledge(amountCents, stripeFeeCents, feePercent = payments.PLATFORM_FEE_PERCENT) {
  const platformFee = Math.round((amountCents * feePercent) / 100);
  const net = Math.max(0, amountCents - (stripeFeeCents || 0) - platformFee);
  return { platformFeeCents: platformFee, netCents: net };
}

// Ask Stripe for the creator's account status and store whether payouts can be made.
export async function refreshCreatorAccount(userId) {
  const u = db.prepare("SELECT id, stripe_account_id FROM users WHERE id = ?").get(userId);
  if (!u?.stripe_account_id) return null;
  const status = await payments.accountStatus(u.stripe_account_id);
  db.prepare("UPDATE users SET payouts_ready = ?, stripe_checked_at = datetime('now') WHERE id = ?").run(status.ready ? 1 : 0, u.id);
  return status;
}

// Whether this creator can be paid right now (Stripe mode: connected account ready;
// demo mode: the project's demo bank account is verified).
async function creatorReady(project) {
  if (payments.provider === "demo") {
    const bank = project.bank_account_id && db.prepare("SELECT status FROM bank_accounts WHERE id = ?").get(project.bank_account_id);
    return { ready: bank?.status === "verified", reason: "The project's payout bank account isn't verified." };
  }
  const u = db.prepare("SELECT id, stripe_account_id, payouts_ready, stripe_checked_at FROM users WHERE id = ?").get(project.creator_id);
  if (!u?.stripe_account_id) return { ready: false, reason: "Set up payouts with Stripe to receive your funds." };
  if (!u.payouts_ready) {
    const checked = u.stripe_checked_at ? Date.parse(u.stripe_checked_at.replace(" ", "T") + "Z") : 0;
    if (Date.now() - checked > RECHECK_MS) {
      try { if ((await refreshCreatorAccount(u.id))?.ready) return { ready: true, accountId: u.stripe_account_id }; } catch { /* retry later */ }
    }
    return { ready: false, reason: "Finish your Stripe payout setup to receive your funds." };
  }
  return { ready: true, accountId: u.stripe_account_id };
}

let running = false;

// Transfer every unpaid pledge on ended projects. Safe to call repeatedly: each
// transfer has an idempotency key, and paid pledges are skipped.
export async function processPayouts() {
  if (running) return { skipped: true };
  running = true;
  const done = { transferred: 0, failed: 0, waiting: 0 };
  try {
    const projects = db.prepare(`SELECT DISTINCT p.* FROM projects p JOIN pledges pl ON pl.project_id = p.id
      WHERE p.status = 'ended' AND pl.status = 'succeeded' AND pl.transfer_ref IS NULL AND pl.provider = ?`).all(payments.provider);
    for (const project of projects) {
      const who = await creatorReady(project);
      const pledges = db.prepare("SELECT * FROM pledges WHERE project_id = ? AND status = 'succeeded' AND transfer_ref IS NULL AND provider = ?").all(project.id, payments.provider);
      if (!who.ready) {
        db.prepare("UPDATE pledges SET payout_error = ? WHERE project_id = ? AND status = 'succeeded' AND transfer_ref IS NULL").run(who.reason, project.id);
        done.waiting += pledges.length;
        continue;
      }
      for (const pl of pledges) {
        try {
          let { charge_id: chargeId, stripe_fee_cents: fee } = pl;
          if (payments.provider === "stripe" && (!chargeId || fee == null)) {
            if (!chargeId) {
              const c = await payments.intentCharge(pl.provider_ref);
              chargeId = c.chargeId; fee ??= c.feeCents;
            }
            fee ??= await payments.chargeFee(chargeId);
            db.prepare("UPDATE pledges SET charge_id = ?, stripe_fee_cents = ? WHERE id = ?").run(chargeId, fee, pl.id);
          }
          const { platformFeeCents, netCents } = splitPledge(pl.amount_cents, fee || 0);
          let ref = "none"; // pledge too small to cover fees: nothing to send
          if (netCents > 0) {
            ref = payments.provider === "stripe"
              ? await payments.transferToCreator({ pledgeId: pl.id, amountCents: netCents, accountId: who.accountId, chargeId, projectId: project.id })
              : payments.demoTransfer();
          }
          db.prepare(`UPDATE pledges SET transfer_ref = ?, transfer_cents = ?, platform_fee_cents = ?, transferred_at = datetime('now'), payout_error = NULL
            WHERE id = ? AND transfer_ref IS NULL`).run(ref, netCents, platformFeeCents, pl.id);
          done.transferred++;
        } catch (err) {
          db.prepare("UPDATE pledges SET payout_error = ? WHERE id = ?").run(String(err.message).slice(0, 300), pl.id);
          console.error(`Payout for pledge ${pl.id} failed: ${err.message}`);
          done.failed++;
        }
      }
    }
  } finally {
    running = false;
  }
  return done;
}

// What the creator sees on their dashboard.
export function payoutSummary(project) {
  const rows = db.prepare("SELECT * FROM pledges WHERE project_id = ? AND status = 'succeeded'").all(project.id);
  const real = rows.filter((r) => r.provider === payments.provider);
  const s = {
    currency: payments.CURRENCY, feePercent: payments.PLATFORM_FEE_PERCENT,
    grossCents: 0, stripeFeesCents: 0, stripeFeesKnown: true, platformFeeCents: 0, estimatedNetCents: 0,
    paidCents: 0, paidCount: 0, pendingCount: 0, lastError: null,
    otherModeCount: rows.length - real.length, // e.g. demo pledges left over after switching to Stripe
  };
  for (const r of real) {
    s.grossCents += r.amount_cents;
    if (r.stripe_fee_cents == null && r.provider === "stripe") s.stripeFeesKnown = false;
    const { platformFeeCents, netCents } = r.transfer_ref
      ? { platformFeeCents: r.platform_fee_cents ?? 0, netCents: r.transfer_cents ?? 0 }
      : splitPledge(r.amount_cents, r.stripe_fee_cents || 0);
    s.stripeFeesCents += r.stripe_fee_cents || 0;
    s.platformFeeCents += platformFeeCents;
    s.estimatedNetCents += netCents;
    if (r.transfer_ref) { s.paidCents += r.transfer_cents || 0; s.paidCount++; }
    else { s.pendingCount++; if (r.payout_error) s.lastError = r.payout_error; }
  }
  s.status = project.status === "live" || project.status === "scheduled" ? "held"
    : project.status !== "ended" ? "none"
    : s.pendingCount === 0 ? (s.paidCount ? "paid" : "none")
    : s.lastError ? "waiting" : "processing";
  return s;
}

export function projectHasPayouts(projectId) {
  return Boolean(db.prepare("SELECT 1 FROM pledges WHERE project_id = ? AND transfer_ref IS NOT NULL AND transfer_ref != 'none'").get(projectId));
}
