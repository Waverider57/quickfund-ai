# Quickfund AI marketing kit

These files come from the AI marketing agents running the two platform campaigns, which market Quickfund AI itself. They're exported from **Platform marketing → Export**.

| File | Contents |
|---|---|
| `quickfund-creators-keywords.csv` | 1,600 keyword placements (400 keywords × 4 search and video channels) aimed at people who want to raise money |
| `quickfund-creators-creatives.csv` | 66 ad variations for creators: search headlines and descriptions, video scripts, social posts, emails |
| `quickfund-backers-keywords.csv` | 1,600 keyword placements aimed at people looking for projects to back |
| `quickfund-backers-creatives.csv` | 64 ad variations for backers |

Before using these in a real ad account:

- **No Anthropic API key was set** when this kit was generated, so the keywords and copy come from the hand-written fallback in [src/marketing/platform.js](../src/marketing/platform.js). Set `ANTHROPIC_API_KEY` and restart the campaigns to have Claude write fresh variations.
- **Max CPC values are starting bids.** They come from keyword intent, plus a few rounds of bid changes against simulated traffic. Set real bids from your ad platform's keyword planner.
- **Keyword lists are broad on purpose.** The agents normally prune weak keywords as real data comes in. When loading them by hand, start with the exact and phrase matches that have the highest intent scores.
- **Competitor terms** ("kickstarter alternative", "sites like gofundme") are search keywords only. Competitor names never appear in the ad copy. Check each ad platform's trademark policy for your region.
- **Landing pages** use `BASE_URL`, with UTM tags (`utm_source=quickfund_agents&utm_campaign=platform_creators` or `platform_backers`). Set `BASE_URL` to your real domain before exporting again.
- **Crowdfunding ads** may need advertiser verification on some platforms, for example under Google's financial services policy in certain countries.
