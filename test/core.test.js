import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qf-test-"));
const { displayedGoalCents } = await import("../src/goal.js");
const { abaChecksumValid, BANKS } = await import("../src/banks.js");
const { chargeDemoCard, PaymentError } = await import("../src/payments.js");
const { expandKeywords } = await import("../src/marketing/keywords.js");
const { optimizeBid, allocateBudget } = await import("../src/marketing/optimizer.js");
const { ruleChecks } = await import("../src/ai.js");

test("projected goal starts low and rises to the full goal by the end", () => {
  const start = Date.parse("2026-01-01T00:00:00Z");
  const end = start + 30 * 864e5;
  const p = { goal_cents: 1_000_000, start_at: new Date(start).toISOString(), end_at: new Date(end).toISOString() };
  const day1 = displayedGoalCents(p, 0, start + 864e5);
  const mid = displayedGoalCents(p, 0, start + 15 * 864e5);
  const last = displayedGoalCents(p, 0, end);
  assert.ok(day1 < 450_000, `day1 ${day1}`);
  assert.ok(mid > day1 && mid < last);
  assert.equal(last, 1_000_000);
});

test("projected goal stays ahead of the amount raised and never exceeds the real goal", () => {
  const now = Date.now();
  const p = { goal_cents: 1_000_000, start_at: new Date(now).toISOString(), end_at: new Date(now + 30 * 864e5).toISOString() };
  const shown = displayedGoalCents(p, 600_000, now);
  assert.ok(shown >= 750_000 && shown <= 1_000_000);
  assert.equal(displayedGoalCents(p, 1_200_000, now), 1_000_000);
});

test("every built-in bank routing number passes the ABA checksum", () => {
  for (const b of BANKS) for (const r of b.routing) assert.ok(abaChecksumValid(r), `${b.name} ${r}`);
  assert.equal(abaChecksumValid("123456789"), false);
});

test("demo card validation", () => {
  const ok = chargeDemoCard({ number: "4242 4242 4242 4242", expMonth: "12", expYear: "40", cvc: "123", funding: "debit" });
  assert.equal(ok.brand, "visa");
  assert.equal(ok.last4, "4242");
  assert.equal(ok.funding, "debit");
  assert.throws(() => chargeDemoCard({ number: "4242424242424241", expMonth: 12, expYear: 40, cvc: "123", funding: "credit" }), PaymentError);
  assert.throws(() => chargeDemoCard({ number: "4000000000000002", expMonth: 12, expYear: 40, cvc: "123", funding: "credit" }), /declined/);
  assert.throws(() => chargeDemoCard({ number: "4242424242424242", expMonth: 1, expYear: 20, cvc: "123", funding: "credit" }), /expired/);
});

test("keyword expansion produces hundreds of scored, de-duplicated variations", () => {
  const seeds = Array.from({ length: 20 }, (_, i) => `solar lamp ${i}`);
  const kws = expandKeywords(seeds, ["free"]);
  assert.ok(kws.length >= 300, `got ${kws.length}`);
  assert.equal(new Set(kws.map((k) => `${k.text}|${k.match_type}`)).size, kws.length);
  assert.ok(kws[0].intent_score >= kws.at(-1).intent_score);
  assert.ok(!kws.some((k) => k.text.split(" ").includes("free")));
});

test("bid optimizer pauses money-losers and moves bids toward target CPA", () => {
  const base = { status: "active", bid_cents: 200, impressions: 5000 };
  assert.equal(optimizeBid({ ...base, clicks: 40, conversions: 0, spend_cents: 5000 }, 1500).status, "paused");
  const cheap = optimizeBid({ ...base, clicks: 50, conversions: 10, spend_cents: 5000 }, 1500); // CPA $5 < $15 target
  assert.ok(cheap.bid_cents > 200);
  const pricey = optimizeBid({ ...base, clicks: 50, conversions: 1, spend_cents: 3000 }, 1500); // CPA $30 > target
  assert.ok(pricey.bid_cents < 200);
});

test("budget allocator favours the better channel but keeps exploring", () => {
  const totals = { a: { conversions: 60, spend_cents: 60000 }, b: { conversions: 5, spend_cents: 60000 } };
  let alloc = {};
  for (let i = 0; i < 6; i++) alloc = allocateBudget(["a", "b"], totals, alloc);
  assert.ok(alloc.a > 0.8, JSON.stringify(alloc));
  assert.ok(alloc.b >= 0.04, JSON.stringify(alloc));
});

test("rule checks flag missing budget and bad duration", () => {
  const issues = ruleChecks({ title: "Hi", description: "", story: "", goal_cents: 0, duration_days: 90, photos: [], budget_items: [], budget_notes: "" });
  const fields = new Set(issues.filter((i) => i.severity === "blocker").map((i) => i.field));
  for (const f of ["title", "description", "story", "goal", "duration", "media", "budget"]) assert.ok(fields.has(f), f);
});

