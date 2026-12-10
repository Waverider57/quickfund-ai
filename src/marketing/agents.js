// AI marketing agents with automatic scale-out.
//
// Work is broken into tasks (keyword research, ad copy, daily channel delivery,
// bid optimisation, performance analysis). Each campaign is owned by one agent.
// An agent can only work on CAPACITY units of task weight at once; anything past
// that is excess. When an agent is overwhelmed and no other agent has room, the
// pool spawns a new agent (up to MAX_AGENTS) which takes over the excess work.
// Agents that sit idle are retired and their campaigns handed back.
import { db, json } from "../db.js";
import { keywordSeeds, adCreatives, platformKeywordSeeds, platformCreatives } from "../ai.js";
import { CHANNELS, KEYWORD_CHANNELS, deliver } from "./channels.js";
import { expandKeywords, startingBidCents, CREATOR_MODIFIERS, BACKER_MODIFIERS } from "./keywords.js";
import { AUDIENCES } from "./platform.js";
import { optimizeBid, allocateBudget } from "./optimizer.js";
import * as marketingFee from "../marketingFee.js";

const CAPACITY = Number(process.env.AGENT_CAPACITY || 6);
const MAX_AGENTS = Number(process.env.MAX_MARKETING_AGENTS || 10);
const CYCLE_MS = Number(process.env.MARKETING_CYCLE_MS || 30000); // one simulated ad day
const IDLE_RETIRE_MS = Number(process.env.AGENT_IDLE_RETIRE_MS || 90000);
// A task must wait this long with no agent free before the pool counts the
// owner as overwhelmed and spawns a new agent (avoids spawning on brief spikes).
const SPAWN_AFTER_WAIT_MS = Number(process.env.AGENT_SPAWN_AFTER_WAIT_MS || 1500);
const SIM_LATENCY_MS = [250, 1200]; // simulated ad-platform API latency
const BASE_URL = process.env.BASE_URL || "http://localhost:3000";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const simLatency = () => sleep(SIM_LATENCY_MS[0] + Math.random() * (SIM_LATENCY_MS[1] - SIM_LATENCY_MS[0]));

function log(agentName, campaignId, message) {
  db.prepare("INSERT INTO agent_log (agent_name, campaign_id, message) VALUES (?, ?, ?)").run(agentName, campaignId ?? null, message);
}

class MarketingAgent {
  constructor(n) {
    this.id = n;
    this.name = `Marketing Agent ${n}`;
    this.capacity = CAPACITY;
    this.running = new Set();
    this.completed = 0;
    this.spawnedAt = Date.now();
    this.lastBusyAt = Date.now();
  }
  get load() { let s = 0; for (const t of this.running) s += t.weight; return s; }
  hasRoomFor(task) { return this.load + task.weight <= this.capacity; }
}

class AgentPool {
  constructor() {
    this.agents = [];
    this.queue = [];
    this.owner = new Map();          // campaignId -> agent
    this.cycleInFlight = new Map();  // campaignId -> remaining tasks this cycle
    this.ready = new Set();          // campaigns with keywords + creatives
    this.setupStarted = new Set();
    this.nextId = 1;
    this.events = [];                // recent scale events for the UI
    this.spawn("initial agent");
  }

  spawn(reason) {
    const a = new MarketingAgent(this.nextId++);
    this.agents.push(a);
    this.recordEvent(`${a.name} spawned (${reason}).`);
    return a;
  }

  retire(agent) {
    this.agents = this.agents.filter((a) => a !== agent);
    for (const [cid, a] of this.owner) if (a === agent) this.owner.set(cid, this.leastLoaded());
    this.recordEvent(`${agent.name} retired after being idle; its campaigns were handed to other agents.`);
  }

  recordEvent(message) {
    this.events.unshift({ at: new Date().toISOString(), message });
    this.events.length = Math.min(this.events.length, 50);
    log("Agent Pool", null, message);
  }

  leastLoaded() {
    return this.agents.reduce((best, a) => (a.load / a.capacity < best.load / best.capacity ? a : best), this.agents[0]);
  }

  campaignsLedBy(agent) {
    let n = 0;
    for (const a of this.owner.values()) if (a === agent) n++;
    return n;
  }

