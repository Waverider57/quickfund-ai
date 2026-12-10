// Marketing content for FundFast AI itself (platform campaigns), as opposed to
// marketing an individual project. Two audiences:
//   creators - people who want to raise money for an idea (conversion: sign-up)
//   backers  - people looking for projects to support (conversion: sign-up / first pledge)
//
// The brief is what Claude is allowed to claim. It lists only features the
// platform actually has. Don't add fee, payout-speed or success-rate claims here
// until they're true and published.

export const AUDIENCES = {
  creators: { label: "Creators", conversion: "creator sign-up", path: "#/signup" },
  backers: { label: "Backers", conversion: "new backer", path: "#/" },
};

const FACTS = `- FundFast AI is a crowdfunding website.
- Creators set up a project page with a description, their story, 1 video and up to 5 photos, and a budget showing how the money will be spent.
- Creators choose their funding goal, a campaign length of 30 to 60 days, and a launch date.
- An AI reviews every project before it goes live and tells the creator what to fix.
- Creators set up payouts through Stripe, which verifies their identity and bank account, before submitting a project. When the campaign ends, the money raised is paid out to the creator.
- Built-in AI marketing tools research keywords for a project and write ad headlines, ad descriptions, social media posts, emails and video scripts for Google, Bing, YouTube, TikTok, social media and email.
- Supporters pay by credit or debit card and can pledge anonymously.
- Creators can sign in with a fingerprint, face or device PIN.
- If a creator deletes their project, every backer is refunded to the card they used.
- Creators can contribute to their own project.
- An AI assistant answers questions from creators and supporters at any time.`;

export function platformBrief(audience) {
  const who = audience === "creators"
    ? "Audience: people with an idea, product, creative work or cause who want to raise money online. Goal: get them to create an account and start a project."
    : "Audience: people who like discovering and supporting new ideas and independent creators. Goal: get them to browse live projects and back one.";
  return `<platform>
Name: FundFast AI
${FACTS}
</platform>
${who}
Do not claim anything that isn't in the facts above: no fees or "free", no payout timings, no success rates, no numbers of users or projects, no awards.`;
}

export const PLATFORM_SEEDS = {
  creators: {
    seed_keywords: [
      "crowdfunding", "crowdfunding campaign", "crowdfunding site", "fundraiser", "fundraising",
      "fundraising campaign", "online fundraiser", "fundraising website", "crowdfunding for startups",
      "crowdfunding for artists", "product crowdfunding", "ai crowdfunding",
    ],
    // Complete searches, used as-is. Competitor names appear only as search
    // keywords, never in ad text.
    exact_phrases: [
      "raise money online", "raise money for my idea", "raise money for a project", "fund my project",
      "how to crowdfund a product", "where to crowdfund", "kickstarter alternative", "gofundme alternative",
      "indiegogo alternative", "sites like kickstarter", "sites like gofundme",
    ],
    audiences: ["first-time founders", "indie product makers", "artists and musicians", "game developers", "community organisers", "small business owners"],
    negative_keywords: ["jobs", "salary", "career", "internship", "login", "scam", "lawsuit", "grant", "loan", "pdf", "course", "statistics", "wikipedia"],
  },
  backers: {
    seed_keywords: [
      "crowdfunding projects", "crowdfunding campaigns", "fundraisers", "new inventions", "new gadgets",
      "indie projects", "creative projects", "independent creators", "community projects", "startup projects",
      "new product ideas", "indie games", "art projects", "music projects",
    ],
    exact_phrases: ["projects to back", "crowdfunding projects to support", "cool things to back", "new kickstarter style projects"],
    audiences: ["early adopters", "gadget enthusiasts", "arts supporters", "indie game players", "community-minded donors"],
    negative_keywords: ["jobs", "salary", "login", "scam", "lawsuit", "start", "create", "how to", "pdf", "course", "statistics", "wikipedia"],
  },
};

const h = (content) => ({ kind: "headline", content });
const d = (content) => ({ kind: "description", content });
const post = (content) => ({ kind: "social_post", content });
const email = (content) => ({ kind: "email", content });
const video = (content) => ({ kind: "video_script", content });

const SEARCH = {
  creators: [
    h("Start Your Crowdfunding Today"), h("Create a Project in Minutes"), h("AI Reviews Your Page First"),
    h("Built-In AI Marketing Agents"), h("Ads on Google, TikTok & More"), h("Raise Money for Your Idea"),
    h("30 to 60 Day Campaigns"), h("Get AI Feedback Before Launch"), h("Crowdfunding With AI Help"),
    h("Add a Video and 5 Photos"), h("24/7 AI Help for Creators"), h("FundFast AI Crowdfunding"),
    h("Turn Your Idea Into a Project"), h("Credit & Debit Cards Accepted"), h("Pick Your Own Launch Date"),
    d("FundFast AI reviews your project before it goes live, so you launch a stronger page."),
    d("AI marketing agents can run your ads on Google, Bing, YouTube, TikTok, social and email."),
    d("Set your goal, pick a 30-60 day campaign and a launch date. Backers pay by card."),
    d("Agents find high-intent keywords, test ad variations and move budget to what works."),
    d("Questions? Our AI assistant helps creators any time, from first draft to launch."),
    d("Tell your story with a video, 5 photos and a clear budget. Start your project today."),
  ],
  backers: [
    h("Discover Projects to Back"), h("Back Ideas You Believe In"), h("Every Project Is AI-Reviewed"),
    h("Support Independent Creators"), h("Refunds If a Project Is Pulled"), h("Pay by Credit or Debit Card"),
    h("Find Your Next Favorite Idea"), h("Fund New Ideas Today"), h("Help a Project Reach Its Goal"),
    h("FundFast AI Crowdfunding"), h("Browse Live Campaigns"), h("Questions? Ask Our AI Helper"),
    h("Back a Project in Minutes"), h("Every Pledge Helps"), h("See What Creators Are Building"),
    d("Browse live crowdfunding projects and back the ones you believe in by credit or debit."),
    d("Every project is reviewed by AI before it goes live, and creators verify their bank."),
    d("If a creator deletes their project, every backer is refunded to their original card."),
    d("Pledge by credit or debit card in a few steps. Back anonymously if you prefer."),
    d("Have a question about a project? Our AI assistant can help you at any time."),
    d("Discover new ideas from independent creators and help them reach their goal."),
  ],
};

