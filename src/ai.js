// All Claude calls live here. Every function has a rule-based fallback so the
// platform keeps working (with reduced quality) when no Anthropic credentials are
// configured or the API is unreachable. aiStatus() reports which mode is active.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import { platformBrief, PLATFORM_SEEDS, platformFallbackCopy } from "./marketing/platform.js";
import * as payments from "./payments.js";

const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
// On a safety-classifier refusal the API re-runs the request on a fallback model
// chosen by refusal category, inside the same call.
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

let client = null;
let lastError = null;
let available = false;
try {
  client = new Anthropic();
} catch (err) {
  lastError = err.message;
}

// Startup probe: a free Models API call confirms credentials and model access.
export async function probeAI() {
  if (!client) return aiStatus();
  try {
    await client.models.retrieve(MODEL);
    available = true;
    lastError = null;
  } catch (err) {
    available = false;
    lastError = err instanceof Anthropic.AuthenticationError ? "No valid Anthropic credentials (set ANTHROPIC_API_KEY)."
      : err instanceof Anthropic.NotFoundError ? `Model ${MODEL} is not available to this account.`
      : err instanceof Anthropic.APIConnectionError ? "Could not reach the Anthropic API."
      : err.message;
  }
  return aiStatus();
}

export function aiStatus() {
  return { enabled: Boolean(client) && available, model: MODEL, lastError };
}

async function callClaude(params, { effort = "medium" } = {}) {
  if (!client) throw new Error("AI not configured");
  const { output_config, ...rest } = params;
  try {
    const msg = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: [FALLBACK_BETA],
      fallbacks: "default",
      ...rest,
      output_config: { effort, ...(output_config || {}) },
    });
    if (msg.stop_reason === "refusal") throw new Error("The AI declined this request.");
    lastError = null;
    available = true;
    return msg;
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      lastError = "Anthropic credentials were rejected.";
      available = false;
    } else if (err instanceof Anthropic.RateLimitError) {
      lastError = "Rate limited by the Anthropic API.";
    } else if (err instanceof Anthropic.APIConnectionError) {
      lastError = "Could not reach the Anthropic API.";
    } else {
      lastError = err.message;
    }
    throw err;
  }
}

function textOf(msg) {
  return msg.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
}

const money = (cents) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 0 })}`;

function projectBrief(p) {
  const items = (p.budget_items || []).map((b) => `- ${b.item}: ${money(Math.round(b.amount * 100))}`).join("\n") || "(none)";
  return `<project>
Title: ${p.title}
Category: ${p.category}
Funding goal: ${money(p.goal_cents)}
Duration: ${p.duration_days} days, launching ${p.launch_date || "(not set)"}
Has video: ${p.video_path ? "yes" : "no"}; photos: ${(p.photos || []).length}

Description:
${p.description}

Story:
${p.story}

Budget line items:
${items}

How the money will be spent:
${p.budget_notes}
</project>`;
}

// ---------------------------------------------------------------- Project review

const ReviewSchema = z.object({
  decision: z.enum(["approve", "needs_changes", "reject"]),
  score: z.number().describe("Overall launch-readiness score, 0-100"),
  summary: z.string().describe("2-3 sentences addressed to the creator"),
  issues: z.array(z.object({
    field: z.enum(["title", "description", "story", "budget", "goal", "media", "duration", "policy", "other"]),
    severity: z.enum(["blocker", "warning", "tip"]),
    message: z.string(),
  })),
  strengths: z.array(z.string()),
});

const REVIEW_SYSTEM = `You review crowdfunding projects for Quikfund AI before they go live. Supporters will give real money based on this page, so your job is to protect them while helping honest creators succeed.

Decide:
- "reject" only for projects that break platform policy: illegal goods or services, weapons, drugs, adult content, gambling, investment or securities offerings (promising equity or financial returns), pyramid schemes, raising money for another person's expenses without their involvement, hate, harassment, or clear signs of fraud or impersonation.
- "needs_changes" when there is any blocker: a budget that does not explain where most of the money goes, line items that do not add up to roughly the goal (within 15%), a goal wildly out of line with what is described, missing or placeholder text, photos that look unrelated to the project, or claims a supporter could not reasonably trust.
- "approve" when a supporter could understand what they are funding, why, and how the money will be used. Minor polish suggestions do not block approval; list them as "tip".