  // New campaigns go to the agent leading the fewest campaigns (ties: lowest load).
  leastBusyLead() {
    return [...this.agents].sort((x, y) => this.campaignsLedBy(x) - this.campaignsLedBy(y) || x.load / x.capacity - y.load / y.capacity)[0];
  }

  ownerOf(campaignId) {
    let a = this.owner.get(campaignId);
    if (!a || !this.agents.includes(a)) {
      a = this.leastBusyLead();
      this.owner.set(campaignId, a);
      log(a.name, campaignId, `Assigned as lead agent for this campaign.`);
    }
    return a;
  }

  enqueue(task) {
    this.queue.push({ ...task, queuedAt: Date.now() });
    this.dispatch();
  }

  dispatch() {
    let progressed = true;
    while (this.queue.length && progressed) {
      progressed = false;
      for (let i = 0; i < this.queue.length; i++) {
        const task = this.queue[i];
        const owner = this.ownerOf(task.campaignId);
        let agent = owner.hasRoomFor(task) ? owner : null;
        if (!agent) {
          // Owner is overwhelmed: hand excess to whichever agent has room.
          agent = this.agents.filter((a) => a.hasRoomFor(task)).sort((x, y) => x.load - y.load)[0] || null;
          const waited = Date.now() - task.queuedAt;
          if (!agent && this.agents.length < MAX_AGENTS) {
            if (waited >= SPAWN_AFTER_WAIT_MS) {
              agent = this.spawn(`${owner.name} is overwhelmed: ${this.queue.length} task(s) waiting, longest ${Math.round(waited / 100) / 10}s`);
              // The new agent permanently takes over this campaign if the
              // overwhelmed agent is leading more than one.
              if (this.campaignsLedBy(owner) > 1) {
                this.owner.set(task.campaignId, agent);
                log(agent.name, task.campaignId, `Took over as lead agent for this campaign from ${owner.name}.`);
                this.recordEvent(`${agent.name} took over campaign #${task.campaignId} from ${owner.name}.`);
              }
            } else if (!this.recheck) {
              this.recheck = setTimeout(() => { this.recheck = null; this.dispatch(); }, SPAWN_AFTER_WAIT_MS - waited + 10);
            }
          }
          if (agent) log(agent.name, task.campaignId, `Took over "${task.label}" from ${owner.name} (overloaded).`);
        }
        if (!agent) continue;
        this.queue.splice(i, 1);
        i--;
        progressed = true;
        this.run(agent, task);
      }
    }
  }

  async run(agent, task) {
    agent.running.add(task);
    agent.lastBusyAt = Date.now();
    try {
      await task.run(agent);
    } catch (err) {
      log(agent.name, task.campaignId, `Task "${task.label}" failed: ${err.message}`);
    } finally {
      agent.running.delete(task);
      agent.completed++;
      agent.lastBusyAt = Date.now();
      task.onDone?.();
      this.dispatch();
    }
  }

  retireIdle() {
    const now = Date.now();
    for (const a of [...this.agents]) {
      if (this.agents.length <= 1) break;
      if (a.running.size === 0 && now - a.lastBusyAt > IDLE_RETIRE_MS && this.queue.length === 0) this.retire(a);
    }
  }

  snapshot() {
    return {
      maxAgents: MAX_AGENTS,
      capacityPerAgent: CAPACITY,
      queued: this.queue.length,
      cycleSeconds: CYCLE_MS / 1000,
      agents: this.agents.map((a) => ({
        name: a.name,
        load: a.load,
        capacity: a.capacity,
        tasks: [...a.running].map((t) => t.label),
        completed: a.completed,
        campaigns: [...this.owner].filter(([, o]) => o === a).map(([cid]) => cid),
        spawnedAt: new Date(a.spawnedAt).toISOString(),
      })),
      events: this.events.slice(0, 15),
    };
  }
}

export const pool = new AgentPool();

// ------------------------------------------------------------------ Tasks

function loadProject(campaign) {
  const p = db.prepare("SELECT * FROM projects WHERE id = ?").get(campaign.project_id);
  if (!p) return null;
  return { ...p, budget_items: json.parse(p.budget_items, []), photos: json.parse(p.photos, []) };
}

const isPlatform = (campaign) => campaign.kind === "platform";