test("budget allocator respects channel capacity caps", () => {
  const totals = { email: { conversions: 500, spend_cents: 10000 }, google: { conversions: 10, spend_cents: 30000 } };
  let alloc = {};
  for (let i = 0; i < 6; i++) alloc = allocateBudget(["email", "google"], totals, alloc, { caps: { email: 0.125 } });
  assert.ok(alloc.email <= 0.126, JSON.stringify(alloc));
  assert.ok(Math.abs(alloc.email + alloc.google - 1) < 0.01);
});

test("bid exploration stops at the explore cap", () => {
  const kw = { status: "active", bid_cents: 210, impressions: 10, clicks: 0, conversions: 0, spend_cents: 0 };
  assert.equal(optimizeBid(kw, 1500, 210), null);
  assert.equal(optimizeBid({ ...kw, bid_cents: 200 }, 1500, 210).bid_cents, 210);
});

const { platformFallbackCopy, PLATFORM_SEEDS, AUDIENCES } = await import("../src/marketing/platform.js");
const { CREATOR_MODIFIERS, BACKER_MODIFIERS } = await import("../src/marketing/keywords.js");

test("platform ad copy fits each channel's character limits", () => {
  for (const audience of Object.keys(AUDIENCES)) {
    for (const ch of ["google_ads", "bing_ads"]) {
      const v = platformFallbackCopy(audience, ch, "https://example.com");
      assert.equal(v.filter((x) => x.kind === "headline").length, 15);
      assert.equal(v.filter((x) => x.kind === "description").length, 6);
      for (const x of v) assert.ok(x.content.length <= (x.kind === "headline" ? 30 : 90), `${audience} ${x.kind} (${x.content.length}): ${x.content}`);
    }
    for (const x of platformFallbackCopy(audience, "youtube_ads", "u").filter((x) => x.kind === "headline")) assert.ok(x.content.length <= 40);
    for (const x of platformFallbackCopy(audience, "tiktok_ads", "u").filter((x) => x.kind === "description")) assert.ok(x.content.length <= 100);
    for (const ch of ["social", "email"]) {
      const v = platformFallbackCopy(audience, ch, "https://q.example/x");
      assert.ok(v.length > 0 && v.every((x) => x.content.includes("https://q.example/x")), `${audience} ${ch} links to the landing page`);
    }
  }
});

test("platform keyword expansion uses audience modifiers without doubled words", () => {
  const creators = expandKeywords(PLATFORM_SEEDS.creators.seed_keywords, PLATFORM_SEEDS.creators.negative_keywords, { modifiers: CREATOR_MODIFIERS, phrases: PLATFORM_SEEDS.creators.exact_phrases });
  const backers = expandKeywords(PLATFORM_SEEDS.backers.seed_keywords, PLATFORM_SEEDS.backers.negative_keywords, { modifiers: BACKER_MODIFIERS });
  assert.ok(creators.length >= 300 && backers.length >= 200, `${creators.length} / ${backers.length}`);
  assert.ok(creators.some((k) => k.text === "start a crowdfunding campaign"));
  assert.ok(backers.some((k) => k.text === "back indie projects"));
  assert.ok(creators.some((k) => k.text === "kickstarter alternative" && k.match_type === "exact"));
  assert.ok(creators.some((k) => k.text === "create an ai crowdfunding"));
  for (const k of [...creators, ...backers]) {
    assert.ok(!/\b(\w+) \1\b/.test(k.text), k.text);
    assert.ok(!/\ba [aeiou]/.test(k.text), k.text);
    assert.ok(!/(start|create|launch) a (raise|fund my|how|where)\b/.test(k.text), k.text);
  }
});

test("when a capped channel wins every draw, the rest of the budget still follows performance", () => {
  const totals = {
    email: { conversions: 400, spend_cents: 10000 },
    google: { conversions: 60, spend_cents: 60000 },
    bing: { conversions: 5, spend_cents: 60000 },
    youtube: { conversions: 4, spend_cents: 60000 },
  };
  let alloc = {};
  for (let i = 0; i < 8; i++) alloc = allocateBudget(Object.keys(totals), totals, alloc, { caps: { email: 0.2 } });
  assert.ok(alloc.email <= 0.201, JSON.stringify(alloc));
  assert.ok(alloc.google > 0.6, JSON.stringify(alloc));
  assert.ok(alloc.bing < 0.1 && alloc.youtube < 0.1, JSON.stringify(alloc));
});