Write issue messages as specific, actionable instructions to the creator. Be fair: first-time creators with modest, honest projects should be approved.`;

function imageBlock(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const media = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif" }[ext];
  if (!media) return null;
  try {
    const data = fs.readFileSync(filePath);
    if (data.length > 5 * 1024 * 1024) return null; // API per-image limit
    return { type: "image", source: { type: "base64", media_type: media, data: data.toString("base64") } };
  } catch { return null; }
}

// Deterministic checks that run whether or not AI is available.
export function ruleChecks(p) {
  const issues = [];
  const words = (s) => (s || "").trim().split(/\s+/).filter(Boolean).length;
  if (!p.title || p.title.trim().length < 5) issues.push({ field: "title", severity: "blocker", message: "Add a title of at least 5 characters." });
  if (words(p.description) < 20) issues.push({ field: "description", severity: "blocker", message: "The description should be at least 20 words." });
  if (words(p.story) < 80) issues.push({ field: "story", severity: "blocker", message: "Tell your story in at least 80 words: who you are, what you are making and why it matters." });
  if (!p.goal_cents || p.goal_cents < 10000) issues.push({ field: "goal", severity: "blocker", message: "Set a funding goal of at least $100." });
  if (!(p.duration_days >= 30 && p.duration_days <= 60)) issues.push({ field: "duration", severity: "blocker", message: "Campaign length must be 30 to 60 days." });
  if (!p.launch_date) issues.push({ field: "duration", severity: "blocker", message: "Choose a launch date." });
  if ((p.photos || []).length === 0) issues.push({ field: "media", severity: "blocker", message: "Upload at least one photo." });
  if (!p.video_path) issues.push({ field: "media", severity: "tip", message: "Projects with a video usually raise more. Consider adding one." });
  const items = p.budget_items || [];
  const total = Math.round(items.reduce((s, b) => s + Number(b.amount || 0), 0) * 100);
  if (items.length === 0) issues.push({ field: "budget", severity: "blocker", message: "Add budget line items showing how the money will be spent." });
  else if (p.goal_cents && Math.abs(total - p.goal_cents) / p.goal_cents > 0.15) {
    issues.push({ field: "budget", severity: "blocker", message: `Budget items total ${money(total)} but the goal is ${money(p.goal_cents)}. They should be within 15% of each other.` });
  }
  if (words(p.budget_notes) < 15) issues.push({ field: "budget", severity: "blocker", message: "Explain in at least 15 words how the money will be spent." });
  return issues;
}

export async function reviewProject(p, photoPaths) {
  const ruleIssues = ruleChecks(p);
  try {
    const images = photoPaths.map(imageBlock).filter(Boolean);
    const msg = await callClaude({
      system: REVIEW_SYSTEM,
      messages: [{
        role: "user",
        content: [
          ...images,
          { type: "text", text: `${projectBrief(p)}\n\n${images.length ? `The ${images.length} image(s) above are the project's photos.` : "No photos could be attached."}\n\nAutomated checks already found these issues (include any you agree with):\n${JSON.stringify(ruleIssues)}\n\nReview this project.` },
        ],
      }],
      output_config: { format: zodOutputFormat(ReviewSchema) },
    }, { effort: "high" });
    const review = msg.parsed_output;
    if (!review) throw new Error("Review could not be parsed");
    // Rule blockers always stand, even if the model missed them.
    for (const issue of ruleIssues) {
      if (issue.severity === "blocker" && !review.issues.some((i) => i.field === issue.field && i.severity === "blocker")) {
        review.issues.push(issue);
      }
    }
    if (review.decision === "approve" && review.issues.some((i) => i.severity === "blocker")) review.decision = "needs_changes";
    return { ...review, reviewer: "ai" };
  } catch (err) {
    const blockers = ruleIssues.filter((i) => i.severity === "blocker");
    return {
      decision: blockers.length ? "needs_changes" : "approve",
      score: Math.max(0, 100 - blockers.length * 15 - (ruleIssues.length - blockers.length) * 3),
      summary: blockers.length
        ? `Your project needs ${blockers.length} change(s) before it can go live.`
        : "Your project passed the automated checks.",
      issues: ruleIssues,
      strengths: [],
      reviewer: "rules",
      note: `AI review unavailable (${aiStatus().lastError || err.message}); automated checks only.`,
    };
  }
}

// ---------------------------------------------------------------- Chatbot

const CHAT_SYSTEM = `You are Quikfund AI's help assistant. You help two kinds of people: creators (people raising money) and supporters (people backing projects). Be warm, brief, and practical. Use short paragraphs or bullet lists; no headings.

