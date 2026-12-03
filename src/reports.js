// Creator reports for one project: summary, funding over time, pledge sizes,
// locations, backers ranked by amount, and a map of the top backers.
// Works on plain pledge rows so it can be unit-tested without a database.
import { describeLocation } from "./geo.js";

export const MAP_TOP_N = 100;

const SIZE_BUCKETS = [
  { label: "$1–24", min: 0, max: 2500 },
  { label: "$25–49", min: 2500, max: 5000 },
  { label: "$50–99", min: 5000, max: 10000 },
  { label: "$100–249", min: 10000, max: 25000 },
  { label: "$250–999", min: 25000, max: 100000 },
  { label: "$1,000+", min: 100000, max: Infinity },
];

// SQLite datetime('now') is UTC without a zone marker.
const utcDay = (s) => String(s).slice(0, 10);
const addDay = (d) => new Date(Date.parse(d + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);

function median(sorted) {
  if (!sorted.length) return 0;
  const m = sorted.length >> 1;
  return sorted.length % 2 ? sorted[m] : Math.round((sorted[m - 1] + sorted[m]) / 2);
}

/**
 * @param {object[]} pledges rows with backer_name, backer_email, amount_cents,
 *   is_creator, anonymous, status, created_at, backer_country, backer_region
 * @param {{startAt?: string, endAt?: string, now?: Date}} opts
 */
export function buildReport(pledges, { startAt, endAt, now = new Date() } = {}) {
  const ok = pledges.filter((p) => p.status === "succeeded").sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const refunded = pledges.filter((p) => p.status === "refunded");

  // One row per backer (same email = same person), ranked by total given.
  const byEmail = new Map();
  for (const p of ok) {
    const key = String(p.backer_email).toLowerCase();
    let b = byEmail.get(key);
    if (!b) {
      b = { name: p.backer_name, email: key, totalCents: 0, pledges: 0, largestCents: 0, firstAt: p.created_at, lastAt: p.created_at, isCreator: false, anonymous: false, country: null, region: null };
      byEmail.set(key, b);
    }
    b.totalCents += p.amount_cents;
    b.pledges += 1;
    b.largestCents = Math.max(b.largestCents, p.amount_cents);
    b.lastAt = p.created_at;
    b.name = p.backer_name; // latest name wins
    b.isCreator ||= Boolean(p.is_creator);
    b.anonymous ||= Boolean(p.anonymous);
    if (p.backer_country) { b.country = p.backer_country; b.region = p.backer_region || null; } // latest known location
  }
  const backers = [...byEmail.values()]
    .sort((a, b) => b.totalCents - a.totalCents || String(a.firstAt).localeCompare(String(b.firstAt)))
    .map((b, i) => {
      const loc = describeLocation(b.country, b.region);
      return { rank: i + 1, ...b, countryName: loc.countryName, regionName: loc.regionName, lat: loc.lat, lng: loc.lng, precise: Boolean(loc.precise) };
    });

  const amounts = ok.map((p) => p.amount_cents).sort((a, b) => a - b);
  const raised = amounts.reduce((s, a) => s + a, 0);
  const top10 = backers.slice(0, 10).reduce((s, b) => s + b.totalCents, 0);
  const located = backers.filter((b) => b.countryName);

  const summary = {
    raisedCents: raised,
    pledges: ok.length,
    backers: backers.length,
    averageCents: ok.length ? Math.round(raised / ok.length) : 0,
    medianCents: median(amounts),
    largestCents: amounts.at(-1) || 0,
    top10SharePct: raised ? Math.round((top10 / raised) * 100) : 0,
    countries: new Set(located.map((b) => b.country)).size,
    unknownLocation: backers.length - located.length,
    refundedCount: refunded.length,
    refundedCents: refunded.reduce((s, p) => s + p.amount_cents, 0),
  };

  // Funding per day, from launch (or the first pledge) to today or the end date.
  const daily = [];
  const first = startAt ? utcDay(startAt) : ok[0] ? utcDay(ok[0].created_at) : null;
  if (first) {
    const todayStr = now.toISOString().slice(0, 10);
    const endStr = endAt && utcDay(endAt) < todayStr ? utcDay(endAt) : todayStr;
    const perDay = new Map();
    for (const p of ok) {
      const d = utcDay(p.created_at);
      const e = perDay.get(d) || { cents: 0, count: 0 };
      e.cents += p.amount_cents; e.count += 1;
      perDay.set(d, e);
    }
    let cumulative = 0;
    for (let d = first, guard = 0; d <= endStr && guard < 400; d = addDay(d), guard++) {
      const e = perDay.get(d) || { cents: 0, count: 0 };
      cumulative += e.cents;
      daily.push({ date: d, cents: e.cents, count: e.count, cumulativeCents: cumulative });
    }
  }

  const sizes = SIZE_BUCKETS.map((s) => {
    const inB = ok.filter((p) => p.amount_cents >= s.min && p.amount_cents < s.max);
    return { label: s.label, count: inB.length, cents: inB.reduce((t, p) => t + p.amount_cents, 0) };
  });

  const group = (keyFn, labelFn) => {
    const m = new Map();
    for (const b of backers) {
      const k = keyFn(b);
      const e = m.get(k) || { label: labelFn(b), backers: 0, cents: 0 };
      e.backers += 1; e.cents += b.totalCents;
      m.set(k, e);
    }
    return [...m.values()].sort((a, b) => b.cents - a.cents || b.backers - a.backers);
  };
  const byCountry = group((b) => b.country || "?", (b) => b.countryName || "Not given");
  const byRegion = group(
    (b) => (b.country ? `${b.country}|${b.region || ""}` : "?"),
    (b) => (!b.countryName ? "Not given" : b.regionName ? `${b.regionName}, ${b.country}` : `${b.countryName} (no state)`));

  // Map: the top N backers, grouped into one marker per location.
  const markers = new Map();
  const top = backers.slice(0, MAP_TOP_N);
  for (const b of top) {
    if (b.lat == null) continue;
    const k = `${b.lat},${b.lng}`;
    const m = markers.get(k) || { lat: b.lat, lng: b.lng, label: b.regionName && b.precise ? `${b.regionName}, ${b.countryName}` : b.countryName, backers: [], cents: 0 };
    m.backers.push({ rank: b.rank, name: b.name, anonymous: b.anonymous, isCreator: b.isCreator, totalCents: b.totalCents });
    m.cents += b.totalCents;
    markers.set(k, m);
  }
  const map = {
    topN: Math.min(MAP_TOP_N, backers.length),
    mapped: top.filter((b) => b.lat != null).length,
    markers: [...markers.values()].sort((a, b) => b.cents - a.cents),
  };

  return { summary, daily, sizes, byCountry, byRegion, backers, map };
}