// Landing page for the ads. Platform links carry UTM tags so sign-ups can be
// attributed in analytics once real ad accounts are connected.
function campaignUrl(campaign) {
  if (!isPlatform(campaign)) return `${BASE_URL}/#/project/${campaign.project_id}`;
  return `${BASE_URL}/?utm_source=fundfast_agents&utm_campaign=platform_${campaign.audience}${AUDIENCES[campaign.audience].path}`;
}

function campaignName(campaign) {
  if (isPlatform(campaign)) return `FundFast AI → ${campaign.audience}`;
  const p = db.prepare("SELECT title FROM projects WHERE id = ?").get(campaign.project_id);
  return p?.title?.slice(0, 40) || `Project #${campaign.project_id}`;
}

// Value of one conversion: average pledge for a project, or the estimated value
// of a sign-up for a platform campaign.
function conversionValueCents(campaign) {
  if (isPlatform(campaign)) return campaign.conversion_value_cents || 2000;
  const r = db.prepare("SELECT AVG(amount_cents) AS a FROM pledges WHERE project_id = ? AND status = 'succeeded' AND is_creator = 0").get(campaign.project_id);
  return Math.round(r.a || 4500);
}

function setupCampaign(campaign) {
  if (pool.setupStarted.has(campaign.id)) return;
  pool.setupStarted.add(campaign.id);
  const channels = json.parse(campaign.channels, []);
  let pending = 1 + channels.length;
  const done = () => { if (--pending === 0) { pool.ready.add(campaign.id); } };

  const name = campaignName(campaign);
  pool.enqueue({
    campaignId: campaign.id, weight: 3, label: `Keyword research · ${name}`,
    onDone: done,
    run: async (agent) => {
      log(agent.name, campaign.id, "Researching high-intent keywords...");
      let seeds, variations;
      if (isPlatform(campaign)) {
        seeds = await platformKeywordSeeds(campaign.audience);
        const modifiers = campaign.audience === "creators" ? CREATOR_MODIFIERS : BACKER_MODIFIERS;
        variations = expandKeywords(seeds.seed_keywords, seeds.negative_keywords, { modifiers, phrases: seeds.phrases });
      } else {
        seeds = await keywordSeeds(loadProject(campaign));
        variations = expandKeywords(seeds.seed_keywords, seeds.negative_keywords);
      }
      const insert = db.prepare(`INSERT OR IGNORE INTO keywords (campaign_id, channel, text, match_type, intent_score, bid_cents) VALUES (?, ?, ?, ?, ?, ?)`);
      let count = 0;
      for (const ch of channels.filter((c) => KEYWORD_CHANNELS.includes(c))) {
        for (const v of variations) {
          insert.run(campaign.id, ch, v.text, v.match_type, v.intent_score, startingBidCents(CHANNELS[ch].cpc, v.intent_score));
          count++;
        }
      }
      log(agent.name, campaign.id, `Found ${seeds.seed_keywords.length} seed keywords (${seeds.source === "ai" ? "AI" : "rule-based"}), expanded to ${variations.length} variations, ${count} keyword placements across search & video channels. Audiences: ${seeds.audiences.slice(0, 5).join(", ")}. Negative keywords: ${seeds.negative_keywords.slice(0, 8).join(", ")}.`);
    },
  });

  for (const ch of channels) {
    pool.enqueue({
      campaignId: campaign.id, weight: 2, label: `Write ${CHANNELS[ch].name} copy · ${name}`,
      onDone: done,
      run: async (agent) => {
        const { variations, source } = isPlatform(campaign)
          ? await platformCreatives(campaign.audience, ch, campaignUrl(campaign))
          : await adCreatives(loadProject(campaign), ch, campaignUrl(campaign));
        const insert = db.prepare("INSERT INTO creatives (campaign_id, channel, kind, content) VALUES (?, ?, ?, ?)");
        for (const v of variations) insert.run(campaign.id, ch, v.kind, v.content);
        const h = variations.filter((v) => v.kind === "headline").length;
        const d = variations.filter((v) => v.kind === "description").length;
        const combos = h && d ? ` (${h * d * (h - 1)} possible ad combinations)` : "";
        log(agent.name, campaign.id, `Wrote ${variations.length} ${CHANNELS[ch].name} variations${combos} using ${source === "ai" ? "AI" : "templates"}.`);
      },
    });
  }
}