const SOCIAL = {
  creators: (url) => [
    post(`Got an idea that needs funding? Build your project page on FundFast AI, get AI feedback before you launch, and go live on the date you choose. ${url} #crowdfunding #startup`),
    post(`Most campaigns struggle with marketing. FundFast AI has built-in AI agents that can run your ads on Google, Bing, YouTube, TikTok, social and email, and move budget to what's working. ${url} #crowdfunding #marketing`),
    post(`Not sure your campaign page is ready? Every FundFast AI project gets an AI review that tells you exactly what to fix before it goes live. ${url} #creators`),
    post(`Video, 5 photos, your story and a clear budget: everything backers want to see, in one page. Start your FundFast AI project today. ${url} #crowdfunding`),
  ],
  backers: (url) => [
    post(`Looking for something new to support? Browse live projects on FundFast AI and back the ideas you believe in. ${url} #crowdfunding #supportcreators`),
    post(`Every project on FundFast AI is reviewed by AI before it goes live, and creators verify their bank account. Find one to back today. ${url} #crowdfunding`),
    post(`Back a project with your credit or debit card in a few steps. If a creator deletes their project, every backer is refunded to their card. ${url} #crowdfunding`),
    post(`Independent creators are building new things right now. See what's live on FundFast AI. ${url} #indie #crowdfunding`),
  ],
};

const EMAIL = {
  creators: (url) => [
    email(`Subject: Your idea, funded: start a project on FundFast AI\n\nHi,\n\nIf you've been waiting for the right moment to raise money for your idea, FundFast AI makes it simpler. Build your page with a video, photos, your story and a budget, choose a 30 to 60 day campaign and a launch date, and our AI reviews everything before it goes live.\n\nOnce you launch, built-in AI marketing agents can run your ads across Google, Bing, YouTube, TikTok, social and email.\n\nStart your project: ${url}`),
    email(`Subject: Launch with a stronger campaign page\n\nHi,\n\nBackers decide fast. FundFast AI's AI review checks your project before it goes live and tells you exactly what to improve: your story, your budget, your photos.\n\nHave a question while you set up? Our AI assistant is available any time.\n\nCreate your account: ${url}`),
  ],
  backers: (url) => [
    email(`Subject: New ideas worth backing\n\nHi,\n\nCreators on FundFast AI are raising money for new projects right now. Every project is reviewed by AI before it goes live, and you can pledge by credit or debit card in a few steps.\n\nIf a creator deletes their project, every backer is refunded to the card they used.\n\nBrowse live projects: ${url}`),
    email(`Subject: Help a creator reach their goal\n\nHi,\n\nA single pledge can be what gets an idea over the line. Find a FundFast AI project you believe in and back it, anonymously if you prefer.\n\nSee what's live: ${url}`),
  ],
};

const VIDEO = {
  creators: [
    video("HOOK (0-3s): \"Got an idea but no money to build it?\"\nBODY: Screen recording: create a project, add a video and photos, write your story and budget. Show the AI review returning tips.\nCTA: \"Start your project on FundFast AI. AI checks it before launch and can run your ads too.\""),
    video("HOOK (0-3s): \"Your campaign page, reviewed by AI before anyone sees it.\"\nBODY: Show a draft getting 'needs changes', the creator fixing it, then 'approved'.\nCTA: \"Launch a stronger campaign. FundFast AI.\""),
    video("HOOK (0-3s): \"What if your crowdfunding campaign marketed itself?\"\nBODY: Show the marketing dashboard: keywords found, ad variations, budget moving to the best channel.\nCTA: \"Built-in AI marketing agents. Start on FundFast AI.\""),
  ],
  backers: [
    video("HOOK (0-3s): \"Want to see what people are building right now?\"\nBODY: Quick scroll through live project cards with progress bars.\nCTA: \"Find one to back on FundFast AI.\""),
    video("HOOK (0-3s): \"Back an idea in under a minute.\"\nBODY: Show opening a project, choosing an amount, paying by card.\nCTA: \"Every project is AI-reviewed. Browse FundFast AI.\""),
  ],
};

// Fallback copy for a channel when Claude isn't available.
export function platformFallbackCopy(audience, channel, url) {
  switch (channel) {
    case "google_ads":
    case "bing_ads":
      return SEARCH[audience];
    case "youtube_ads":
      return [...VIDEO[audience], ...SEARCH[audience].filter((v) => v.kind === "headline").slice(0, 6)];
    case "tiktok_ads":
      return [...VIDEO[audience], ...SEARCH[audience].filter((v) => v.kind === "description")];
    case "social":
      return SOCIAL[audience](url);
    case "email":
      return EMAIL[audience](url);
    default:
      return [];
  }
}