How Quikfund AI works:
- Creators sign up, create a project with a title, category, description, story, a budget (line items plus an explanation of how the money will be spent), a funding goal, a campaign length of 30-60 days, and a launch date.
- Media: exactly one optional video and up to five photos per project. At least one photo is required.
${payments.provider === "stripe"
  ? `- Before submitting a project, the creator sets up payouts with Stripe (Dashboard -> Payouts -> "Set up payouts with Stripe"). Stripe verifies their identity and Canadian bank account; it takes about 5 minutes. Quikfund AI never sees their bank details.
- Pledges are in ${payments.CURRENCY.toUpperCase()}. "Keep what you raise": creators receive what was raised even if the goal isn't reached. Backers are charged when they pledge; the money is held by Quikfund AI until the campaign ends, then each pledge is sent to the creator's Stripe account minus Stripe's card processing fee and Quikfund AI's ${payments.PLATFORM_FEE_PERCENT}% fee. Stripe then deposits it in the creator's bank on their Stripe payout schedule. The Overview tab of a project shows the payout status and amounts.`
  : `- Before a project can launch, the creator must add and verify a payout bank account: choose the bank, enter routing and account numbers, then confirm two small test deposits (under $1 each). Three wrong attempts locks that bank record and it must be added again.`}
- Every project gets an AI review before going live. The result is approve, needs changes (with specific fixes), or reject (policy violations such as illegal goods, investment offerings, or fraud). After fixing issues, the creator resubmits.
- Approved projects go live automatically on their launch date.
- Supporters pay with a credit or debit card. Creators may also back their own project; that contribution is labelled as a creator contribution.
- Projects show a projected goal that starts lower than the full goal and rises as the end date approaches or as donations come in. Creators always see their full goal on their dashboard.
- A creator can delete a project at any time before its funds are paid out (that is, while it's live or before payout at the end); every backer is then refunded in full to their original card. Refunds usually show within 5-10 business days. After payout, refund requests go to support.
- Creators can start AI marketing agents that research high-intent keywords, write hundreds of ad and post variations, run campaigns on social media, email, Google Ads, YouTube Ads, TikTok Ads and Bing Ads, optimise bids automatically, and move budget toward the channels that perform best. More agents are added automatically when the workload grows.

If you do not know something (for example, a specific project's private details or a payout date), say so and suggest the creator dashboard or contacting support@quikfundai.ca. Never ask for full card numbers, bank account numbers or passwords.`;

export async function chat(history, context) {
  const messages = history.slice(-20).map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content).slice(0, 4000) }));
  if (!messages.length || messages[messages.length - 1].role !== "user") throw new Error("Last message must be from the user");
  if (context) {
    messages.push({ role: "system", content: `The user is currently viewing this page:\n${context}` });
  }
  try {
    const msg = await callClaude({ system: CHAT_SYSTEM, messages }, { effort: "low" });
    return { reply: textOf(msg), mode: "ai" };
  } catch {
    return { reply: faqFallback(messages.filter((m) => m.role === "user").at(-1).content), mode: "faq" };
  }
}

