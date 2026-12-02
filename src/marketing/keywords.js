// Expands AI-generated seed keywords into hundreds of variations, each scored for
// purchase/support intent. High-intent variations get higher starting bids.

const MODIFIERS = [
  // [template, intent]  {k} = seed keyword
  ["back {k}", 0.95], ["support {k}", 0.9], ["fund {k}", 0.9], ["donate to {k}", 0.9],
  ["pre order {k}", 0.95], ["preorder {k}", 0.95], ["buy {k}", 0.85], ["{k} crowdfunding", 0.85],
  ["{k} campaign", 0.75], ["{k} fundraiser", 0.85], ["{k} kickstarter", 0.8], ["{k} gofundme", 0.75],
  ["{k} project", 0.6], ["new {k}", 0.6], ["best {k}", 0.55], ["{k} launch", 0.6],
  ["{k} early bird", 0.85], ["{k} reward", 0.7], ["{k} for sale", 0.8], ["innovative {k}", 0.5],
  ["{k}", 0.5], ["{k} reviews", 0.4], ["what is {k}", 0.2], ["{k} ideas", 0.2],
];

// Platform campaigns. Creators: people looking for somewhere to raise money.
export const CREATOR_MODIFIERS = [
  ["start a {k}", 0.95], ["create a {k}", 0.95], ["launch a {k}", 0.9], ["{k} sign up", 0.95],
  ["best {k}", 0.85], ["{k} platform", 0.85], ["{k} site", 0.8], ["{k} website", 0.8],
  ["top {k} sites", 0.8], ["{k} for creators", 0.85], ["{k} fees", 0.6],
  ["how to start a {k}", 0.7], ["{k} with ai", 0.75], ["{k}", 0.5], ["{k} tips", 0.35],
  ["what is {k}", 0.2], ["{k} ideas", 0.25],
];

// Backers: people looking for projects to support.
export const BACKER_MODIFIERS = [
  ["back {k}", 0.9], ["support {k}", 0.85], ["fund {k}", 0.85], ["donate to {k}", 0.85],
  ["discover {k}", 0.75], ["browse {k}", 0.75], ["new {k}", 0.65], ["best {k}", 0.6],
  ["{k} to back", 0.9], ["{k} to support", 0.85], ["{k} near me", 0.6], ["{k}", 0.5],
  ["{k} ideas", 0.2], ["what is {k}", 0.2],
];

const MATCH_TYPES = [["exact", 0.05], ["phrase", 0], ["broad", -0.1]];

function clean(s) {
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

// phrases: complete high-intent searches ("raise money online") that are used
// as-is, because modifiers like "start a {k}" don't fit them.
export function expandKeywords(seeds, negatives = [], { limit = 400, modifiers = MODIFIERS, phrases = [] } = {}) {
  const neg = negatives.map(clean).filter(Boolean);
  const seen = new Map();
  for (const phrase of phrases.map(clean).filter(Boolean)) {
    for (const [match, adj] of MATCH_TYPES) seen.set(`${phrase}|${match}`, { text: phrase, match_type: match, intent_score: Math.round(Math.min(1, 0.9 + adj) * 100) / 100 });
  }
  for (const rawSeed of seeds) {
    const seed = clean(rawSeed);
    if (!seed || seed.split(" ").length > 5) continue;
    for (const [tpl, intent] of modifiers) {
      // Skip modifiers the seed already contains ("fundraising campaign" + "{k} campaign").
      const added = clean(tpl.replace("{k}", "")).split(" ").filter(Boolean);
      if (added.length && added.every((w) => ` ${seed} `.includes(` ${w} `))) continue;
      const text = clean(tpl.replace("{k}", seed)).replace(/\ba (?=[aeiou])/g, "an ");
      if (text.split(" ").length > 6) continue;
      if (neg.some((n) => ` ${text} `.includes(` ${n} `))) continue;
      for (const [match, adj] of MATCH_TYPES) {
        const key = `${text}|${match}`;
        const score = Math.max(0.05, Math.min(1, intent + adj));
        if (!seen.has(key) || seen.get(key).intent_score < score) {
          seen.set(key, { text, match_type: match, intent_score: Math.round(score * 100) / 100 });
        }
      }
    }
  }
  return [...seen.values()].sort((a, b) => b.intent_score - a.intent_score).slice(0, limit);
}

export function startingBidCents(baseCpc, intent) {
  return Math.max(10, Math.round(baseCpc * 100 * (0.5 + intent)));
}
