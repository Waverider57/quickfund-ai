# Quickfund AI

A crowdfunding platform with AI project review, an AI help chatbot, and auto-scaling AI marketing agents.

## Run it

Requires Node.js 22.13 or newer.

```bash
npm install
npm start          # http://localhost:3000
npm test           # unit tests
```

You don't need to configure anything for a local demo. Copy `.env.example` to `.env` to turn on the real services:

| Setting | What it enables | Without it |
|---|---|---|
| `ANTHROPIC_API_KEY` | Claude reviews projects (including photos), answers chat, researches keywords, writes ad copy | Rule-based review, FAQ chatbot, template copy |
| `STRIPE_SECRET_KEY` + `STRIPE_PUBLISHABLE_KEY` | Real credit/debit card payments and refunds through Stripe (3-D Secure supported) | Demo payments: card format is checked, no money moves |
| `ADMIN_EMAILS` | The **Platform marketing** page, where admins market Quickfund AI itself | No one can run platform campaigns |

A banner at the top of every page shows which features are running in demo or simulation mode.

## Features

| Requirement | Where |
|---|---|
| 1 video + up to 5 photos | `POST /api/projects/:id/media` in [server.js](server.js). Photos: JPG/PNG/WEBP/GIF, max 10 MB. Video: MP4/WEBM/MOV, max 200 MB. At least one photo is required to launch. |
| Description, story, budget + spending explanation, goal | Project editor (`#/edit/:id`). Budget line items must add up to within 15% of the goal. |
| 30–60 day campaigns, launch date | Validated on save. Approved projects go live automatically on the launch date (scheduler in [server.js](server.js)). |
| AI review before going live | [src/ai.js](src/ai.js) `reviewProject`: deterministic checks plus a Claude review of the text and photos. The result is approve, needs changes or reject, with field-level fixes. Editing an approved project sends it back for review. |
| Delete project → backers refunded | `DELETE /api/projects/:id` refunds every pledge to its original card first. If any refund fails, the project is **not** deleted, so no backer is left without a refund. |
| Creator can fund their own project | Allowed; shown publicly as a "creator contribution". |
| Credit or debit cards | [src/payments.js](src/payments.js). With Stripe, the card number never touches this server. |
| Creator selects a bank, system verifies it | [src/banks.js](src/banks.js): ABA routing checksum → routing number matches the chosen bank → two micro-deposits the creator must confirm (3 attempts). Projects can't be submitted without a verified bank. |
| AI chatbot for creators and supporters | Floating chat on every page; it knows which project page you're viewing. |
| Projected goal that rises over time | [src/goal.js](src/goal.js): supporters see a goal that starts at 35% of the real goal and rises toward 100% by the end date. It always stays at least 25% above the amount raised. Creators see the real goal on their dashboard. |
| Creator reports | Project → Manage → **Reports**, built in [src/reports.js](src/reports.js): totals, average and median pledge, funding per day, pledge sizes, top countries and states, every backer ranked by total given (with state/province and country, CSV export), and a map of where the top 100 backers are. |
| AI marketing agents | [src/marketing/](src/marketing/), see below. |

## Reports

The pledge form asks every backer for their country, and for a state or province in the US, Canada and Australia (free text elsewhere, optional). Only the creator sees it, in reports. It's never shown on the project page.

- **Backers by amount:** one row per backer (same email = same person), largest total first. Backers who hid their name publicly are marked "anonymous", but the creator still sees the name, as on other platforms.
- **Map:** the top 100 backers, one circle per state/province (or country when no state was given), sized by amount. Markers sit at the region's centre, not an address. Region centres are in [src/geo.js](src/geo.js). The map uses Leaflet (served from `node_modules`) with OpenStreetMap tiles.
- Refunded pledges are left out. Pledges made before locations were collected show as "Not given".

## Marketing agents

Channels: Google Ads, Bing Ads, YouTube Ads, TikTok Ads, social media, email.

