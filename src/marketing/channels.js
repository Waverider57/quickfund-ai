// Marketing channels.
//
// Each channel exposes deliver(), which spends a day's budget and returns
// keyword-level and creative-level results. Running real ads requires approved
// developer access and OAuth credentials for each ad platform (Google Ads API,
// Microsoft Advertising API, TikTok Marketing API, Meta Graph API, an email
// provider, ...). Until those adapters are connected, every channel runs in
// SIMULATION mode: spend and results are modelled, no money is spent, and
// simulated conversions never create real pledges.

export const CHANNELS = {
  google_ads: { name: "Google Ads", kind: "search", cpc: 1.4, ctr: 0.045, cvr: 0.035 },
  bing_ads: { name: "Bing Ads", kind: "search", cpc: 0.9, ctr: 0.038, cvr: 0.032 },
  youtube_ads: { name: "YouTube Ads", kind: "video", cpc: 0.6, ctr: 0.012, cvr: 0.018 },
  tiktok_ads: { name: "TikTok Ads", kind: "video", cpc: 0.45, ctr: 0.015, cvr: 0.012 },
  social: { name: "Social media", kind: "social", cpc: 0.35, ctr: 0.02, cvr: 0.015, maxDailyCents: 15000 },
  email: { name: "Email", kind: "email", cpc: 0.08, ctr: 0.03, cvr: 0.05, maxDailyCents: 2500 },
};

export const KEYWORD_CHANNELS = ["google_ads", "bing_ads", "youtube_ads", "tiktok_ads"];

export function channelMode() {
  return "simulation";
}

// Deterministic per-campaign "true" channel quality, hidden from the optimizer,
// so that the allocator has real differences to discover.
function hiddenQuality(campaignId, channel) {
  let h = 2166136261;
  for (const c of `${campaignId}:${channel}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return 0.5 + ((h >>> 0) % 1000) / 1000 * 1.3; // 0.5x - 1.8x
}

function poisson(lambda) {
  if (lambda <= 0) return 0;
  if (lambda > 50) return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * gaussian()));
  let L = Math.exp(-lambda), k = 0, p = 1;
  do { k++; p *= Math.random(); } while (p > L);
  return k - 1;
}

function gaussian() {
  return Math.sqrt(-2 * Math.log(Math.random() || 1e-9)) * Math.cos(2 * Math.PI * Math.random());
}

// Simulate one day of delivery for a channel.
// keywords: [{id, intent_score, bid_cents}] (empty for social/email)
// creatives: [{id}]
export function deliver({ campaignId, channel, budgetCents, keywords, creatives, avgPledgeCents }) {
  const spec = CHANNELS[channel];
  const quality = hiddenQuality(campaignId, channel);
  const out = { impressions: 0, clicks: 0, conversions: 0, spendCents: 0, revenueCents: 0, keywords: [], creatives: [] };
  if (budgetCents <= 0) return out;

  // Targets: keywords for search/video channels, otherwise one audience bucket.
  const targets = keywords.length ? keywords : [{ id: null, intent_score: 0.6, bid_cents: Math.round(spec.cpc * 100) }];
  const weights = targets.map((k) => k.intent_score * Math.sqrt(k.bid_cents / (spec.cpc * 100)));
  const totalW = weights.reduce((a, b) => a + b, 0) || 1;

  // Channels with a natural volume limit (email list size, organic reach) can't
  // absorb unlimited budget; anything above the cap goes unspent.
  const cap = spec.maxDailyCents ?? Infinity;
  const usable = Math.min(budgetCents, cap);

  targets.forEach((k, i) => {
    const remaining = usable - out.spendCents;
    if (remaining <= 0) return;
    const kwBudget = usable * (weights[i] / totalW);
    // Higher bids win more auctions but pay more per click (second-price-ish).
    const bidRatio = k.bid_cents / (spec.cpc * 100);
    const cpcCents = Math.max(5, Math.min(k.bid_cents, spec.cpc * 100 * (0.6 + 0.4 * Math.min(bidRatio, 2))));
    const ctr = spec.ctr * (0.6 + 0.8 * k.intent_score) * Math.min(1.4, 0.7 + 0.3 * bidRatio);
    const clicks = Math.min(poisson(kwBudget / cpcCents), Math.floor(remaining / cpcCents));
    if (clicks <= 0) return;
    const impressions = Math.round(clicks / ctr);
    const conversions = poisson(clicks * spec.cvr * quality * (0.4 + 1.2 * k.intent_score));
    const spend = Math.round(clicks * cpcCents);
    const revenue = conversions * Math.round(avgPledgeCents * (0.7 + 0.6 * Math.random()));
    out.impressions += impressions; out.clicks += clicks; out.conversions += conversions;
    out.spendCents += spend; out.revenueCents += revenue;
    if (k.id) out.keywords.push({ id: k.id, impressions, clicks, conversions, spendCents: spend });
  });

  // Creatives rotate evenly; some earn more clicks than others (hidden appeal).
  if (creatives.length) {
    const appeal = creatives.map((c) => 0.3 + ((Math.imul(c.id, 2654435761) >>> 0) % 100) / 70);
    const sum = appeal.reduce((a, b) => a + b, 0);
    creatives.forEach((c, i) => {
      out.creatives.push({
        id: c.id,
        impressions: Math.round(out.impressions / creatives.length),
        clicks: Math.round(out.clicks * appeal[i] / sum),
      });
    });
  }
  return out;
}