test("backer location: country required, state must match the country's list", async () => {
  const { normalizeLocation, describeLocation } = await import("../src/geo.js");
  assert.deepEqual(normalizeLocation("us", "ca"), { country: "US", region: "CA" });
  assert.deepEqual(normalizeLocation("CA", "on"), { country: "CA", region: "ON" });
  assert.match(normalizeLocation("", "CA").error, /country/);
  assert.match(normalizeLocation("US", "ZZ").error, /state/);
  assert.match(normalizeLocation("CA", "").error, /province/);
  assert.deepEqual(normalizeLocation("FR", " Bretagne "), { country: "FR", region: "Bretagne" });
  assert.deepEqual(normalizeLocation("FR", ""), { country: "FR", region: null });
  const tx = describeLocation("US", "TX");
  assert.equal(tx.regionName, "Texas"); assert.equal(tx.countryName, "United States"); assert.ok(tx.precise);
  assert.equal(describeLocation(null, null).lat, null);
});

test("report: backers grouped by email and ranked by total, map limited to top 100", async () => {
  const { buildReport } = await import("../src/reports.js");
  const row = (email, cents, country, region, day, extra = {}) => ({
    backer_name: email.split("@")[0], backer_email: email, amount_cents: cents, is_creator: 0, anonymous: 0,
    status: "succeeded", created_at: `2026-11-${day} 10:00:00`, backer_country: country, backer_region: region, ...extra,
  });
  const pledges = [
    row("ann@x.com", 5000, "US", "CA", "02"),
    row("bob@x.com", 20000, "CA", "ON", "02"),
    row("ANN@x.com", 30000, "US", "CA", "04"),          // same backer, different case
    row("cy@x.com", 1000, null, null, "03"),            // no location (old pledge)
    row("dee@x.com", 99999, "US", "TX", "03", { status: "refunded" }),
  ];
  for (let i = 0; i < 120; i++) pledges.push(row(`f${i}@x.com`, 100 + i, "GB", null, "05"));
  const r = buildReport(pledges, { startAt: "2026-11-01 00:00:00", endAt: "2026-12-01 00:00:00", now: new Date("2026-11-06T12:00:00Z") });

  assert.equal(r.backers[0].email, "ann@x.com");
  assert.equal(r.backers[0].totalCents, 35000);
  assert.equal(r.backers[0].pledges, 2);
  assert.equal(r.backers[0].regionName, "California");
  assert.equal(r.backers[1].name, "bob");
  for (let i = 1; i < r.backers.length; i++) assert.ok(r.backers[i - 1].totalCents >= r.backers[i].totalCents);
  assert.equal(r.summary.backers, 123);
  assert.equal(r.summary.refundedCount, 1);
  assert.ok(!r.backers.some((b) => b.email === "dee@x.com"), "refunded pledges are excluded");
  assert.equal(r.summary.unknownLocation, 1);

  assert.equal(r.map.topN, 100);
  const mapped = r.map.markers.reduce((s, m) => s + m.backers.length, 0);
  assert.equal(mapped, r.map.mapped);
  assert.ok(mapped <= 100);
  assert.ok(r.map.markers.every((m) => m.backers.every((b) => b.rank <= 100)));

  assert.equal(r.daily[0].date, "2026-11-01");
  assert.equal(r.daily.at(-1).date, "2026-11-06");
  assert.equal(r.daily.at(-1).cumulativeCents, r.summary.raisedCents);
  assert.equal(r.sizes.reduce((s, b) => s + b.count, 0), r.summary.pledges);
});

test("payout split: creator gets pledge minus Stripe fee and platform fee, never negative", async () => {
  const { splitPledge } = await import("../src/payouts.js");
  assert.deepEqual(splitPledge(10000, 320, 5), { platformFeeCents: 500, netCents: 9180 });
  assert.deepEqual(splitPledge(2500, 103, 5), { platformFeeCents: 125, netCents: 2272 });
  assert.deepEqual(splitPledge(100, 33, 5), { platformFeeCents: 5, netCents: 62 });
  assert.equal(splitPledge(30, 31, 5).netCents, 0);
  assert.deepEqual(splitPledge(10000, 0, 0), { platformFeeCents: 0, netCents: 10000 });
});

test("password reset: token works once, expires, and signs the user out everywhere", async () => {
  const { db } = await import("../src/db.js");
  const { hashPassword, verifyPassword, createSession, createResetToken, resetPassword } = await import("../src/auth.js");
  const id = Number(db.prepare("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)").run("R", "reset@example.com", hashPassword("oldpassword")).lastInsertRowid);
  createSession(id);
  const stale = createResetToken(id);
  const token = createResetToken(id);
  assert.equal(resetPassword(stale, "newpassword1"), null, "older link stops working when a new one is issued");
  assert.equal(resetPassword("not-a-token", "newpassword1"), null);
  assert.equal(resetPassword(token, "newpassword1"), id);
  const u = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(id);
  assert.ok(verifyPassword("newpassword1", u.password_hash));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sessions WHERE user_id = ?").get(id).n, 0);
  assert.equal(resetPassword(token, "another-one"), null, "a link can only be used once");
  const expired = createResetToken(id);
  db.prepare("UPDATE password_resets SET expires_at = ?").run(new Date(Date.now() - 1000).toISOString());
  assert.equal(resetPassword(expired, "another-one"), null);
});