const FAQ = [
  [/refund|delete|cancel/i, "If a creator deletes a project, every backer is refunded in full to the card they used. Refunds usually appear within 5-10 business days."],
  [/bank|payout|routing|deposit/i, "Creators add a payout bank in the dashboard: choose the bank, enter routing and account numbers, then confirm two small test deposits. The project can't launch until the bank is verified."],
  [/review|approv|reject/i, "Every project gets an AI review before going live. You'll get a list of any changes needed; fix them and resubmit."],
  [/video|photo|image|upload/i, "Each project can have one video and up to five photos. At least one photo is required."],
  [/goal|projected|target/i, "Supporters see a projected goal that starts lower and rises as the campaign nears its end or as donations come in. Creators always see the full goal."],
  [/market|ads?\b|keyword|tiktok|google|bing|youtube|email|social/i, "From your dashboard, start the AI marketing agents. They research keywords, write ad variations, optimise bids and shift budget to the channels that perform best."],
  [/card|pay|credit|debit/i, "We accept credit and debit cards. Creators can back their own project too."],
  [/day|duration|length|launch/i, "Campaigns run 30 to 60 days. You choose a launch date and the project goes live automatically once approved."],
];

function faqFallback(question) {
  const hit = FAQ.find(([re]) => re.test(question));
  return (hit ? hit[1] : "I can help with creating a project, the AI review, bank verification, payments, refunds and marketing. What would you like to know?")
    + "\n\n(The AI assistant is offline right now, so this is a standard answer.)";
}

// ---------------------------------------------------------------- Marketing content

const KeywordSeedSchema = z.object({
  seed_keywords: z.array(z.string()).describe("25-40 search phrases a likely supporter or buyer would type"),
  audiences: z.array(z.string()).describe("5-10 audience segments to target"),
  negative_keywords: z.array(z.string()).describe("10-20 terms to exclude (free, jobs, etc.)"),
});

export async function keywordSeeds(p) {
  try {
    const msg = await callClaude({
      system: "You are a paid-search strategist for crowdfunding campaigns. Favour high-intent phrases: people looking to back, pre-order, support, donate to or buy something like this project. Keep each keyword 1-5 words, lowercase, no punctuation.",
      messages: [{ role: "user", content: `${projectBrief(p)}\n\nProduce seed keywords, audiences and negative keywords for this project.` }],
      output_config: { format: zodOutputFormat(KeywordSeedSchema) },
    }, { effort: "low" });
    if (!msg.parsed_output) throw new Error("unparsed");
    return { ...msg.parsed_output, source: "ai" };
  } catch {
    const stop = new Set("a an the and or for of to in on with my our your is are be this that it we i you".split(" "));
    const words = `${p.title} ${p.category} ${p.description}`.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/)
      .filter((w) => w.length > 3 && !stop.has(w));
    const freq = {};
    for (const w of words) freq[w] = (freq[w] || 0) + 1;
    const top = Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([w]) => w);
    const seeds = [...new Set([p.category.toLowerCase(), ...top, ...top.slice(0, 6).map((w) => `${w} ${p.category.toLowerCase()}`)])];
    return { seed_keywords: seeds, audiences: [`${p.category} enthusiasts`, "crowdfunding backers", "early adopters"], negative_keywords: ["free", "jobs", "salary", "torrent", "used", "repair", "diy"], source: "rules" };
  }
}

const CreativeSchema = z.object({
  variations: z.array(z.object({
    kind: z.enum(["headline", "description", "social_post", "email", "video_script"]),
    content: z.string(),
  })),
});