1. **Keyword research.** Claude produces seed keywords, audiences and negative keywords. [keywords.js](src/marketing/keywords.js) expands them into hundreds of variations (high-intent modifiers × match types), each with an intent score that sets its starting bid.
2. **Creative variations.** Claude writes copy for each channel: search headlines and descriptions, video scripts, social posts and emails.
3. **Automatic bid optimisation** ([optimizer.js](src/marketing/optimizer.js)):
   - Bids move toward the target cost per backer, by at most ±30% per day.
   - Keywords that spend twice the target cost per backer with no conversions are paused.
   - Low-click ads are paused.
4. **Cross-channel budget allocation.** Thompson sampling on conversions per dollar sends more budget to the channels that work, while every channel keeps a small share for testing. Capacity limits apply, for example the size of an email list.
5. **Auto-scaling** ([agents.js](src/marketing/agents.js)):
   - Each agent handles `AGENT_CAPACITY` units of work at once.
   - When an agent's work backs up, a new agent is spawned (up to `MAX_MARKETING_AGENTS`). The new agent takes over one of the overloaded agent's campaigns.
   - Idle agents retire.
   - The project's **Manage → Agents** tab shows this live.

### Two kinds of campaign

The same agents market two things, from one shared, auto-scaling pool:

| Campaign | Who runs it | Goal | Where |
|---|---|---|---|
| **Project campaign** | The project's creator | Bring backers to that project | Project → Manage → Marketing |
| **Platform campaign: creators** | Admins | Get people with an idea to sign up and start a project | Platform marketing → Creators |
| **Platform campaign: backers** | Admins | Get people to browse and back live projects | Platform marketing → Backers |

Platform campaigns ([platform.js](src/marketing/platform.js)) differ from project campaigns in three ways:
- **Keywords** use audience-specific modifiers, for example "start a crowdfunding campaign" for creators and "back indie projects" for backers. Complete searches such as "raise money online" or "kickstarter alternative" are used as they are, without modifiers.
- **Facts:** Claude may only claim what's in the platform brief, which lists the real features. There are no fee, payout-time or success-rate claims, and competitor names never appear in ad text.
- **Value:** a conversion is a sign-up, and you set what one is worth.

To set up an admin, sign up, put that email in `ADMIN_EMAILS`, and restart. **Platform marketing** then appears in the nav. There's no email verification, so register the admin email before you add it.

**Export (CSV):** every campaign has **Export keywords** and **Export ad copy** buttons. They give you the agents' keyword list (channel, match type, intent and starting max CPC) and every ad variation, ready to load into Google Ads Editor, Microsoft Advertising and the others. [marketing-kit/](marketing-kit/) holds a sample export of both platform campaigns.

**Important: ad channels run in simulation mode.** Spend, clicks and conversions are modelled. No ad money is spent, and simulated conversions never create pledges. Live ads need a developer account, approval and OAuth credentials for each platform, connected in `deliver()` in [channels.js](src/marketing/channels.js):
- Google Ads API (also covers YouTube)
- Microsoft Advertising API
- TikTok Marketing API
- Meta Graph API
- An email service provider

`MARKETING_CYCLE_MS` sets how often one "ad day" runs (30 s by default, for demos). In production, set it to a real interval such as hourly.

## Before taking real money

- **Payouts:** payment collection and refunds work with Stripe. Paying creators out to their verified bank needs Stripe Connect (or similar), and the demo micro-deposits must be replaced with real ones or with Plaid Auth.
- **Legal and compliance:** you need terms of service, a refund policy, KYC on creators (Stripe Connect handles most of this), and tax reporting (1099-K).
- **Projected goal:** showing supporters a lower goal than the real one should be disclosed in your terms.
- **Infrastructure:** SQLite and local file uploads suit a single server. For scale, move to Postgres and object storage (S3 or similar).
- **Security:** put HTTPS in front and set `NODE_ENV=production` (this makes cookies secure-only).