function runCycle(campaign) {
  if (pool.cycleInFlight.get(campaign.id)) return; // previous cycle still running
  const channels = json.parse(campaign.channels, []);
  let allocation = json.parse(campaign.allocation, {});
  if (!channels.every((c) => allocation[c] != null)) {
    allocation = Object.fromEntries(channels.map((c) => [c, 1 / channels.length]));
  }
  // Paid packages: never spend more than the package's ad budget. The channel
  // budgets below add up to at most cycleBudget, and delivery never exceeds its
  // budget, so total spend stays within what the creator paid for.
  const limit = campaign.kind === "project" ? marketingFee.cycleLimit(campaign.project_id) : null;
  if (limit && !limit.purchaseId) return; // no package running
  if (limit && limit.remainingCents <= 0) { marketingFee.endPackageNow(limit.purchaseId); return; }
  const cycleBudget = limit ? Math.min(campaign.daily_budget_cents, limit.remainingCents) : campaign.daily_budget_cents;
  const shareTotal = channels.reduce((s, c) => s + (allocation[c] || 0), 0);
  if (shareTotal > 1) allocation = Object.fromEntries(channels.map((c) => [c, (allocation[c] || 0) / shareTotal]));

  const period = (db.prepare("SELECT MAX(period) AS p FROM channel_stats WHERE campaign_id = ?").get(campaign.id).p || 0) + 1;
  pool.cycleInFlight.set(campaign.id, channels.length);
  const avgPledge = conversionValueCents(campaign);
  const name = campaignName(campaign);

  const afterDelivery = () => {
    const left = pool.cycleInFlight.get(campaign.id) - 1;
    pool.cycleInFlight.set(campaign.id, left);
    if (left > 0) return;
    pool.cycleInFlight.set(campaign.id, 2);
    const finish = () => {
      const l = pool.cycleInFlight.get(campaign.id) - 1;
      pool.cycleInFlight.set(campaign.id, l);
      if (l <= 0) pool.cycleInFlight.delete(campaign.id);
    };
    pool.enqueue({ campaignId: campaign.id, weight: 1, label: `Optimize bids · ${name}`, onDone: finish, run: (agent) => optimizeBidsTask(agent, campaign) });
    pool.enqueue({ campaignId: campaign.id, weight: 1, label: `Analyze & reallocate · ${name}`, onDone: finish, run: (agent) => reallocateTask(agent, campaign, channels, period) });
  };

  for (const ch of channels) {
    const budget = Math.floor(cycleBudget * (allocation[ch] || 0));
    pool.enqueue({
      campaignId: campaign.id, weight: 1, label: `Run ${CHANNELS[ch].name} day ${period} · ${name}`,
      onDone: afterDelivery,
      run: async () => {
        await simLatency();
        const keywords = KEYWORD_CHANNELS.includes(ch)
          ? db.prepare("SELECT id, intent_score, bid_cents FROM keywords WHERE campaign_id = ? AND channel = ? AND status = 'active'").all(campaign.id, ch)
          : [];
        const creatives = db.prepare("SELECT id FROM creatives WHERE campaign_id = ? AND channel = ? AND status = 'active'").all(campaign.id, ch);
        const r = deliver({ campaignId: campaign.id, channel: ch, budgetCents: budget, keywords, creatives, avgPledgeCents: avgPledge });
        const kwUpd = db.prepare("UPDATE keywords SET impressions = impressions + ?, clicks = clicks + ?, conversions = conversions + ?, spend_cents = spend_cents + ? WHERE id = ?");
        for (const k of r.keywords) kwUpd.run(k.impressions, k.clicks, k.conversions, k.spendCents, k.id);
        const crUpd = db.prepare("UPDATE creatives SET impressions = impressions + ?, clicks = clicks + ? WHERE id = ?");
        for (const c of r.creatives) crUpd.run(c.impressions, c.clicks, c.id);
        db.prepare("INSERT INTO channel_stats (campaign_id, channel, period, impressions, clicks, conversions, spend_cents, revenue_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(campaign.id, ch, period, r.impressions, r.clicks, r.conversions, r.spendCents, r.revenueCents);
        if (limit) marketingFee.addSpend(limit.purchaseId, r.spendCents);
      },
    });
  }
}

async function optimizeBidsTask(agent, campaign) {
  await simLatency();
  const kws = db.prepare("SELECT * FROM keywords WHERE campaign_id = ? AND status = 'active'").all(campaign.id);
  const upd = db.prepare("UPDATE keywords SET bid_cents = ?, status = ? WHERE id = ?");
  let raised = 0, lowered = 0, paused = 0;
  for (const kw of kws) {
    const change = optimizeBid(kw, campaign.target_cpa_cents, Math.round(CHANNELS[kw.channel].cpc * 150));
    if (!change) continue;
    upd.run(change.bid_cents, change.status, kw.id);
    if (change.status === "paused") paused++;
    else if (change.bid_cents > kw.bid_cents) raised++;
    else lowered++;
  }
  // Pause the weakest creatives once they have enough data.
  const creatives = db.prepare("SELECT * FROM creatives WHERE campaign_id = ? AND status = 'active' AND impressions >= 500").all(campaign.id);
  const byChannel = Object.groupBy(creatives, (c) => `${c.channel}:${c.kind}`);
  let creativePaused = 0;
  for (const group of Object.values(byChannel)) {
    if (group.length < 4) continue;
    const ctr = (c) => c.clicks / c.impressions;
    const avg = group.reduce((s, c) => s + ctr(c), 0) / group.length;
    for (const c of group) if (ctr(c) < avg * 0.6) { db.prepare("UPDATE creatives SET status = 'paused' WHERE id = ?").run(c.id); creativePaused++; }
  }
  if (raised + lowered + paused + creativePaused) {
    log(agent.name, campaign.id, `Bid optimization: ${raised} raised, ${lowered} lowered, ${paused} keyword(s) paused for poor CPA, ${creativePaused} low-CTR creative(s) paused.`);
  }
}

async function reallocateTask(agent, campaign, channels, period) {
  await simLatency();
  const rows = db.prepare("SELECT channel, SUM(conversions) AS conversions, SUM(spend_cents) AS spend_cents, SUM(revenue_cents) AS revenue_cents FROM channel_stats WHERE campaign_id = ? GROUP BY channel").all(campaign.id);
  const totals = Object.fromEntries(rows.map((r) => [r.channel, r]));
  const current = db.prepare("SELECT allocation FROM campaigns WHERE id = ?").get(campaign.id);
  const prev = json.parse(current?.allocation, {});
  const caps = {};
  for (const c of channels) if (CHANNELS[c].maxDailyCents) caps[c] = Math.min(1, CHANNELS[c].maxDailyCents / campaign.daily_budget_cents);
  const next = allocateBudget(channels, totals, prev, { caps });
  db.prepare("UPDATE campaigns SET allocation = ? WHERE id = ?").run(JSON.stringify(next), campaign.id);

  const ranked = channels.map((c) => {
    const t = totals[c] || { spend_cents: 0, revenue_cents: 0, conversions: 0 };
    return { c, roas: t.spend_cents ? t.revenue_cents / t.spend_cents : 0 };
  }).sort((a, b) => b.roas - a.roas);
  const best = ranked[0], worst = ranked.at(-1);
  log(agent.name, campaign.id, `Day ${period} analysis: best channel ${CHANNELS[best.c].name} (ROAS ${best.roas.toFixed(2)}x), weakest ${CHANNELS[worst.c].name} (ROAS ${worst.roas.toFixed(2)}x). New budget split: ${channels.map((c) => `${CHANNELS[c].name} ${Math.round(next[c] * 100)}%`).join(", ")}.`);
}

// ------------------------------------------------------------------ Scheduler

export function marketingTick() {
  const campaigns = db.prepare(`
    SELECT c.* FROM campaigns c LEFT JOIN projects p ON p.id = c.project_id
    WHERE c.status = 'running' AND (c.kind = 'platform' OR p.status = 'live')
    ORDER BY c.id`).all();
  for (const c of campaigns) {
    if (!pool.ready.has(c.id)) {
      const hasKeywords = db.prepare("SELECT 1 FROM creatives WHERE campaign_id = ? LIMIT 1").get(c.id);
      if (hasKeywords && !pool.setupStarted.has(c.id)) pool.ready.add(c.id);
      else setupCampaign(c);
      continue;
    }
    runCycle(c);
  }
  pool.retireIdle();
  db.prepare("DELETE FROM agent_log WHERE id < (SELECT MAX(id) - 5000 FROM agent_log)").run();
}

let timer = null;
export function startMarketing() {
  if (timer) return;
  marketingTick();
  timer = setInterval(marketingTick, CYCLE_MS);
}
