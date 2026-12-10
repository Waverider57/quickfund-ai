// SQLite storage using Node's built-in driver (node:sqlite, Node 22.13+).
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

const DATA_DIR = process.env.DATA_DIR || path.resolve("data");
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, "quickfund.db"));
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

-- Only a SHA-256 of each reset token is stored, so a leaked database can't be
-- used to reset passwords.
-- AI marketing packages a creator buys for a project (see marketingFee.js). Each
-- one runs the project's campaign for a set number of days.
CREATE TABLE IF NOT EXISTS marketing_purchases (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount_cents INTEGER NOT NULL,
  days INTEGER NOT NULL,                       -- package length
  ad_budget_cents INTEGER NOT NULL,            -- most this package may spend on ads (never more than amount_cents)
  spent_cents INTEGER NOT NULL DEFAULT 0,      -- ad spend so far
  starts_at TEXT,                              -- set when the package starts running
  ends_at TEXT,
  reminder_sent INTEGER NOT NULL DEFAULT 0,    -- "ends in 3 days" email sent
  ended_notice_sent INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL,
  provider TEXT NOT NULL,                      -- stripe | demo
  provider_ref TEXT NOT NULL UNIQUE,           -- PaymentIntent id (or demo charge id)
  card_brand TEXT,
  card_last4 TEXT,
  status TEXT NOT NULL DEFAULT 'paid',         -- paid | refunded | refund_elsewhere
  stripe_platform TEXT,
  refund_ref TEXT,
  refund_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  refunded_at TEXT
);

-- Passkeys (fingerprint / face / device PIN sign-in). id is the WebAuthn
-- credential id (base64url); public_key is the COSE public key.
CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT NOT NULL DEFAULT '[]',
  device_type TEXT,
  backed_up INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL DEFAULT 'This device',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bank_accounts (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bank_id TEXT NOT NULL,
  bank_name TEXT NOT NULL,
  holder_name TEXT NOT NULL,
  routing_number TEXT NOT NULL,
  account_last4 TEXT NOT NULL,
  account_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',      -- pending | verified | failed
  deposit_1_cents INTEGER,
  deposit_2_cents INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  provider TEXT NOT NULL DEFAULT 'demo',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  verified_at TEXT
);

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY,
  creator_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Other',
  description TEXT NOT NULL DEFAULT '',
  story TEXT NOT NULL DEFAULT '',
  budget_items TEXT NOT NULL DEFAULT '[]',     -- JSON [{item, amount}]
  budget_notes TEXT NOT NULL DEFAULT '',
  goal_cents INTEGER NOT NULL DEFAULT 0,
  duration_days INTEGER NOT NULL DEFAULT 30,
  launch_date TEXT,                            -- YYYY-MM-DD
  start_at TEXT,                               -- actual go-live timestamp
  end_at TEXT,
  status TEXT NOT NULL DEFAULT 'draft',        -- draft | in_review | needs_changes | scheduled | live | ended | deleted
  video_path TEXT,
  photos TEXT NOT NULL DEFAULT '[]',           -- JSON [path]
  bank_account_id INTEGER REFERENCES bank_accounts(id),
  review TEXT,                                 -- JSON from AI review
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS pledges (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  backer_id INTEGER REFERENCES users(id),
  backer_name TEXT NOT NULL,
  backer_email TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  is_creator INTEGER NOT NULL DEFAULT 0,
  anonymous INTEGER NOT NULL DEFAULT 0,
  message TEXT,
  card_brand TEXT,
  card_last4 TEXT,
  card_funding TEXT,                           -- credit | debit
  provider TEXT NOT NULL,
  provider_ref TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'succeeded',    -- succeeded | refunded | refund_elsewhere (paid via a previous Stripe account)
  refund_ref TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  refunded_at TEXT
);

CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'project',        -- project | platform
  project_id INTEGER UNIQUE REFERENCES projects(id),  -- set when kind = 'project'
  audience TEXT,                               -- creators | backers when kind = 'platform'
  conversion_value_cents INTEGER,              -- platform only: estimated value of one sign-up
  status TEXT NOT NULL DEFAULT 'running',      -- running | paused | stopped
  daily_budget_cents INTEGER NOT NULL,
  target_cpa_cents INTEGER NOT NULL,
  channels TEXT NOT NULL,                      -- JSON [channel]
  allocation TEXT NOT NULL DEFAULT '{}',       -- JSON {channel: share}
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS keywords (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  text TEXT NOT NULL,
  match_type TEXT NOT NULL,
  intent_score REAL NOT NULL,
  bid_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',       -- active | paused
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  conversions INTEGER NOT NULL DEFAULT 0,
  spend_cents INTEGER NOT NULL DEFAULT 0,
  UNIQUE (campaign_id, channel, text, match_type)
);

CREATE TABLE IF NOT EXISTS creatives (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  kind TEXT NOT NULL,                          -- headline | description | social_post | email | video_script
  content TEXT NOT NULL,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS channel_stats (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  period INTEGER NOT NULL,
  impressions INTEGER NOT NULL,
  clicks INTEGER NOT NULL,
  conversions INTEGER NOT NULL,
  spend_cents INTEGER NOT NULL,
  revenue_cents INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS agent_log (
  id INTEGER PRIMARY KEY,
  agent_name TEXT NOT NULL,
  campaign_id INTEGER,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// Migration: databases created before platform campaigns existed have
// campaigns.project_id NOT NULL and no kind/audience columns. Rebuild the table
// (SQLite can't drop NOT NULL in place), keeping ids so child rows still match.
if (!db.prepare("PRAGMA table_info(campaigns)").all().some((c) => c.name === "kind")) {
  db.exec(`
    PRAGMA foreign_keys = OFF;
    BEGIN;
    CREATE TABLE campaigns_new (
      id INTEGER PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT 'project',
      project_id INTEGER UNIQUE REFERENCES projects(id),
      audience TEXT,
      conversion_value_cents INTEGER,
      status TEXT NOT NULL DEFAULT 'running',
      daily_budget_cents INTEGER NOT NULL,
      target_cpa_cents INTEGER NOT NULL,
      channels TEXT NOT NULL,
      allocation TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT INTO campaigns_new (id, project_id, status, daily_budget_cents, target_cpa_cents, channels, allocation, created_at)
      SELECT id, project_id, status, daily_budget_cents, target_cpa_cents, channels, allocation, created_at FROM campaigns;
    DROP TABLE campaigns;
    ALTER TABLE campaigns_new RENAME TO campaigns;
    COMMIT;
    PRAGMA foreign_keys = ON;`);
}
// Additive migrations: columns added after the first release.
function addColumns(table, defs) {
  const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  for (const [name, type] of Object.entries(defs)) if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
}
addColumns("pledges", {
  backer_country: "TEXT",            // ISO country code, for creator reports
  backer_region: "TEXT",             // state/province code or free text
  currency: "TEXT",                  // charge currency (lowercase ISO)
  charge_id: "TEXT",                 // Stripe charge (source of the payout transfer)
  stripe_fee_cents: "INTEGER",       // Stripe's processing fee for this charge
  platform_fee_cents: "INTEGER",     // FundFast's fee, set at payout
  transfer_ref: "TEXT",              // payout transfer to the creator
  transfer_cents: "INTEGER",
  transferred_at: "TEXT",
  payout_error: "TEXT",              // last payout failure, shown to the creator
  stripe_platform: "TEXT",           // Stripe account + mode that took the payment (see syncStripePlatform)
});
addColumns("users", {
  stripe_account_id: "TEXT",         // creator's Stripe Connect Express account
  payouts_ready: "INTEGER NOT NULL DEFAULT 0",
  stripe_checked_at: "TEXT",
  stripe_platform: "TEXT",           // Stripe account + mode the connected account was created under
});
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS campaigns_platform_audience ON campaigns(audience) WHERE kind = 'platform'");

export const json = {
  parse(text, fallback) {
    try { return text == null ? fallback : JSON.parse(text); } catch { return fallback; }
  },
};

export function tx(fn) {
  db.exec("BEGIN");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
