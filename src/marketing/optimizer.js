// Automatic bid optimisation and cross-channel budget allocation.

const MIN_CLICKS_FOR_DECISION = 15;
const MAX_BID_CENTS = 1200;
const MIN_BID_CENTS = 5;

// Per-keyword bid rules, run once per cycle:
//  - Enough data and converting: move bid toward target CPA (bounded ±30%/cycle).
//  - Spent > 2x target CPA with zero conversions: pause the keyword.
//  - Too little traffic: nudge bid up 10% to explore, but never past
//    maxExploreBidCents (about 1.5x the channel's typical CPC). Beyond that,
//    only proven conversion data can push a bid higher.
export function optimizeBid(kw, targetCpaCents, maxExploreBidCents = MAX_BID_CENTS) {
  if (kw.status !== "active") return null;
  if (kw.conversions === 0 && kw.spend_cents > 2 * targetCpaCents) {
    return { status: "paused", bid_cents: kw.bid_cents, reason: "no conversions after 2x target CPA" };
  }
  if (kw.clicks >= MIN_CLICKS_FOR_DECISION && kw.conversions > 0) {
    const cpa = kw.spend_cents / kw.conversions;
    const factor = Math.min(1.3, Math.max(0.7, targetCpaCents / cpa));
    const bid = Math.round(Math.min(MAX_BID_CENTS, Math.max(MIN_BID_CENTS, kw.bid_cents * factor)));
    return bid === kw.bid_cents ? null : { status: "active", bid_cents: bid, reason: `CPA $${(cpa / 100).toFixed(2)}` };
  }
  if (kw.clicks < MIN_CLICKS_FOR_DECISION && kw.impressions < 200 && kw.bid_cents < maxExploreBidCents) {
    const bid = Math.min(maxExploreBidCents, Math.round(kw.bid_cents * 1.1));
    return bid === kw.bid_cents ? null : { status: "active", bid_cents: bid, reason: "exploring: low traffic" };
  }
  return null;
}

// Gamma(shape, 1) sampler (Marsaglia & Tsang).
function sampleGamma(shape) {
  if (shape < 1) return sampleGamma(shape + 1) * Math.random() ** (1 / shape);
  const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x, v;
    do {
      const u1 = Math.random() || 1e-9, u2 = Math.random();
      x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      v = 1 + c * x;
    } while (v <= 0);
    v = v ** 3;
    const u = Math.random();
    if (Math.log(u) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
  }
}

// Budget allocation by Thompson sampling on "conversions per dollar".
// Each channel's rate has a Gamma posterior: shape = conversions + 1,
// rate = dollars spent + prior. We draw many samples and give each channel the
// share of draws it wins, so proven channels get most of the budget while weaker
// or untested channels keep a small exploration share (floor). Shares move
// gradually (smoothing) to avoid whiplash from one noisy day.
//
// caps: {channel: maxShare} for channels that can't absorb more spend (e.g. an
// email list only has so many subscribers). Excess is redistributed to the rest.
// Share of Thompson draws each channel in `subset` wins.
function winShares(subset, totals, draws) {
  const wins = Object.fromEntries(subset.map((c) => [c, 0]));
  for (let i = 0; i < draws; i++) {
    let best = null, bestVal = -1;
    for (const c of subset) {
      const t = totals[c] || { conversions: 0, spend_cents: 0 };
      const val = sampleGamma(t.conversions + 1) / (t.spend_cents / 100 + 20);
      if (val > bestVal) { bestVal = val; best = c; }
    }
    wins[best]++;
  }
  for (const c of subset) wins[c] /= draws;
  return wins;
}

export function allocateBudget(channels, totals, previous = {}, { draws = 2000, floor = 0.05, smoothing = 0.5, caps = {} } = {}) {
  const n = channels.length;
  const target = Object.fromEntries(channels.map((c) => [c, floor]));
  // Hand out the non-floor budget by win share. When a channel hits its cap,
  // re-run the draws among the remaining channels for the overflow, so the
  // rest of the budget still follows performance (rather than being split
  // evenly because the capped channel won every draw).
  let mass = 1 - floor * n;
  let open = channels.filter((c) => caps[c] == null || caps[c] > floor);
  while (mass > 1e-9 && open.length) {
    const share = winShares(open, totals, draws);
    let overflow = 0;
    const stillOpen = [];
    for (const c of open) {
      target[c] += mass * share[c];
      if (caps[c] != null && target[c] >= caps[c]) { overflow += target[c] - caps[c]; target[c] = caps[c]; }
      else stillOpen.push(c);
    }
    if (stillOpen.length === open.length) break;
    mass = overflow;
    open = stillOpen;
  }
  const out = {};
  for (const c of channels) {
    const prev = previous[c] ?? 1 / n;
    out[c] = smoothing * prev + (1 - smoothing) * target[c];
  }
  const sum = Object.values(out).reduce((a, b) => a + b, 0);
  for (const c of channels) out[c] /= sum;

  // Clip capped channels and hand their excess to uncapped channels pro rata.
  for (let pass = 0; pass < channels.length; pass++) {
    const over = channels.filter((c) => caps[c] != null && out[c] > caps[c] + 1e-9);
    if (!over.length) break;
    let excess = 0;
    for (const c of over) { excess += out[c] - caps[c]; out[c] = caps[c]; }
    const open = channels.filter((c) => caps[c] == null || out[c] < caps[c] - 1e-9);
    const openSum = open.reduce((s, c) => s + out[c], 0);
    if (!open.length || openSum === 0) break;
    for (const c of open) out[c] += excess * (out[c] / openSum);
  }
  for (const c of channels) out[c] = Math.round(out[c] * 1000) / 1000;
  return out;
}
