// Creator payout bank selection + verification.
//
// Verification has three steps:
//   1. The routing number passes the ABA checksum.
//   2. The routing number is checked against the selected bank's known routing numbers.
//   3. Ownership: two micro-deposits (1-99 cents) are sent and the creator must enter
//      both amounts. Three wrong attempts locks the account record.
//
// In demo mode the deposit amounts are revealed in a simulated bank statement so the
// flow can be tested end to end. In production, replace sendMicroDeposits() with your
// payout provider (e.g. Stripe Connect external accounts or Plaid Auth).
import crypto from "node:crypto";
import { db } from "./db.js";

export const BANKS = [
  { id: "chase", name: "JPMorgan Chase", routing: ["021000021", "322271627", "044000037"] },
  { id: "bofa", name: "Bank of America", routing: ["026009593", "121000358", "011000138"] },
  { id: "wells", name: "Wells Fargo", routing: ["121000248", "102000076"] },
  { id: "citi", name: "Citibank", routing: ["021000089", "322271724"] },
  { id: "usbank", name: "U.S. Bank", routing: ["091000022", "123000220"] },
  { id: "pnc", name: "PNC Bank", routing: ["043000096", "031000053"] },
  { id: "capone", name: "Capital One", routing: ["056073502", "051405515"] },
  { id: "td", name: "TD Bank", routing: ["031101266", "011103093"] },
  { id: "truist", name: "Truist", routing: ["061000104", "053101121"] },
  { id: "ally", name: "Ally Bank", routing: ["124003116"] },
  { id: "other", name: "Other bank / credit union", routing: [] },
];

export const MAX_ATTEMPTS = 3;

export function abaChecksumValid(routing) {
  if (!/^\d{9}$/.test(routing)) return false;
  const d = routing.split("").map(Number);
  const sum = 3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8]);
  return sum % 10 === 0;
}

function randomCents() {
  return 1 + crypto.randomInt(99);
}

export function addBankAccount(userId, { bankId, holderName, routingNumber, accountNumber, accountType }) {
  const bank = BANKS.find((b) => b.id === bankId);
  const routing = String(routingNumber || "").replace(/\D/g, "");
  const account = String(accountNumber || "").replace(/\D/g, "");
  const errors = [];
  if (!bank) errors.push("Select your bank.");
  if (!holderName || holderName.trim().length < 2) errors.push("Enter the account holder's name.");
  if (!abaChecksumValid(routing)) errors.push("Routing number is not a valid 9-digit ABA routing number.");
  if (account.length < 4 || account.length > 17) errors.push("Account number must be 4-17 digits.");
  if (!["checking", "savings"].includes(accountType)) errors.push("Choose checking or savings.");
  if (errors.length) return { errors };

  const routingMatchesBank = bank.id === "other" || bank.routing.includes(routing);
  if (!routingMatchesBank) {
    return { errors: [`Routing number ${routing} is not on file for ${bank.name}. Check it, or choose "Other bank / credit union".`] };
  }

  const [d1, d2] = [randomCents(), randomCents()];
  const result = db.prepare(`
    INSERT INTO bank_accounts (user_id, bank_id, bank_name, holder_name, routing_number, account_last4, account_type, deposit_1_cents, deposit_2_cents)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(userId, bank.id, bank.name, holderName.trim(), routing, account.slice(-4), accountType, d1, d2);
  return { id: Number(result.lastInsertRowid) };
}

export function confirmMicroDeposits(userId, accountId, amount1, amount2) {
  const acct = db.prepare("SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?").get(accountId, userId);
  if (!acct) return { error: "Bank account not found." };
  if (acct.status === "verified") return { ok: true };
  if (acct.status === "failed") return { error: "Too many wrong attempts. Add the account again." };

  const entered = [Math.round(Number(amount1) * 100), Math.round(Number(amount2) * 100)].sort((a, b) => a - b);
  const actual = [acct.deposit_1_cents, acct.deposit_2_cents].sort((a, b) => a - b);
  if (entered[0] === actual[0] && entered[1] === actual[1]) {
    db.prepare("UPDATE bank_accounts SET status = 'verified', verified_at = datetime('now') WHERE id = ?").run(acct.id);
    return { ok: true };
  }
  const attempts = acct.attempts + 1;
  const status = attempts >= MAX_ATTEMPTS ? "failed" : "pending";
  db.prepare("UPDATE bank_accounts SET attempts = ?, status = ? WHERE id = ?").run(attempts, status, acct.id);
  return { error: status === "failed" ? "Amounts did not match. Verification failed; add the account again." : `Amounts did not match. ${MAX_ATTEMPTS - attempts} attempt(s) left.` };
}

export function publicBankAccount(a, { demo }) {
  return {
    id: a.id,
    bankName: a.bank_name,
    holderName: a.holder_name,
    routingNumber: a.routing_number,
    last4: a.account_last4,
    accountType: a.account_type,
    status: a.status,
    attemptsLeft: MAX_ATTEMPTS - a.attempts,
    // Simulated bank statement - only in demo mode, only while pending.
    demoStatement: demo && a.status === "pending"
      ? [`QUICKFUND AI VERIFY  +$${(a.deposit_1_cents / 100).toFixed(2)}`, `QUICKFUND AI VERIFY  +$${(a.deposit_2_cents / 100).toFixed(2)}`]
      : undefined,
  };
}
