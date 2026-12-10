// Terms of Service, Refund Policy and Privacy Policy pages.
// Plain-language drafts: have a Canadian lawyer review them before launch.
//
// Fill these in before going live:
export const LEGAL = {
  operator: "FundFast AI",             // legal name of the business that runs the site (e.g. "1234567 Alberta Ltd.")
  province: "Alberta",                 // province whose laws govern the Terms
  supportEmail: "support@fundfastai.ca",
  updated: "December 6, 2026",
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function legalPage(kind, config) {
  const fee = config?.platformFeePercent ?? 5;
  const cur = String(config?.currency || "cad").toUpperCase();
  const mail = `<a href="mailto:${esc(LEGAL.supportEmail)}">${esc(LEGAL.supportEmail)}</a>`;
  const op = esc(LEGAL.operator);
  // AI marketing packages (only described once they're on sale).
  const mp = config?.marketingPackages?.enabled ? config.marketingPackages : null;
  const mpMin = mp ? `$${(mp.minCents / 100).toFixed(2)} ${cur}` : "";
  const pages = {
    terms: {
      title: "Terms of Service",
      body: `
<p>These Terms are an agreement between you and ${op} ("FundFast AI", "we", "us"). By creating an account, launching a project or backing a project on fundfastai.ca, you agree to them. If you don't agree, don't use the site.</p>

<h2>1. What FundFast AI is</h2>
<p>FundFast AI is a crowdfunding platform. Creators raise money for projects; backers pledge money to support them. We provide the website, process pledges through our payment provider, Stripe, and send funds to creators. <strong>We are not a party to any promise between a creator and a backer</strong>, and we don't guarantee that any project will be completed or that any reward will be delivered.</p>

<h2>2. Accounts</h2>
<ul>
  <li>You must be at least 18 years old, or the age of majority where you live, to create an account.</li>
  <li>Give accurate information and keep your password secure. You're responsible for activity on your account.</li>
  <li>We may suspend or close accounts that break these Terms, put others at risk, or are used for fraud.</li>
</ul>

<h2>3. Creators</h2>
<ul>
  <li><strong>Payouts.</strong> To receive funds you must set up payouts with Stripe, which verifies your identity and bank account. You must accept Stripe's Connected Account Agreement. We never see your bank details.</li>
  <li><strong>Review.</strong> Every project is reviewed (with the help of AI) before it goes live. We may ask for changes, refuse a project, or remove a live project that breaks these Terms or the law.</li>
  <li><strong>Honesty.</strong> Your project page, story, budget and media must be truthful and must be yours to use. Describe clearly what the money is for.</li>
  <li><strong>Keep what you raise.</strong> You receive the pledges made to your project even if it doesn't reach its goal.</li>
  <li><strong>Fees.</strong> When your campaign ends, each pledge is sent to your Stripe account minus Stripe's card processing fee and FundFast AI's ${fee}% platform fee. Stripe then deposits it to your bank on its payout schedule.</li>
  <li><strong>Your obligations to backers.</strong> You must use the funds as described, keep backers informed, and do your best to deliver what you promised. If you can't, you must tell backers and offer a fair resolution, including refunds where appropriate.</li>
  <li><strong>Taxes.</strong> You are responsible for any taxes on funds you receive.</li>
  <li><strong>Backer information.</strong> You can see your backers' names and email addresses. Use them only to communicate about your project, never sell or share them, and follow Canada's anti-spam law (CASL).</li>
</ul>

<h2>4. Backers</h2>
<ul>
  <li>Your card is charged in ${cur} when you pledge. Pledges are support for a project, not a purchase from FundFast AI and not an investment. You don't receive any ownership, shares or return on your money.</li>
  <li>Creators, not FundFast AI, are responsible for their projects. Back projects you trust.</li>
  <li>Refunds are covered by our <a href="#/refunds">Refund Policy</a>.</li>
</ul>

<h2>5. Not allowed</h2>
<p>You may not use FundFast AI for: anything illegal; investment or securities offerings, equity, loans or lotteries; raising money for weapons, drugs or other regulated goods; hate, harassment or adult content; impersonating anyone; misleading or fraudulent projects; or content that infringes anyone's rights. We may remove such content and refund backers.</p>

<h2>6. AI features</h2>
<p>The site uses AI to review projects, answer help questions and generate marketing content. AI output can be wrong. Check anything it writes before relying on it; you remain responsible for your project page and any marketing run for it.</p>
${mp ? `
<h3>AI marketing packages</h3>
<p>Creators can buy AI marketing packages for a project. You choose the amount (at least ${mpMin}) and pay it up front. Each package markets your project on all available platforms for ${mp.days} days. Up to ${mp.adSpendPercent}% of what you pay is used as the package's ad budget; the rest covers card processing, AI and platform costs. A campaign <strong>never spends more than its package's ad budget</strong>: when the budget is used up, the package ends early. When a package ends, the campaign stops until you buy another. We email you when a package starts, 3 days before it ends, and when it ends. Results such as clicks or pledges aren't guaranteed. Refunds are covered by the <a href="#/refunds">Refund Policy</a>.</p>` : ""}

<h2>7. Your content</h2>
<p>You keep ownership of what you upload. You give FundFast AI a non-exclusive, royalty-free licence to host, display and promote it (including in marketing for your project or the platform) while your project is on the site.</p>

<h2>8. Liability</h2>
<p>The site is provided "as is". To the extent the law allows, FundFast AI isn't liable for indirect or consequential losses, or for the acts of creators or backers, and our total liability to you is limited to the fees we earned from your use of the site in the 12 months before the claim. Nothing in these Terms limits rights you have under consumer protection law that can't be waived.</p>

<h2>9. Changes and law</h2>
<p>We may update these Terms; we'll post the new version here with a new date, and continued use means you accept it. These Terms are governed by the laws of ${esc(LEGAL.province)} and the federal laws of Canada that apply there.</p>

<h2>10. Contact</h2>
<p>Questions: ${mail}.</p>`,
    },
    refunds: {
      title: "Refund Policy",
      body: `
<p>FundFast AI works on a <strong>keep what you raise</strong> model: backers are charged when they pledge, and creators receive the funds when the campaign ends, even if the goal isn't reached.</p>

<h2>Automatic full refunds</h2>
<ul>
  <li><strong>If a creator deletes their project before it is paid out</strong>, every backer is refunded in full, automatically, to the card they used.</li>
  <li><strong>If we remove a project</strong> before payout because it broke our <a href="#/terms">Terms</a> (for example, fraud or a prohibited project), backers are refunded in full.</li>
</ul>

<h2>Asking for a refund before the campaign ends</h2>
<p>If you change your mind or pledged by mistake, email ${mail} with the project name and the email you pledged with, before the campaign ends. We'll pass your request to the creator and, where the creator agrees or the pledge was clearly a mistake (such as a duplicate charge), refund it before payout.</p>

<h2>After the campaign is paid out</h2>
<p>Once funds have been sent to the creator, FundFast AI can no longer refund them automatically. The creator is responsible for using the funds as promised and, if they can't deliver, for offering backers a fair resolution. If you believe a project was fraudulent, contact ${mail} and we'll investigate and work with Stripe and the creator.</p>

<h2>Fees</h2>
<p>When a pledge is refunded before payout, the backer gets the <strong>full amount</strong> back. FundFast AI does not keep a fee on refunded pledges.</p>
${mp ? `
<h2>AI marketing packages (for creators)</h2>
<ul>
  <li><strong>Automatic full refund</strong> of every marketing package on a project if our AI review rejects the project, or if you delete the project before it launches.</li>
  <li><strong>Once your project is live</strong>, packages aren't refunded, because the campaign is running or ready to run. This includes a package that ends early because its ad budget was used up.</li>
  <li>If a payment went through but the package couldn't be added (for example, it was bought twice at once), it's refunded automatically.</li>
</ul>` : ""}

<h2>Timing</h2>
<p>Refunds go back to the original card. They usually appear within 5–10 business days, depending on your bank.</p>

<h2>Card disputes</h2>
<p>Please contact us before disputing a charge with your bank; it's usually faster.</p>`,
    },
    privacy: {
      title: "Privacy Policy",
      body: `
<p>This policy explains what personal information ${op} collects, why, and your choices. We follow Canada's Personal Information Protection and Electronic Documents Act (PIPEDA).</p>

<h2>What we collect</h2>
<ul>
  <li><strong>Account:</strong> your name, email address and password (stored only as a secure hash).</li>
  <li><strong>Fingerprint sign-in (optional):</strong> if you set it up, your device gives us a public key and a device type (for example "iPhone"). Your fingerprint or face never leaves your device and we never receive it.</li>
  <li><strong>Projects:</strong> what creators publish: titles, stories, budgets, photos and videos.</li>
  <li><strong>Pledges:</strong> backer name, email, amount, optional message, whether you chose to appear anonymously, and card brand, last four digits and type (credit or debit). <strong>We never see or store your full card number</strong>; Stripe handles it.</li>
  <li><strong>Payouts:</strong> creators' identity and bank details are collected and stored by Stripe, not by us. We only keep a reference to the creator's Stripe account and whether payouts are ready.</li>
  <li><strong>Help chat:</strong> messages you send to the AI assistant, to answer them.</li>
</ul>

<h2>How we use it</h2>
<ul>
  <li>To run your account, publish projects, process pledges, refunds and payouts.</li>
  <li>To review projects for safety and fraud.</li>
  <li>To send messages about your account, pledges and projects.</li>
  <li>To market projects and the platform. Ads are written from public project content; we don't upload backers' personal information to ad platforms.</li>
</ul>
<p>We don't sell personal information.</p>

<h2>Who else sees it</h2>
<ul>
  <li><strong>Creators</strong> see the name and email of each person who backs their project, so they can keep backers informed. If you pledge anonymously, your name is hidden on the public project page, but the creator still sees it.</li>
  <li><strong>The public</strong> sees project pages and backer names (unless anonymous).</li>
  <li><strong>Service providers</strong> that work for us: Stripe (payments, payouts and identity checks), Render (website hosting), and Anthropic (the AI that reviews projects, answers chat questions and writes marketing content). They may only use the information to provide their service.</li>
  <li><strong>Authorities</strong>, when the law requires it, or to prevent fraud.</li>
</ul>

<h2>Where it's stored</h2>
<p>Our service providers may store and process information outside Canada, including in the United States, where it may be accessible to authorities under local law.</p>

<h2>Cookies</h2>
<p>We use one cookie, to keep you signed in. We don't use advertising or tracking cookies.</p>

<h2>How long we keep it</h2>
<p>We keep account, project and pledge records while your account is open and as long as needed for payments, tax and legal requirements (generally up to 7 years for financial records).</p>

<h2>Your rights</h2>
<p>You can ask to see, correct or delete your personal information, or withdraw consent, by emailing ${mail}. Some records (such as completed payments) must be kept for legal reasons. If you're not satisfied with our answer, you can contact the Office of the Privacy Commissioner of Canada.</p>

<h2>Security</h2>
<p>We use encrypted connections, hashed passwords and a payment provider certified to the highest card-industry standard. No system is perfectly secure; if a breach puts you at real risk, we'll tell you and the Privacy Commissioner as the law requires.</p>

<h2>Contact</h2>
<p>Privacy questions: ${mail}.</p>`,
    },
  };
  const p = pages[kind];
  return `<article class="card legal">
    <h1>${p.title}</h1>
    <p class="muted small">Last updated ${esc(LEGAL.updated)}</p>
    ${p.body}
  </article>`;
}