const CHANNEL_SPECS = {
  google_ads: "Google responsive search ads: headlines max 30 characters, descriptions max 90 characters. 15 headlines + 6 descriptions.",
  bing_ads: "Microsoft (Bing) responsive search ads: headlines max 30 characters, descriptions max 90 characters. 15 headlines + 6 descriptions.",
  youtube_ads: "YouTube in-stream ads: 6 video_script entries (15-30 second scripts with a hook in the first 5 seconds) + 6 headlines max 40 characters.",
  tiktok_ads: "TikTok in-feed ads: 8 video_script entries (native, casual, 9-15 seconds, hook in first 2 seconds) + 8 description captions max 100 characters.",
  social: "Organic social posts for Instagram, Facebook, X and LinkedIn: 12 social_post entries of varied tone and length, each with a call to action and 1-3 hashtags.",
  email: "Email outreach: 4 email entries, each formatted as 'Subject: ...' on the first line followed by a short body (under 150 words) with a clear call to action.",
};

export async function adCreatives(p, channel, projectUrl) {
  try {
    const msg = await callClaude({
      system: "You write high-converting, honest crowdfunding marketing copy. Never invent facts, rewards, prices or deadlines that are not in the project brief. Every piece needs a clear call to action to back the project.",
      messages: [{ role: "user", content: `${projectBrief(p)}\nProject URL: ${projectUrl}\n\nWrite copy for: ${CHANNEL_SPECS[channel]}` }],
      output_config: { format: zodOutputFormat(CreativeSchema) },
    }, { effort: "low" });
    if (!msg.parsed_output) throw new Error("unparsed");
    return { variations: msg.parsed_output.variations, source: "ai" };
  } catch {
    const t = p.title.slice(0, 30);
    const base = [
      { kind: "headline", content: t },
      { kind: "headline", content: "Back This Project Today" },
      { kind: "headline", content: `Support ${p.category}`.slice(0, 30) },
      { kind: "description", content: `${p.description}`.slice(0, 87) + "..." },
    ];
    if (channel === "social") base.push({ kind: "social_post", content: `We're raising funds for ${p.title}! Every contribution helps. Back us here: ${projectUrl} #crowdfunding` });
    if (channel === "email") base.push({ kind: "email", content: `Subject: Help us launch ${p.title}\n\n${p.description}\n\nBack the project: ${projectUrl}` });
    if (channel === "youtube_ads" || channel === "tiktok_ads") base.push({ kind: "video_script", content: `Hook: What if ${p.title.toLowerCase()} existed? ... Show the project ... CTA: Back it on Quikfund AI.` });
    return { variations: base, source: "rules" };
  }
}

// ---------------------------------------------------------------- Platform marketing
// Marketing Quikfund AI itself to creators and backers.

export async function platformKeywordSeeds(audience) {
  try {
    const msg = await callClaude({
      system: "You are a paid-search strategist for a crowdfunding platform. Favour high-intent phrases from people ready to act: for creators, people looking for somewhere to raise money; for backers, people looking for projects to support. Keep each keyword 1-5 words, lowercase, no punctuation. Don't use competitor brand names except in '<brand> alternative' form.",
      messages: [{ role: "user", content: `${platformBrief(audience)}

Produce seed keywords, audiences and negative keywords for this audience.` }],
      output_config: { format: zodOutputFormat(KeywordSeedSchema) },
    }, { effort: "low" });
    if (!msg.parsed_output) throw new Error("unparsed");
    return { ...msg.parsed_output, source: "ai" };
  } catch {
    const { exact_phrases, ...seeds } = PLATFORM_SEEDS[audience];
    return { ...seeds, phrases: exact_phrases, source: "rules" };
  }
}

export async function platformCreatives(audience, channel, url) {
  try {
    const msg = await callClaude({
      system: "You write high-converting, honest marketing copy for a crowdfunding platform. Only claim what the platform brief states. Never mention competitors by name in ad copy. Every piece needs a clear call to action.",
      messages: [{ role: "user", content: `${platformBrief(audience)}
Landing page: ${url}

Write copy for: ${CHANNEL_SPECS[channel]}` }],
      output_config: { format: zodOutputFormat(CreativeSchema) },
    }, { effort: "low" });
    if (!msg.parsed_output) throw new Error("unparsed");
    return { variations: msg.parsed_output.variations, source: "ai" };
  } catch {
    return { variations: platformFallbackCopy(audience, channel, url), source: "rules" };
  }
}
