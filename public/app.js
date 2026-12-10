// FundFast AI single-page front end (no build step).
import { legalPage } from "./legal.js";
const $ =(sel, root = document) => root.querySelector(sel);
const app = $("#app");
let config = null;
let pollTimer = null;
let currentProjectId = null; // for chatbot context

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (cents, digits = 0) => `$${(Number(cents || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const pct = (a, b) => (b ? Math.min(100, Math.round((a / b) * 100)) : 0);
// SQLite datetime('now') values are UTC without a zone marker.
const toDate = (v) => new Date(/^\d{4}-\d{2}-\d{2} \d/.test(v) ? v.replace(" ", "T") + "Z" : v);
const fmtDate = (iso) => (iso ? toDate(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—");
const todayStr = () => new Date().toLocaleDateString("en-CA");
const tomorrowStr = () => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toLocaleDateString("en-CA"); };
const cur = () => (config?.currency || "cad").toUpperCase();

// While a new version deploys, the host answers 502/503/504 (or the connection
// drops) for up to a minute. Our own errors always carry a JSON message, so a
// bare gateway error means "restarting", not "broken".
const UPDATING_MSG = "FundFast AI is updating. This takes about a minute.";
class UpdatingError extends Error { constructor() { super(UPDATING_MSG); this.updating = true; } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function updatingNotice(show) {
  let n = document.getElementById("updating-notice");
  if (!show) { n?.remove(); return; }
  if (n) return;
  n = document.createElement("div");
  n.id = "updating-notice"; n.className = "toast"; n.role = "status";
  n.textContent = "FundFast AI is updating. Reconnecting…";
  document.body.append(n);
}

async function api(path, opts = {}) {
  const init = { method: opts.method || "GET", headers: {} };
  if (opts.body instanceof FormData) init.body = opts.body;
  else if (opts.body !== undefined) { init.body = JSON.stringify(opts.body); init.headers["Content-Type"] = "application/json"; }
  // Only reads are retried. Anything that changes data (a pledge, a save) is
  // never repeated automatically, so nothing can happen twice.
  const retry = init.method === "GET";
  const deadline = Date.now() + 90e3;
  for (let wait = 2000; ; wait = Math.min(wait * 1.5, 8000)) {
    let res = null, data = {};
    try {
      res = await fetch(path, init);
      data = await res.json().catch(() => ({}));
    } catch { /* network dropped: treat like a gateway error */ }
    const restarting = !res || ([502, 503, 504].includes(res.status) && !data.error);
    if (!restarting) {
      updatingNotice(false);
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      return data;
    }
    if (!retry) { updatingNotice(false); throw new Error("FundFast AI is updating. In a minute, reload the page to check whether your last step went through, and try again if it didn't."); }
    if (Date.now() + wait > deadline) { updatingNotice(false); throw new UpdatingError(); }
    updatingNotice(true);
    await sleep(wait);
  }
}

function toast(msg, ms = 3500) {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg; t.role = "status";
  document.body.append(t);
  setTimeout(() => t.remove(), ms);
}

async function busy(btn, fn) {
  const label = btn.innerHTML;
  btn.disabled = true;
  try { return await fn(); }
  catch (e) { toast(e.message, 5000); }
  finally { btn.disabled = false; btn.innerHTML = label; }
}

// ------------------------------------------------------------------ layout

function renderNav() {
  const u = config.user;
  $("#nav").innerHTML = `
    <a href="#/">Discover</a>
    ${u ? `<a href="#/new">Start a project</a><a href="#/dashboard">Dashboard</a>${u.isAdmin ? `<a href="#/admin">Platform marketing</a>` : ""}<a href="#" id="logout">Sign out</a>`
        : `<a href="#/login">Sign in</a><a class="btn primary small" href="#/signup">Start a project</a>`}`;
  $("#logout")?.addEventListener("click", async (e) => {
    e.preventDefault();
    await api("/api/auth/logout", { method: "POST" });
    await loadConfig(); location.hash = "#/";
  });
  const notes = [];
  if (config.paymentProvider === "demo") notes.push("Demo payments: no real money moves (test card 4242 4242 4242 4242)");
  else if (config.stripeTestMode) notes.push("Stripe test mode: no real charges (test card 4242 4242 4242 4242)");
  if (!config.ai.enabled) notes.push("AI offline: using rule-based review and FAQ answers");
  $("#demo-banner").hidden = notes.length === 0;
  $("#demo-banner").textContent = notes.join(" · ");
}

async function loadConfig() {
  config = await api("/api/config");
  renderNav();
}

function progressBlock(p) {
  const goal = p.displayedGoalCents;
  return `
    <div class="progress" aria-label="Funding progress"><div style="width:${pct(p.raisedCents, goal)}%"></div></div>
    <div class="row small"><strong>${money(p.raisedCents)}</strong><span class="muted">raised of ${money(goal)} goal</span>
      <span class="spacer"></span><span class="muted">${p.status === "ended" ? "Ended" : `${p.daysLeft} days left`}</span></div>`;
}

// ------------------------------------------------------------------ pages

// Share of completed campaigns that reached their goal.
function completedFigure(s) {
  if (!s.completedCount) {
    return `<div class="card stat-figure"><div class="muted small">Completed projects</div>
      <div class="stat-big">—</div><p class="small muted" style="margin:0">No campaigns have finished yet. The success rate appears here once the first one ends.</p></div>`;
  }
  return `<div class="card stat-figure" role="figure" aria-label="${s.fundedPercent}% of completed projects reached their goal">
    <div class="muted small">Completed projects that reached their goal</div>
    <div class="stat-big">${s.fundedPercent}%</div>
    <div class="progress" aria-hidden="true"><div style="width:${s.fundedPercent}%"></div></div>
    <p class="small muted" style="margin:.4rem 0 0">${s.fundedCount} of ${s.completedCount} completed project${s.completedCount === 1 ? "" : "s"} · ${s.liveCount} live now</p>
  </div>`;
}

function projectCard(p) {
  const done = p.status === "ended";
  const reached = done && p.displayedGoalCents > 0 && p.raisedCents >= p.displayedGoalCents;
  return `
      <a class="card project-card" href="#/project/${p.id}">
        <div class="thumb" style="background-image:url('${esc(p.photos[0] || "")}')"></div>
        <div class="body">
          <span class="muted small">${esc(p.category)} · by ${esc(p.creatorName)}</span>
          <h3>${esc(p.title)}</h3>
          ${done ? `<span><span class="pill ${reached ? "live" : ""}">${reached ? "Goal reached" : "Ended"}</span>${p.endAt ? ` <span class="muted small">${fmtDate(p.endAt)}</span>` : ""}</span>` : ""}
          <p class="muted small" style="margin:0">${esc(p.description.slice(0, 120))}${p.description.length > 120 ? "…" : ""}</p>
          <span class="spacer"></span>
          ${progressBlock(p)}
        </div>
      </a>`;
}

async function pageHome(tab = "live") {
  const [projects, stats] = await Promise.all([api(`/api/projects?status=${tab === "completed" ? "ended" : "live"}`), api("/api/stats")]);
  const empty = tab === "completed"
    ? `<div class="card"><p style="margin:0">No completed projects yet. Finished campaigns will be listed here.</p></div>`
    : `<div class="card"><p style="margin:0">No live projects yet. <a href="#/new">Be the first to launch one.</a></p></div>`;
  app.innerHTML = `
    <section class="hero">
      <h1>Fund ideas, fast. Get there with AI.</h1>
      <p>Launch a crowdfunding project in minutes. Our AI reviews your page before it goes live, answers your questions, and runs your marketing across search, video, social and email.</p>
      <div class="row"><a class="btn primary" href="#/new">Start a project</a><a class="btn" href="#/projects">Browse projects</a></div>
    </section>
    ${completedFigure(stats)}
    <nav class="tabs" id="projects" style="margin-top:1.5rem">
      <button data-tab="live" class="${tab === "live" ? "active" : ""}">Live projects (${stats.liveCount})</button>
      <button data-tab="completed" class="${tab === "completed" ? "active" : ""}">Completed projects (${stats.completedCount})</button>
    </nav>
    ${projects.length ? `<div class="grid">${projects.map(projectCard).join("")}</div>` : empty}`;
  app.querySelector(".tabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]"); if (!b) return;
    location.hash = b.dataset.tab === "completed" ? "#/completed" : "#/projects";
  });
}

async function pageProject(id) {
  const p = await api(`/api/projects/${id}`);
  currentProjectId = p.id;
  const media = [...(p.video ? [{ type: "video", src: p.video }] : []), ...p.photos.map((src) => ({ type: "img", src }))];
  const budgetTotal = p.budgetItems.reduce((s, b) => s + Number(b.amount), 0);
  app.innerHTML = `
    ${p.isOwner && p.status !== "live" ? `<div class="notice warn" style="margin-bottom:1rem">Preview: this project is <strong>${esc(p.status.replace("_", " "))}</strong> and not public yet. <a href="#/edit/${p.id}">Edit project</a></div>` : ""}
    <p class="muted small">${esc(p.category)} · by ${esc(p.creatorName)}</p>
    <h1>${esc(p.title)}</h1>
    <p class="muted" style="font-size:1.1rem">${esc(p.description)}</p>
    <div class="two-col">
      <div class="stack">
        <div>
          <div class="gallery-main" id="gallery-main"></div>
          <div class="thumbs" id="thumbs">${media.length > 1 ? media.map((m, i) => `<button data-i="${i}" aria-label="Show media ${i + 1}" style="${m.type === "img" ? `background-image:url('${esc(m.src)}')` : ""}">${m.type === "video" ? "▶ Video" : ""}</button>`).join("") : ""}</div>
        </div>
        <section class="card"><h2>Story</h2><div style="white-space:pre-wrap">${esc(p.story)}</div></section>
        <section class="card">
          <h2>Budget: how the money will be spent</h2>
          <div class="table-wrap"><table>
            <thead><tr><th>Item</th><th class="num">Amount</th><th class="num">Share</th></tr></thead>
            <tbody>${p.budgetItems.map((b) => `<tr><td>${esc(b.item)}</td><td class="num">${money(b.amount * 100)}</td><td class="num">${pct(b.amount, budgetTotal)}%</td></tr>`).join("")}</tbody>
          </table></div>
        </section>
      </div>
      <aside class="stack" style="position:sticky;top:5rem">
        <div class="card stack">
          <div><div class="stat-big">${money(p.raisedCents)}</div><div class="muted">raised of ${money(p.displayedGoalCents)} goal</div></div>
          <div class="progress"><div style="width:${pct(p.raisedCents, p.displayedGoalCents)}%"></div></div>
          <div class="row"><div><strong>${p.backers}</strong> <span class="muted">backers</span></div><div><strong>${p.status === "ended" ? 0 : p.daysLeft}</strong> <span class="muted">days left</span></div></div>
          ${p.creatorContributionCents ? `<p class="small muted" style="margin:0">Includes ${money(p.creatorContributionCents)} contributed by the creator.</p>` : ""}
          ${p.status === "live" ? `<button class="btn primary" id="back-btn">${p.isOwner ? "Contribute to your project" : "Back this project"}</button>` : `<p class="muted" style="margin:0">${p.status === "ended" ? "This campaign has ended." : "Not accepting pledges yet."}</p>`}
          ${p.isOwner ? `<a class="btn" href="#/manage/${p.id}">Manage project</a>` : ""}
        </div>
        ${p.recentBackers.length ? `<div class="card"><h3>Recent supporters</h3>${p.recentBackers.map((b) => `
          <div class="issue"><div><strong>${esc(b.name)}</strong> ${b.isCreator ? '<span class="pill">creator</span>' : ""}<div class="small muted">${money(b.amountCents)} · ${fmtDate(b.createdAt)}</div>${b.message ? `<div class="small">“${esc(b.message)}”</div>` : ""}</div></div>`).join("")}</div>` : ""}
      </aside>
    </div>`;

  const showMedia = (i) => {
    const m = media[i];
    $("#gallery-main").innerHTML = !m ? `<p class="muted">No media</p>`
      : m.type === "video" ? `<video src="${esc(m.src)}" controls playsinline preload="metadata"></video>` : `<img src="${esc(m.src)}" alt="${esc(p.title)} photo">`;
    document.querySelectorAll("#thumbs button").forEach((b) => b.classList.toggle("active", Number(b.dataset.i) === i));
  };
  showMedia(0);
  $("#thumbs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) showMedia(Number(b.dataset.i)); });
  $("#back-btn")?.addEventListener("click", () => openPledgeDialog(p));
}

// ------------------------------------------------------------------ pledge

let stripeLib = null;
async function loadStripe() {
  if (stripeLib) return stripeLib;
  await new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://js.stripe.com/v3/"; s.onload = resolve; s.onerror = () => reject(new Error("Could not load Stripe"));
    document.head.append(s);
  });
  stripeLib = window.Stripe(config.stripePublishableKey);
  return stripeLib;
}

async function openPledgeDialog(p) {
  const u = config.user;
  const isStripe = config.paymentProvider === "stripe";
  const dlg = document.createElement("dialog");
  dlg.innerHTML = `
    <form method="dialog" id="pledge-form">
      <h2>${p.isOwner ? "Contribute to your project" : `Back “${esc(p.title)}”`}</h2>
      ${p.isOwner ? `<p class="notice small">Your contribution will be shown publicly as a creator contribution.</p>` : ""}
      <div class="field"><label for="amt">Amount (${cur()})</label>
        <div class="row" style="gap:.4rem;margin-bottom:.4rem">${[10, 25, 50, 100, 250].map((a) => `<button type="button" class="btn small" data-amt="${a}">$${a}</button>`).join("")}</div>
        <input id="amt" type="number" min="1" step="1" required value="25"></div>
      <div class="field"><label for="pname">Name</label><input id="pname" required value="${esc(u?.name || "")}"></div>
      <div class="field"><label for="pemail">Email for receipt</label><input id="pemail" type="email" required value="${esc(u?.email || "")}"></div>
      <div class="row" style="gap:.6rem;align-items:flex-start">
        <div class="field" style="flex:1;min-width:160px"><label for="pcountry">Country</label><select id="pcountry" required><option value="">Loading…</option></select></div>
        <div class="field" style="flex:1;min-width:160px" id="pregion-wrap"></div>
      </div>
      <p class="small muted" style="margin:-.4rem 0 .8rem">Your state and country are shared with the creator for their reports. They're never shown publicly.</p>
      <div class="field"><label for="pmsg">Message <span class="hint">(optional, shown publicly)</span></label><input id="pmsg" maxlength="280"></div>
      <div class="field"><label class="inline-options"><label><input type="checkbox" id="anon"> Hide my name publicly</label></label></div>
      <fieldset class="field" style="border:1px solid var(--line);border-radius:10px;padding:.8rem">
        <legend class="small" style="font-weight:700">Credit or debit card</legend>
        ${isStripe ? `<div id="card-element" style="padding:.6rem;border:1px solid #cfd6cf;border-radius:9px"></div>` : `
          <div class="inline-options" style="margin-bottom:.6rem"><label><input type="radio" name="funding" value="credit" checked> Credit</label><label><input type="radio" name="funding" value="debit"> Debit</label></div>
          <input id="cnum" inputmode="numeric" autocomplete="cc-number" placeholder="Card number" required style="margin-bottom:.5rem">
          <div class="row" style="gap:.5rem;flex-wrap:nowrap"><input id="cexp" placeholder="MM/YY" autocomplete="cc-exp" required><input id="ccvc" inputmode="numeric" placeholder="CVC" autocomplete="cc-csc" required></div>
          <p class="small muted" style="margin:.5rem 0 0">Demo mode: no charge is made. Try 4242 4242 4242 4242; 4000 0000 0000 0002 is declined.</p>`}
      </fieldset>
      <div id="pledge-error"></div>
      <p class="small muted" style="margin:0 0 .75rem">Your card is charged now. By pledging you agree to the <a href="#/terms" target="_blank">Terms</a> and <a href="#/refunds" target="_blank">Refund Policy</a>; the creator will see your name and email (<a href="#/privacy" target="_blank">Privacy</a>).</p>
      <div class="row"><button class="btn" value="cancel" formnovalidate>Cancel</button><span class="spacer"></span><button class="btn primary" id="pay-btn" value="default">Pledge</button></div>
    </form>`;
  document.body.append(dlg);
  dlg.showModal();
  dlg.addEventListener("close", () => dlg.remove());
  dlg.querySelectorAll("[data-amt]").forEach((b) => b.addEventListener("click", () => { $("#amt", dlg).value = b.dataset.amt; }));
  setupLocationFields(dlg).catch((e) => { $("#pledge-error", dlg).innerHTML = `<p class="notice error">${esc(e.message)}</p>`; });

  let cardEl = null;
  if (isStripe) {
    try {
      const stripe = await loadStripe();
      cardEl = stripe.elements().create("card");
      cardEl.mount($("#card-element", dlg));
    } catch (e) { $("#pledge-error", dlg).innerHTML = `<p class="notice error">${esc(e.message)}</p>`; }
  }

  $("#pledge-form", dlg).addEventListener("submit", async (e) => {
    if (e.submitter?.value === "cancel") return;
    e.preventDefault();
    const body = {
      amount: Number($("#amt", dlg).value),
      name: $("#pname", dlg).value, email: $("#pemail", dlg).value,
      message: $("#pmsg", dlg).value, anonymous: $("#anon", dlg).checked,
      country: $("#pcountry", dlg).value, region: $("#pregion", dlg)?.value || "",
    };
    await busy($("#pay-btn", dlg), async () => {
      $("#pledge-error", dlg).innerHTML = "";
      try {
        if (isStripe) {
          const { clientSecret, intentId } = await api(`/api/projects/${p.id}/pledges/intent`, { method: "POST", body });
          const result = await stripeLib.confirmCardPayment(clientSecret, { payment_method: { card: cardEl, billing_details: { name: body.name, email: body.email } } });
          if (result.error) throw new Error(result.error.message);
          body.intentId = intentId;
        } else {
          const [mm, yy] = $("#cexp", dlg).value.split("/").map((s) => s.trim());
          body.card = { number: $("#cnum", dlg).value, expMonth: mm, expYear: yy, cvc: $("#ccvc", dlg).value, funding: dlg.querySelector("[name=funding]:checked").value };
        }
        const r = await api(`/api/projects/${p.id}/pledges`, { method: "POST", body });
        dlg.close();
        toast(`Thank you! ${money(body.amount * 100)} pledged with ${r.card}.`);
        route();
      } catch (err) {
        $("#pledge-error", dlg).innerHTML = `<p class="notice error">${esc(err.message)}</p>`;
      }
    });
  });
}

let geoData = null;
async function setupLocationFields(dlg) {
  geoData ||= await api("/api/geo");
  const sel = $("#pcountry", dlg);
  const pinned = 4; // US, CA, GB, AU first
  sel.innerHTML = `<option value="">Choose…</option>` + geoData.countries.map((c, i) =>
    `${i === pinned ? '<option disabled>──────────</option>' : ""}<option value="${c.code}">${esc(c.name)}</option>`).join("");
  const guess = (navigator.language || "").split("-")[1]?.toUpperCase();
  if (guess && geoData.countries.some((c) => c.code === guess)) sel.value = guess;
  const renderRegion = () => {
    const list = geoData.regions[sel.value];
    const label = sel.value === "CA" ? "Province or territory" : "State";
    $("#pregion-wrap", dlg).innerHTML = list
      ? `<label for="pregion">${label}</label><select id="pregion" required><option value="">Choose…</option>${list.map((r) => `<option value="${r.code}">${esc(r.name)}</option>`).join("")}</select>`
      : `<label for="pregion">State / region <span class="hint">(optional)</span></label><input id="pregion" maxlength="60" autocomplete="address-level1">`;
  };
  sel.addEventListener("change", renderRegion);
  renderRegion();
}

// ------------------------------------------------------------------ auth

function pageAuth(mode) {
  const signup = mode === "signup";
  app.innerHTML = `
    <div class="card" style="max-width:420px;margin:2rem auto">
      <h1>${signup ? "Create your account" : "Sign in"}</h1>
      <form id="auth-form">
        ${signup ? `<div class="field"><label for="name">Name</label><input id="name" required autocomplete="name"></div>` : ""}
        <div class="field"><label for="email">Email</label><input id="email" type="email" required autocomplete="email"></div>
        <div class="field"><label for="password">Password</label><input id="password" type="password" minlength="8" required autocomplete="${signup ? "new-password" : "current-password"}"></div>
        ${signup ? "" : `<p class="small" style="margin:-.4rem 0 .8rem;text-align:right"><a href="#/forgot">Forgot password?</a></p>`}
        <button class="btn primary" style="width:100%">${signup ? "Create account" : "Sign in"}</button>
        ${signup ? `<p class="small muted" style="margin:.6rem 0 0">By creating an account you agree to the <a href="#/terms">Terms of Service</a> and <a href="#/privacy">Privacy Policy</a>.</p>` : ""}
      </form>
      ${!signup && passkeysSupported() ? `<div class="or-divider small muted" style="text-align:center;margin:1rem 0 .6rem">or</div>
        <button class="btn" id="passkey-btn" style="width:100%">Sign in with fingerprint or face</button>` : ""}
      <p class="small muted" style="margin-top:1rem">${signup ? `Already have an account? <a href="#/login">Sign in</a>` : `New here? <a href="#/signup">Create an account</a>`}</p>
    </div>`;
  const afterSignIn = async () => {
    await loadConfig();
    location.hash = sessionStorage.getItem("afterLogin") || "#/dashboard";
    sessionStorage.removeItem("afterLogin");
  };
  $("#passkey-btn")?.addEventListener("click", (e) => busy(e.currentTarget, async () => {
    await passkeySignIn();
    await afterSignIn();
  }));
  $("#auth-form").addEventListener("submit", (e) => {
    e.preventDefault();
    busy(e.submitter, async () => {
      await api(`/api/auth/${signup ? "signup" : "login"}`, { method: "POST", body: { name: $("#name")?.value, email: $("#email").value, password: $("#password").value } });
      await afterSignIn();
    });
  });
}

// ---- passkeys (fingerprint / face / device PIN)

const passkeysSupported = () => typeof window.PublicKeyCredential === "function";
const webauthn = () => import("/vendor/simplewebauthn/index.js");

// Turns the browser's WebAuthn errors into something a person can act on.
function passkeyMessage(err) {
  if (err?.name === "NotAllowedError" || err?.name === "AbortError") return "Fingerprint sign-in was cancelled or timed out.";
  if (err?.name === "InvalidStateError") return "This device is already set up for fingerprint sign-in.";
  return err?.message || "Fingerprint sign-in didn't work. Please try again.";
}

async function passkeySignIn() {
  const { startAuthentication } = await webauthn();
  const { options, flowId } = await api("/api/auth/passkey/options", { method: "POST", body: {} });
  let response;
  try { response = await startAuthentication({ optionsJSON: options }); }
  catch (err) { throw new Error(passkeyMessage(err)); }
  await api("/api/auth/passkey/verify", { method: "POST", body: { flowId, response } });
}

async function renderPasskeys(el) {
  if (!passkeysSupported()) {
    el.innerHTML = `<div class="card"><p class="muted" style="margin:0">This browser doesn't support fingerprint sign-in.</p></div>`;
    return;
  }
  const list = await api("/api/passkeys");
  el.innerHTML = `
    <div class="card stack">
      <p style="margin:0">Sign in with your fingerprint, face or device PIN instead of typing your password. Your fingerprint stays on your device; FundFast AI never sees it.</p>
      ${list.length ? `<ul style="margin:0;padding-left:1.2rem">${list.map((k) => `<li class="row" style="gap:.6rem">
          <span><strong>${esc(k.name)}</strong> <span class="small muted">added ${fmtDate(k.createdAt)}${k.lastUsedAt ? ` · last used ${fmtDate(k.lastUsedAt)}` : ""}</span></span>
          <button class="btn small" data-remove-passkey="${esc(k.id)}">Remove</button></li>`).join("")}</ul>` : ""}
      <div><button class="btn primary" id="add-passkey">${list.length ? "Set up another device" : "Set up fingerprint sign-in"}</button></div>
    </div>`;
  $("#add-passkey").addEventListener("click", (e) => busy(e.currentTarget, async () => {
    const { startRegistration } = await webauthn();
    const { options, flowId } = await api("/api/passkeys/options", { method: "POST", body: {} });
    let response;
    try { response = await startRegistration({ optionsJSON: options }); }
    catch (err) { throw new Error(passkeyMessage(err)); }
    await api("/api/passkeys", { method: "POST", body: { flowId, response } });
    toast("Fingerprint sign-in is set up on this device.");
    renderPasskeys(el);
  }));
  el.querySelectorAll("[data-remove-passkey]").forEach((b) => b.addEventListener("click", (e) => {
    if (!confirm("Remove fingerprint sign-in for this device? You can still sign in with your password.")) return;
    busy(e.currentTarget, async () => {
      await api(`/api/passkeys/${encodeURIComponent(b.dataset.removePasskey)}`, { method: "DELETE" });
      renderPasskeys(el);
    });
  }));
}

function pageForgot() {
  app.innerHTML = `
    <div class="card" style="max-width:420px;margin:2rem auto">
      <h1>Reset your password</h1>
      <div id="forgot-body">
        <p class="muted">Enter the email you signed up with and we'll send you a link to choose a new password.</p>
        <form id="forgot-form">
          <div class="field"><label for="email">Email</label><input id="email" type="email" required autocomplete="email"></div>
          <button class="btn primary" style="width:100%">Send reset link</button>
        </form>
      </div>
      <p class="small muted" style="margin-top:1rem"><a href="#/login">Back to sign in</a></p>
    </div>`;
  $("#forgot-form").addEventListener("submit", (e) => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const email = $("#email").value;
      await api("/api/auth/forgot", { method: "POST", body: { email } });
      $("#forgot-body").innerHTML = `<p>If an account exists for <strong>${esc(email)}</strong>, a reset link is on its way. It works for 60 minutes.</p>
        <p class="small muted">Not there after a few minutes? Check your junk or spam folder, or email <a href="mailto:support@fundfastai.ca">support@fundfastai.ca</a>.</p>`;
    });
  });
}

function pageReset(token) {
  app.innerHTML = `
    <div class="card" style="max-width:420px;margin:2rem auto">
      <h1>Choose a new password</h1>
      <form id="reset-form">
        <div class="field"><label for="password">New password</label><input id="password" type="password" minlength="8" required autocomplete="new-password"></div>
        <div class="field"><label for="password2">Confirm new password</label><input id="password2" type="password" minlength="8" required autocomplete="new-password"></div>
        <button class="btn primary" style="width:100%">Save new password</button>
      </form>
      <p class="small muted" style="margin-top:1rem">Link expired? <a href="#/forgot">Request a new one</a></p>
    </div>`;
  $("#reset-form").addEventListener("submit", (e) => {
    e.preventDefault();
    busy(e.submitter, async () => {
      if ($("#password").value !== $("#password2").value) throw new Error("The two passwords don't match.");
      await api("/api/auth/reset", { method: "POST", body: { token, password: $("#password").value } });
      await loadConfig();
      toast("Password changed. You're signed in.");
      location.hash = "#/dashboard";
    });
  });
}

function requireLogin() {
  if (config.user) return true;
  sessionStorage.setItem("afterLogin", location.hash);
  location.hash = "#/login";
  return false;
}

// ------------------------------------------------------------------ dashboard

async function pageDashboard() {
  if (!requireLogin()) return;
  const stripeMode = config.paymentProvider === "stripe";
  const [projects, banks] = await Promise.all([api("/api/my/projects"), stripeMode ? [] : api("/api/bank-accounts")]);
  app.innerHTML = `
    <div class="row"><h1 style="margin:0">Your dashboard</h1><span class="spacer"></span><a class="btn primary" href="#/new">Start a project</a></div>
    <h2 style="margin-top:1.5rem">Projects</h2>
    ${projects.length ? `<div class="card table-wrap"><table>
      <thead><tr><th>Project</th><th>Status</th><th class="num">Raised</th><th class="num">Full goal</th><th class="num">Shown goal</th><th class="num">Days left</th><th></th></tr></thead>
      <tbody>${projects.map((p) => `<tr>
        <td><strong>${esc(p.title || "Untitled project")}</strong></td>
        <td><span class="pill ${p.status}">${esc(p.status.replace("_", " "))}</span></td>
        <td class="num">${money(p.raisedCents)}</td><td class="num">${money(p.goalCents)}</td><td class="num">${money(p.displayedGoalCents)}</td>
        <td class="num">${["live"].includes(p.status) ? p.daysLeft : "—"}</td>
        <td class="row" style="gap:.3rem;justify-content:flex-end">
          ${["draft", "needs_changes", "scheduled"].includes(p.status) ? `<a class="btn small" href="#/edit/${p.id}">Edit</a>` : ""}
          <a class="btn small" href="#/manage/${p.id}">Manage</a></td></tr>`).join("")}</tbody></table></div>`
      : `<div class="card"><p style="margin:0">You haven't created a project yet. <a href="#/new">Start one now.</a></p></div>`}
    <h2 style="margin-top:2rem">${stripeMode ? "Payouts" : "Payout bank accounts"}</h2>
    <div id="banks"></div>
    <h2 style="margin-top:2rem">Fingerprint sign-in</h2>
    <div id="passkeys"></div>`;
  renderPasskeys($("#passkeys")).catch((err) => { $("#passkeys").innerHTML = `<div class="card"><p class="muted" style="margin:0">${esc(err.message)}</p></div>`; });
  if (stripeMode) renderPayoutSetup($("#banks"));
  else renderBanks($("#banks"), banks, () => pageDashboard());
}

function renderBanks(el, banks, onChange) {
  el.innerHTML = `
    <div class="stack">
      ${banks.map((b) => `
        <div class="card">
          <div class="row"><strong>${esc(b.bankName)}</strong><span class="muted">${esc(b.accountType)} •••• ${esc(b.last4)} · routing ${esc(b.routingNumber)}</span><span class="spacer"></span><span class="pill ${b.status}">${b.status}</span></div>
          ${b.status === "pending" ? `
            <p class="small muted" style="margin:.6rem 0">We sent two small deposits (under $1 each) to this account. Enter both amounts to confirm you own it. ${b.attemptsLeft} attempt(s) left.</p>
            ${b.demoStatement ? `<div class="notice warn small" style="margin-bottom:.6rem"><strong>Demo bank statement:</strong><br>${b.demoStatement.map(esc).join("<br>")}</div>` : ""}
            <form class="row verify-form" data-id="${b.id}" style="gap:.5rem">
              <input name="a1" type="number" step="0.01" min="0.01" max="0.99" placeholder="0.00" required style="max-width:110px" aria-label="First deposit amount">
              <input name="a2" type="number" step="0.01" min="0.01" max="0.99" placeholder="0.00" required style="max-width:110px" aria-label="Second deposit amount">
              <button class="btn primary small">Verify</button>
            </form>` : ""}
        </div>`).join("")}
      <details class="card" ${banks.length ? "" : "open"}>
        <summary style="cursor:pointer;font-weight:700">Add a bank account</summary>
        <form id="bank-form" style="margin-top:1rem">
          <div class="field"><label for="bank">Bank</label><select id="bank" required><option value="">Select your bank…</option>${config.banks.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join("")}</select></div>
          <div class="field"><label for="holder">Account holder name</label><input id="holder" required autocomplete="name"></div>
          <div class="row" style="align-items:flex-start">
            <div class="field" style="flex:1;min-width:180px"><label for="routing">Routing number</label><input id="routing" inputmode="numeric" maxlength="9" required></div>
            <div class="field" style="flex:1;min-width:180px"><label for="acct">Account number</label><input id="acct" inputmode="numeric" maxlength="17" required autocomplete="off"></div>
          </div>
          <div class="field inline-options"><label><input type="radio" name="atype" value="checking" checked> Checking</label><label><input type="radio" name="atype" value="savings"> Savings</label></div>
          <p class="small muted">We check the routing number is valid and belongs to the bank you chose, then send two micro-deposits to confirm ownership.${config.paymentProvider === "demo" ? " Demo tip: Chase routing 021000021 works." : ""}</p>
          <button class="btn primary">Add and send test deposits</button>
        </form>
      </details>
    </div>`;
  $("#bank-form", el).addEventListener("submit", (e) => {
    e.preventDefault();
    busy(e.submitter, async () => {
      await api("/api/bank-accounts", { method: "POST", body: { bankId: $("#bank", el).value, holderName: $("#holder", el).value, routingNumber: $("#routing", el).value, accountNumber: $("#acct", el).value, accountType: el.querySelector("[name=atype]:checked").value } });
      toast("Bank added. Check for two small deposits.");
      onChange();
    });
  });
  el.querySelectorAll(".verify-form").forEach((f) => f.addEventListener("submit", (e) => {
    e.preventDefault();
    busy(e.submitter, async () => {
      try {
        await api(`/api/bank-accounts/${f.dataset.id}/verify`, { method: "POST", body: { amount1: f.a1.value, amount2: f.a2.value } });
        toast("Bank account verified.");
      } finally { onChange(); }
    });
  }));
}

// ------------------------------------------------------------------ editor

async function pageNew() {
  if (!requireLogin()) return;
  const { id } = await api("/api/projects", { method: "POST", body: {} });
  location.replace(`#/edit/${id}`);
}

async function pageEdit(id) {
  if (!requireLogin()) return;
  const stripeMode = config.paymentProvider === "stripe";
  const [p, banks] = await Promise.all([api(`/api/projects/${id}`), stripeMode ? [] : api("/api/bank-accounts")]);
  currentProjectId = p.id;
  if (!["draft", "needs_changes", "scheduled", "in_review"].includes(p.status)) { location.replace(`#/manage/${id}`); return; }
  const verified = banks.filter((b) => b.status === "verified");
  const items = p.budgetItems.length ? p.budgetItems : [{ item: "", amount: "" }];
  const categories = ["Technology", "Design", "Film & Video", "Music", "Games", "Food", "Art", "Publishing", "Community", "Education", "Health", "Environment", "Other"];

  app.innerHTML = `
    <div class="row"><h1 style="margin:0">${p.title ? esc(p.title) : "New project"}</h1><span class="pill ${p.status}" id="status-pill">${esc(p.status.replace("_", " "))}</span>
      <span class="spacer"></span><a class="btn small" href="#/project/${p.id}">Preview</a></div>
    ${reviewBlock(p)}
    <form id="edit-form" class="stack" style="margin-top:1rem">
      <section class="card">
        <h2>Basics</h2>
        <div class="field"><label for="title">Project title</label><input id="title" maxlength="120" value="${esc(p.title)}" required></div>
        <div class="field"><label for="category">Category</label><select id="category">${categories.map((c) => `<option ${c === p.category ? "selected" : ""}>${c}</option>`).join("")}</select></div>
        <div class="field"><label for="description">Project description <span class="hint">A short summary shown on cards and at the top of your page (20+ words).</span></label><textarea id="description" maxlength="2000" rows="3">${esc(p.description)}</textarea></div>
        <div class="field"><label for="story">Your story <span class="hint">Who you are, what you're making, why it matters, and what happens next (20+ words).</span></label><textarea id="story" rows="10">${esc(p.story)}</textarea></div>
      </section>

      <section class="card" id="media-card">${mediaCard(p)}</section>

      <section class="card">
        <h2>Funding & budget</h2>
        <div class="field"><label for="goal">Amount you need to raise (${cur()})</label><input id="goal" type="number" min="100" step="1" value="${p.goalCents ? p.goalCents / 100 : ""}">
          <p class="hint" id="goal-hint"></p></div>
        <div class="field"><label>Budget line items <span class="hint">Should add up to within 15% of your goal.</span></label>
          <div id="budget-rows">${items.map(budgetRow).join("")}</div>
          <div class="row"><button type="button" class="btn small" id="add-item">+ Add item</button><span class="spacer"></span><span class="small" id="budget-total"></span></div></div>
      </section>

      <section class="card">
        <h2>Timing</h2>
        <div class="field"><label for="duration">Campaign length</label>
          <div class="row" style="gap:.6rem;align-items:center;flex-wrap:nowrap">
            <input id="duration" type="number" min="30" max="60" step="1" inputmode="numeric" value="${p.durationDays}" style="width:6rem">
            <span class="muted">days (30 to 60)</span></div></div>
        <div class="field"><label for="launch">Launch date</label><input id="launch" type="date" min="${todayStr()}" value="${esc(p.launchDate || tomorrowStr())}" style="max-width:220px">
          <p class="hint">Once approved, your project goes live automatically on this date.</p></div>
      </section>

      ${stripeMode ? `<section class="card"><h2>Payouts</h2><div id="payout-setup"></div></section>` : `<section class="card">
        <h2>Payout bank account</h2>
        ${verified.length ? `<div class="field"><label for="bank-select">Funds will be paid to</label><select id="bank-select"><option value="">Select a verified account…</option>${verified.map((b) => `<option value="${b.id}" ${b.id === p.bankAccountId ? "selected" : ""}>${esc(b.bankName)} •••• ${esc(b.last4)}</option>`).join("")}</select></div>`
          : `<p class="notice warn">You need a verified bank account before you can submit. <a href="#/dashboard">Add one on your dashboard.</a></p>`}
      </section>`}

      <div class="row"><button class="btn" id="save-btn">Save draft</button><span class="spacer"></span>
        <button type="button" class="btn primary" id="submit-btn" ${p.status === "scheduled" ? "disabled" : ""}>Submit for AI review</button></div>
      ${p.status === "scheduled" ? `<p class="small muted" style="text-align:right" id="approved-note">Approved. Saving any change sends the project back for review.</p>` : ""}
    </form>`;

  if (stripeMode) renderPayoutSetup($("#payout-setup"), { compact: true });
  const form = $("#edit-form");
  const collect = () => ({
    title: $("#title").value, category: $("#category").value, description: $("#description").value, story: $("#story").value,
    goal: $("#goal").value || 0,
    budget_items: [...document.querySelectorAll(".budget-row")].map((r) => ({ item: r.querySelector(".bi").value, amount: r.querySelector(".ba").value })),
    duration_days: Number($("#duration").value), launch_date: $("#launch").value || null,
    bank_account_id: $("#bank-select")?.value || null,
  });
  const updateTotals = () => {
    const total = [...document.querySelectorAll(".ba")].reduce((s, i) => s + Number(i.value || 0), 0);
    const goal = Number($("#goal").value || 0);
    $("#budget-total").innerHTML = `Total: <strong>${money(total * 100)}</strong>${goal ? ` (${pct(total, goal)}% of goal)` : ""}`;
    $("#goal-hint").textContent = goal ? `Supporters will see a projected goal starting around ${money(goal * 35)} that rises toward ${money(goal * 100)} as your end date approaches or as pledges come in.` : "";
  };
  updateTotals();
  form.addEventListener("input", updateTotals);
  // Leaving the box snaps an out-of-range or blank entry to the nearest allowed length.
  $("#duration").addEventListener("change", (e) => {
    e.target.value = Math.min(60, Math.max(30, Math.round(Number(e.target.value) || p.durationDays)));
  });
  $("#add-item").addEventListener("click", () => { $("#budget-rows").insertAdjacentHTML("beforeend", budgetRow({ item: "", amount: "" })); });
  $("#budget-rows").addEventListener("click", (e) => { if (e.target.matches("[data-rm]")) { e.target.closest(".budget-row").remove(); updateTotals(); } });

  const save = () => api(`/api/projects/${p.id}`, { method: "PUT", body: collect() });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    busy($("#save-btn"), async () => { await save(); toast("Saved."); pageEdit(id); });
  });
  $("#submit-btn").addEventListener("click", (e) => busy(e.currentTarget, async () => {
    e.currentTarget.textContent = "AI is reviewing your project…";
    await save();
    const r = await api(`/api/projects/${p.id}/submit`, { method: "POST" });
    toast(r.status === "scheduled" ? "Approved! Your project is scheduled to launch." : "Review complete: a few changes are needed.");
    if (r.marketingRefundedCents) toast(`Your marketing package (${money(r.marketingRefundedCents, 2)}) has been refunded to your card.`, 8000);
    await pageEdit(id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }));

  // After a media change, redraw only the media card (not the whole form), so
  // the field being typed in keeps focus and nothing typed meanwhile is lost.
  const showMedia = (fresh) => {
    $("#media-card").innerHTML = mediaCard(fresh);
    if (fresh.status !== p.status) {
      p.status = fresh.status;
      const pill = $("#status-pill");
      pill.className = `pill ${fresh.status}`;
      pill.textContent = fresh.status.replace("_", " ");
      $("#submit-btn").disabled = fresh.status === "scheduled";
      $("#approved-note")?.remove();
    }
  };
  const mediaCardEl = $("#media-card");
  mediaCardEl.addEventListener("change", async (e) => {
    const field = e.target.id === "photo-input" ? "photos" : e.target.id === "video-input" ? "video" : null;
    if (!field || !e.target.files.length) return;
    const fd = new FormData();
    for (const f of e.target.files) fd.append(field, f);
    $("#upload-status").textContent = "Uploading…";
    try {
      await save();
      showMedia(await api(`/api/projects/${p.id}/media`, { method: "POST", body: fd }));
    } catch (err) { toast(err.message, 5000); $("#upload-status").textContent = ""; e.target.value = ""; }
  });
  mediaCardEl.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    try {
      await save();
      showMedia(b.dataset.delVideo !== undefined
        ? await api(`/api/projects/${p.id}/video`, { method: "DELETE" })
        : await api(`/api/projects/${p.id}/photos/${b.dataset.delPhoto}`, { method: "DELETE" }));
    } catch (err) { toast(err.message); }
  });
}

// The editor's "Photos & video" card. Re-rendered on its own after an upload or
// delete, so the rest of the form (and whatever field has focus) is left alone.
function mediaCard(p) {
  return `
        <h2>Photos & video</h2>
        <p class="muted small">Up to 5 photos (JPG, PNG, WEBP, max 10 MB each) and 1 video (MP4, WEBM or MOV, max 200 MB).</p>
        <div class="media-grid" id="media-grid">
          ${p.video ? `<div class="tile"><video src="${esc(p.video)}" muted style="width:100%;height:100%;object-fit:cover"></video><button type="button" class="btn small danger" data-del-video aria-label="Remove video">✕</button></div>` : ""}
          ${p.photos.map((src, i) => `<div class="tile" style="background-image:url('${esc(src)}')"><button type="button" class="btn small danger" data-del-photo="${i}" aria-label="Remove photo ${i + 1}">✕</button></div>`).join("")}
        </div>
        <div class="row" style="margin-top:.8rem">
          <label class="btn small" ${p.photos.length >= 5 ? 'aria-disabled="true" style="opacity:.5;pointer-events:none"' : ""}>Add photos (${p.photos.length}/5)<input type="file" id="photo-input" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden></label>
          <label class="btn small">${p.video ? "Replace video" : "Add video"}<input type="file" id="video-input" accept="video/mp4,video/webm,video/quicktime" hidden></label>
          <span id="upload-status" class="small muted"></span>
        </div>`;
}

function budgetRow(b) {
  return `<div class="budget-row"><input class="bi" placeholder="e.g. Manufacturing" value="${esc(b.item)}" aria-label="Budget item"><input class="ba" type="number" min="0" step="0.01" placeholder="Amount" value="${esc(b.amount)}" aria-label="Amount"><button type="button" class="btn small" data-rm aria-label="Remove item">✕</button></div>`;
}

function reviewBlock(p) {
  const r = p.review;
  if (!r) return `<p class="notice" style="margin-top:1rem">When you're ready, submit for AI review. The AI checks your story, budget, goal and photos and either approves the project or tells you exactly what to change.</p>`;
  const label = { approve: "Approved", needs_changes: "Changes needed", reject: "Not allowed on FundFast AI" }[r.decision];
  return `
    <section class="card" style="margin-top:1rem">
      <div class="row"><h2 style="margin:0">AI review</h2><span class="pill ${r.decision}">${label}</span><span class="muted small">Score ${Math.round(r.score)}/100 · ${fmtDate(p.reviewedAt)}</span></div>
      <p style="margin-top:.6rem">${esc(r.summary)}</p>
      ${r.note ? `<p class="small muted">${esc(r.note)}</p>` : ""}
      ${r.issues.length ? r.issues.map((i) => `<div class="issue"><span class="pill ${i.severity}">${i.severity}</span><div><strong>${esc(i.field)}</strong>: ${esc(i.message)}</div></div>`).join("") : ""}
      ${r.strengths?.length ? `<p class="small" style="margin-top:.8rem"><strong>Strengths:</strong> ${r.strengths.map(esc).join(" · ")}</p>` : ""}
      ${p.status === "scheduled" ? `<p class="notice" style="margin-top:.8rem">Scheduled to go live on <strong>${esc(p.launchDate)}</strong>. <a href="#/manage/${p.id}">Set up AI marketing</a> so it starts the moment you launch.</p>` : ""}
    </section>`;
}

// ------------------------------------------------------------------ manage

async function pageManage(id, tab = "overview") {
  if (!requireLogin()) return;
  const p = await api(`/api/projects/${id}`);
  currentProjectId = p.id;
  if (!p.isOwner) { location.replace(`#/project/${id}`); return; }
  app.innerHTML = `
    <div class="row"><div><p class="muted small" style="margin:0">Manage project</p><h1 style="margin:0">${esc(p.title || "Untitled project")}</h1></div>
      <span class="pill ${p.status}">${esc(p.status.replace("_", " "))}</span><span class="spacer"></span>
      <a class="btn small" href="#/project/${p.id}">View page</a>
      ${["draft", "needs_changes", "scheduled"].includes(p.status) ? `<a class="btn small" href="#/edit/${p.id}">Edit</a>` : ""}</div>
    <nav class="tabs" style="margin-top:1rem">${["overview", "reports", "backers", "marketing", "agents"].map((t) => `<button data-tab="${t}" class="${t === tab ? "active" : ""}">${t[0].toUpperCase() + t.slice(1)}${t === "marketing" ? " (AI)" : ""}</button>`).join("")}</nav>
    <div id="tab"></div>`;
  app.querySelector(".tabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]"); if (!b) return;
    history.replaceState(null, "", `#/manage/${id}/${b.dataset.tab}`);
    pageManage(id, b.dataset.tab);
  });
  const el = $("#tab");
  if (tab === "overview") return manageOverview(el, p);
  if (tab === "reports") return manageReports(el, p);
  if (tab === "backers") return manageBackers(el, p);
  if (tab === "marketing") return manageMarketing(el, p);
  if (tab === "agents") return manageAgents(el);
}

function manageOverview(el, p) {
  el.innerHTML = `
    <div class="grid">
      <div class="card"><div class="muted small">Raised</div><div class="stat-big">${money(p.raisedCents)}</div><div class="small muted">${p.backers} pledges${p.creatorContributionCents ? ` · ${money(p.creatorContributionCents)} from you` : ""}</div></div>
      <div class="card"><div class="muted small">Full goal (only you see this)</div><div class="stat-big">${money(p.goalCents)}</div><div class="progress"><div style="width:${pct(p.raisedCents, p.goalCents)}%"></div></div></div>
      <div class="card"><div class="muted small">Goal supporters see today</div><div class="stat-big">${money(p.displayedGoalCents)}</div><div class="small muted">Rises toward your full goal as the end date nears.</div></div>
      <div class="card"><div class="muted small">Timeline</div><div class="stat-big">${p.status === "live" ? `${p.daysLeft} days left` : esc(p.status.replace("_", " "))}</div><div class="small muted">${p.startAt ? `${fmtDate(p.startAt)} → ${fmtDate(p.endAt)}` : `Launch: ${esc(p.launchDate || "not set")} · ${p.durationDays} days`}</div></div>
    </div>
    ${payoutCard(p)}
    <div class="grid" style="margin-top:1.25rem">
      <section class="card stack">
        <h2>Fund your own project</h2>
        <p class="muted">You can contribute to your own campaign with a credit or debit card. It's shown publicly as a creator contribution.</p>
        ${p.status === "live" ? `<button class="btn primary" id="self-fund">Contribute</button>` : `<p class="small muted">Available once the project is live.</p>`}
      </section>
      ${p.status === "live" && (config.stripeTestMode || config.paymentProvider === "demo") ? `<section class="card stack">
        <h2>End campaign now <span class="pill needs_changes">Test mode</span></h2>
        <p class="muted">Ends this campaign immediately so you can try the payout. This can't be undone: the project moves to Completed and stops taking pledges. Not available once real payments are switched on.</p>
        <button class="btn" id="end-now-btn">End campaign now</button>
      </section>` : ""}
      <section class="card stack">
        <h2>Delete project</h2>
        ${p.payout?.paidCount ? `<p class="muted">Funds from this project have been paid out to you, so it can't be deleted with automatic refunds. Contact support if a backer needs a refund.</p>` : `
        <p class="muted">Deleting removes the project and refunds every backer in full to their original card${p.raisedCents ? ` (${money(p.raisedCents)} across ${p.backers} pledges)` : ""}. This can't be undone.</p>
        <button class="btn danger" id="delete-btn">Delete project and refund backers</button>`}
      </section>
    </div>`;
  $("#self-fund")?.addEventListener("click", () => openPledgeDialog(p));
  $("#end-now-btn")?.addEventListener("click", (e) => {
    if (!confirm(`End "${p.title}" now? It stops taking pledges and its payout is sent. This can't be undone.`)) return;
    busy(e.currentTarget, async () => {
      await api(`/api/projects/${p.id}/end-now`, { method: "POST" });
      toast("Campaign ended. Sending the payout…", 5000);
      setTimeout(() => pageManage(p.id, "overview"), 3000);
    });
  });
  $("#delete-btn")?.addEventListener("click", (e) => {
    const typed = prompt(`Type DELETE to remove "${p.title}" and refund ${p.backers} pledge(s).`);
    if (typed !== "DELETE") return;
    busy(e.currentTarget, async () => {
      const r = await api(`/api/projects/${p.id}`, { method: "DELETE" });
      const elsewhere = r.elsewhereCount ? ` ${r.elsewhereCount} pledge(s) were paid through a previous Stripe account or a test sandbox and weren't refunded here. Test pledges need no refund; refund any real ones from that account's Stripe dashboard.` : "";
      const mkt = r.marketingRefundedCents ? ` Your marketing package (${money(r.marketingRefundedCents, 2)}) was refunded.` : "";
      toast(`Project deleted. ${r.refundCount} pledge(s) refunded (${money(r.refundedCents)}).${mkt}${elsewhere}`, elsewhere || mkt ? 12000 : 6000);
      location.hash = "#/dashboard";
    });
  });
}

function payoutCard(p) {
  const s = p.payout;
  if (!s || (!s.grossCents && !s.otherModeCount)) return "";
  const status = {
    held: ["Held until your campaign ends", "Pledges are kept safe in FundFast AI's Stripe account while your campaign runs, so backers can be refunded if the project is deleted."],
    processing: ["Sending to Stripe", "Your campaign has ended. Payouts are being sent to your Stripe account."],
    waiting: ["Waiting on you", esc(s.lastError || "Finish your payout setup to receive your funds.")],
    paid: ["Paid", "Every pledge has been sent to your Stripe account. Stripe deposits it in your bank on your payout schedule."],
    none: ["—", ""],
  }[s.status];
  const row = (label, cents, note = "") => `<tr><td>${label}${note ? ` <span class="small muted">${note}</span>` : ""}</td><td class="num">${cents < 0 ? "−" + money(-cents, 2) : money(cents, 2)}</td></tr>`;
  return `<section class="card" style="margin-top:1.25rem">
    <div class="row"><h2 style="margin:0">Payout</h2><span class="pill ${s.status === "paid" ? "verified" : s.status === "waiting" ? "needs_changes" : ""}">${status[0]}</span><span class="spacer"></span>
      ${config.paymentProvider === "stripe" ? `<a class="btn small" href="#/payouts">Payout settings</a>` : ""}</div>
    <p class="small muted">${status[1]}</p>
    <div class="table-wrap"><table style="max-width:520px"><tbody>
      ${row("Pledges", s.grossCents)}
      ${row("Stripe card processing", -s.stripeFeesCents, s.stripeFeesKnown ? "" : "(some fees not known yet)")}
      ${row(`FundFast AI fee (${s.feePercent}%)`, -s.platformFeeCents)}
      <tr><td><strong>${s.status === "paid" ? "Paid to you" : "You'll receive (estimate)"}</strong></td><td class="num"><strong>${money(s.status === "paid" ? s.paidCents : s.estimatedNetCents, 2)}</strong></td></tr>
      ${s.paidCount && s.status !== "paid" ? row("Already sent", s.paidCents) : ""}
    </tbody></table></div>
    <p class="small muted" style="margin:.5rem 0 0">Amounts in ${esc(s.currency.toUpperCase())}.${s.otherModeCount ? ` ${s.otherModeCount} pledge(s) made through an earlier payment setup (demo mode or a previous Stripe account) aren't included.` : ""}</p>
  </section>`;
}

// Stripe Connect payout setup (creators receive funds into their own Stripe account).
async function renderPayoutSetup(el, { compact = false, flash = "" } = {}) {
  el.innerHTML = `<p class="muted small">Checking payout status…</p>`;
  let a;
  try { a = await api("/api/payouts/account"); }
  catch (e) { el.innerHTML = `<p class="notice error">${esc(e.message)}</p>`; return; }
  const fees = `When your campaign ends, each pledge is sent to you minus Stripe's card processing fee and FundFast AI's ${a.feePercent}% fee. Stripe then deposits it in your bank account in ${esc(a.currency.toUpperCase())}.`;
  const state = a.ready
    ? `<p class="notice" style="margin:0 0 .8rem">✓ Payouts are set up. You're ready to receive funds.</p>`
    : a.connected
      ? `<p class="notice warn" style="margin:0 0 .8rem">Your Stripe setup isn't finished${a.requirementsDue ? ` (${a.requirementsDue} item${a.requirementsDue === 1 ? "" : "s"} still needed)` : ""}. You can't submit a project until it is.</p>`
      : `<p class="notice warn" style="margin:0 0 .8rem">Set up payouts before you submit a project. Stripe verifies your identity and Canadian bank account. It takes about 5 minutes.</p>`;
  el.innerHTML = `${flash}${state}
    <div class="row">
      ${a.ready ? "" : `<button type="button" class="btn primary" id="onboard-btn">${a.connected ? "Continue Stripe setup" : "Set up payouts with Stripe"}</button>`}
      ${a.connected && a.detailsSubmitted ? `<button type="button" class="btn" id="stripe-dash-btn">Open Stripe dashboard</button>` : ""}
    </div>
    ${compact ? "" : `<p class="small muted" style="margin:.8rem 0 0">${fees}</p>`}
    ${a.testMode ? `<p class="small muted" style="margin:.5rem 0 0">Stripe test mode: use Stripe's test data during setup. No real identity checks or money.</p>` : ""}`;
  $("#onboard-btn", el)?.addEventListener("click", (e) => busy(e.currentTarget, async () => {
    const { url } = await api("/api/payouts/onboard", { method: "POST" });
    location.href = url;
  }));
  $("#stripe-dash-btn", el)?.addEventListener("click", (e) => busy(e.currentTarget, async () => {
    const { url } = await api("/api/payouts/dashboard", { method: "POST" });
    window.open(url, "_blank", "noopener");
  }));
}

async function pagePayouts(result) {
  if (!requireLogin()) return;
  app.innerHTML = `<div class="card" style="max-width:640px;margin:1rem auto"><h1>Payouts</h1><div id="payout-setup"></div>
    <p style="margin:1rem 0 0"><a href="#/dashboard">Back to dashboard</a></p></div>`;
  const flash = result === "expired" ? `<p class="notice warn" style="margin:0 0 .8rem">That setup link expired. Click the button to continue where you left off.</p>` : "";
  renderPayoutSetup($("#payout-setup"), { flash });
}

async function manageBackers(el, p) {
  const rows = await api(`/api/projects/${p.id}/pledges`);
  el.innerHTML = rows.length ? `<div class="card table-wrap"><table>
    <thead><tr><th>Date</th><th>Backer</th><th class="num">Amount</th><th>Card</th><th>Status</th><th>Message</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td>${fmtDate(r.createdAt)}</td><td>${esc(r.name)}${r.isCreator ? ' <span class="pill">you</span>' : ""}${r.anonymous ? ' <span class="pill">anonymous</span>' : ""}<div class="small muted">${esc(r.email)}</div></td>
      <td class="num">${money(r.amountCents, 2)}</td><td class="small">${esc(r.cardBrand)} ${esc(r.cardFunding)} •••• ${esc(r.cardLast4)}</td>
      <td><span class="pill ${r.status}">${r.status}</span></td><td class="small">${esc(r.message || "")}</td></tr>`).join("")}</tbody></table></div>`
    : `<div class="card"><p style="margin:0">No pledges yet.</p></div>`;
}

// ------------------------------------------------------------------ reports

async function manageReports(el, p) {
  const r = await api(`/api/projects/${p.id}/report`);
  const s = r.summary;
  if (!s.pledges) {
    el.innerHTML = `<div class="card"><h2>Reports</h2><p class="muted" style="margin:0">Reports fill in once your first pledge arrives: funding over time, pledge sizes, where your backers are, and a ranked backer list.</p></div>`;
    return;
  }
  const loc = (b) => b.countryName ? `${b.regionName ? esc(b.regionName) + ", " : ""}${esc(b.countryName)}` : `<span class="muted">Not given</span>`;
  const tile = (label, value, sub = "") => `<div class="card"><div class="muted small">${label}</div><div class="stat-big">${value}</div>${sub ? `<div class="small muted">${sub}</div>` : ""}</div>`;
  const barList = (rows, total, fmt) => `<div class="barlist">${rows.map((x) => `
      <div class="barlist-row"><span class="barlist-label">${esc(x.label)}</span>
        <span class="barlist-track"><span class="barlist-fill" style="width:${total ? Math.max(1, (x.cents / total) * 100) : 0}%"></span></span>
        <span class="barlist-val">${fmt(x)}</span></div>`).join("")}</div>`;
  const maxSize = Math.max(...r.sizes.map((x) => x.count));

  el.innerHTML = `
    <div class="grid report-tiles">
      ${tile("Raised", money(s.raisedCents), `${s.pledges} pledges from ${s.backers} backers`)}
      ${tile("Average pledge", money(s.averageCents), `Median ${money(s.medianCents)}`)}
      ${tile("Largest pledge", money(s.largestCents), `Top 10 backers gave ${s.top10SharePct}% of the total`)}
      ${tile("Countries", s.countries, s.unknownLocation ? `${s.unknownLocation} backer${s.unknownLocation === 1 ? "" : "s"} without a location` : "Every backer has a location")}
    </div>
    ${s.refundedCount ? `<p class="small muted">${s.refundedCount} refunded pledge${s.refundedCount === 1 ? "" : "s"} (${money(s.refundedCents)}) are left out of these reports.</p>` : ""}

    <section class="card" style="margin-top:1.25rem">
      <h2>Funding per day</h2>
      <div id="daily-chart" class="chart"></div>
    </section>

    <section class="card" style="margin-top:1.25rem">
      <div class="row"><h2 style="margin:0">Where your top ${r.map.topN} backers are</h2><span class="spacer"></span>
        <span class="small muted">Circle size = amount given. Click a circle for names.</span></div>
      <div id="backer-map" class="backer-map" role="img" aria-label="Map of where the top ${r.map.topN} backers are located"></div>
      ${r.map.mapped < r.map.topN ? `<p class="small muted" style="margin:.5rem 0 0">${r.map.topN - r.map.mapped} of the top ${r.map.topN} didn't give a location (pledges made before location was asked).</p>` : ""}
      <p class="small muted" style="margin:.5rem 0 0">Markers sit at the centre of the backer's state, province or country, not at an address.</p>
    </section>

    <div class="grid" style="margin-top:1.25rem">
      <section class="card"><h2>Top countries</h2>${barList(r.byCountry.slice(0, 10), s.raisedCents, (x) => `${money(x.cents)} · ${x.backers}`)}</section>
      <section class="card"><h2>Top states and provinces</h2>${barList(r.byRegion.slice(0, 10), s.raisedCents, (x) => `${money(x.cents)} · ${x.backers}`)}</section>
      <section class="card"><h2>Pledge sizes</h2>${`<div class="barlist">${r.sizes.map((x) => `
        <div class="barlist-row"><span class="barlist-label">${x.label}</span>
          <span class="barlist-track"><span class="barlist-fill" style="width:${maxSize ? Math.max(x.count ? 1 : 0, (x.count / maxSize) * 100) : 0}%"></span></span>
          <span class="barlist-val">${x.count} · ${money(x.cents)}</span></div>`).join("")}</div>`}
        <p class="small muted" style="margin:.6rem 0 0">Bars show the number of pledges in each range.</p></section>
    </div>

    <section class="card" style="margin-top:1.25rem">
      <div class="row"><h2 style="margin:0">Backers by amount</h2><span class="spacer"></span>
        <a class="btn small" href="/api/projects/${p.id}/report/backers.csv" download>Export CSV</a></div>
      <p class="small muted">Largest to smallest. A backer who pledged more than once is shown once, with their total.</p>
      <div class="table-wrap"><table>
        <thead><tr><th class="num">#</th><th>Name</th><th>State / province</th><th>Country</th><th class="num">Total</th><th class="num">Pledges</th><th>Last pledge</th></tr></thead>
        <tbody>${r.backers.slice(0, 500).map((b) => `<tr><td class="num">${b.rank}</td>
          <td>${esc(b.name)}${b.isCreator ? ' <span class="pill">you</span>' : ""}${b.anonymous ? ' <span class="pill" title="Shown as Anonymous on the project page">anonymous</span>' : ""}</td>
          <td>${b.regionName ? esc(b.regionName) : '<span class="muted">—</span>'}</td><td>${b.countryName ? esc(b.countryName) : '<span class="muted">Not given</span>'}</td>
          <td class="num">${money(b.totalCents, 2)}</td><td class="num">${b.pledges}</td><td class="small">${fmtDate(b.lastAt)}</td></tr>`).join("")}</tbody>
      </table></div>
      ${r.backers.length > 500 ? `<p class="small muted">Showing the top 500 of ${r.backers.length}. Export the CSV for everyone.</p>` : ""}
    </section>`;

  dailyChart($("#daily-chart"), r.daily);
  backerMap($("#backer-map"), r.map.markers).catch((e) => { $("#backer-map").innerHTML = `<p class="notice error">Map failed to load: ${esc(e.message)}</p>`; });
}

// Single-series bar chart of money raised per day, with a hover tooltip.
function dailyChart(el, days) {
  if (!days.length) { el.innerHTML = `<p class="muted">No data yet.</p>`; return; }
  const W = 720, H = 220, L = 56, R = 8, T = 10, B = 26;
  const max = Math.max(...days.map((d) => d.cents), 1);
  const step = niceStep(max / 4);
  const top = Math.ceil(max / step) * step;
  const bw = (W - L - R) / days.length;
  const y = (c) => T + (H - T - B) * (1 - c / top);
  const ticks = []; for (let v = 0; v <= top; v += step) ticks.push(v);
  const every = Math.ceil(days.length / 8);
  const short = (d) => toDate(d + "T12:00:00Z").toLocaleDateString(undefined, { month: "short", day: "numeric" });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Money raised per day">
    ${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid-line"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="axis-text">${money(v)}</text>`).join("")}
    ${days.map((d, i) => {
      const x = L + i * bw, w = Math.max(1, bw - 2), h = y(0) - y(d.cents);
      return `<g class="bar-hit" data-i="${i}"><rect x="${x}" y="${T}" width="${bw}" height="${H - T - B}" fill="transparent"/>
        ${d.cents ? `<path class="bar" d="${roundedTop(x + 1, y(d.cents), w, h)}"/>` : ""}</g>`;
    }).join("")}
    ${days.map((d, i) => i % every === 0 ? `<text x="${L + i * bw + bw / 2}" y="${H - 8}" text-anchor="middle" class="axis-text">${short(d.date)}</text>` : "").join("")}
  </svg><div class="chart-tip" hidden></div>
  <details class="small"><summary>Show as table</summary><div class="table-wrap"><table><thead><tr><th>Date</th><th class="num">Pledges</th><th class="num">Raised</th><th class="num">Running total</th></tr></thead>
    <tbody>${days.map((d) => `<tr><td>${short(d.date)}</td><td class="num">${d.count}</td><td class="num">${money(d.cents)}</td><td class="num">${money(d.cumulativeCents)}</td></tr>`).join("")}</tbody></table></div></details>`;
  const tip = $(".chart-tip", el);
  el.querySelectorAll(".bar-hit").forEach((g) => {
    g.addEventListener("mouseenter", () => {
      const d = days[Number(g.dataset.i)];
      tip.innerHTML = `<strong>${short(d.date)}</strong><br>${money(d.cents)} from ${d.count} pledge${d.count === 1 ? "" : "s"}<br><span class="muted">Running total ${money(d.cumulativeCents)}</span>`;
      tip.hidden = false;
      const box = el.getBoundingClientRect(), gb = g.getBoundingClientRect();
      tip.style.left = `${Math.min(box.width - 190, Math.max(0, gb.left - box.left + gb.width / 2 - 90))}px`;
      g.classList.add("hover");
    });
    g.addEventListener("mouseleave", () => { tip.hidden = true; g.classList.remove("hover"); });
  });
}

function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) || 10 * p;
}

// Bar with 4px rounded top corners, anchored flat on the baseline.
function roundedTop(x, y, w, h) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

let leafletReady = null;
function loadLeaflet() {
  leafletReady ||= new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet"; css.href = "/vendor/leaflet/leaflet.css";
    document.head.append(css);
    const s = document.createElement("script");
    s.src = "/vendor/leaflet/leaflet.js"; s.onload = () => resolve(window.L); s.onerror = () => { leafletReady = null; reject(new Error("could not load the map library")); };
    document.head.append(s);
  });
  return leafletReady;
}

async function backerMap(el, markers) {
  const L = await loadLeaflet();
  if (!el.isConnected) return;
  const map = L.map(el, { scrollWheelZoom: false, worldCopyJump: true }).setView([30, 0], 2);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 10, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  if (!markers.length) return;
  const max = Math.max(...markers.map((m) => m.cents));
  const brand = getComputedStyle(document.documentElement).getPropertyValue("--brand").trim() || "#0e8a5f";
  const layer = L.featureGroup().addTo(map);
  for (const m of markers) {
    const radius = 6 + 22 * Math.sqrt(m.cents / max); // area ∝ amount
    const names = m.backers.slice(0, 12).map((b) => `<li>#${b.rank} ${esc(b.name)}${b.anonymous ? " (anonymous)" : ""} · ${money(b.totalCents)}</li>`).join("");
    L.circleMarker([m.lat, m.lng], { radius, color: "#fff", weight: 2, fillColor: brand, fillOpacity: 0.75 })
      .bindPopup(`<strong>${esc(m.label)}</strong><br>${m.backers.length} top backer${m.backers.length === 1 ? "" : "s"} · ${money(m.cents)}<ul class="map-pop">${names}</ul>${m.backers.length > 12 ? `<span class="muted">+${m.backers.length - 12} more</span>` : ""}`)
      .bindTooltip(`${esc(m.label)}: ${money(m.cents)}`)
      .addTo(layer);
  }
  map.fitBounds(layer.getBounds().pad(0.3), { maxZoom: 5 });
}

async function manageMarketing(el, p) {
  const paid = config.marketingPackages?.enabled;
  const [c, pkg] = await Promise.all([api(`/api/projects/${p.id}/campaign`), paid ? api(`/api/projects/${p.id}/marketing-package`) : null]);
  const reload = () => manageMarketing(el, p);
  const allPlatforms = Object.values(config.channels).join(", ");
  el.innerHTML = `${pkg ? `<div id="pkg"></div>` : ""}<div id="camp"></div>`;
  if (pkg) renderPackage($("#pkg"), p, pkg, reload);
  const campEl = $("#camp");

  if (!c) {
    if (!["live", "scheduled"].includes(p.status)) {
      campEl.innerHTML = `<div class="card"><p style="margin:0">Your marketing campaign can start once your project passes review.</p></div>`;
      return;
    }
    if (pkg && !pkg.unlocked) return; // the package panel above explains what to do
    campEl.innerHTML = `
      <form class="card stack" id="camp-form" style="max-width:640px">
        <h2>Launch AI marketing agents</h2>
        <p class="muted">Agents research high-intent keywords, write hundreds of ad and post variations for every platform, optimize bids, and shift budget toward the platforms that bring in the most backers.</p>
        <p class="small" style="margin:0"><strong>Platforms:</strong> all available (${esc(allPlatforms)}).</p>
        <p class="notice warn small">Ad platforms run in <strong>simulation mode</strong> until ad accounts are connected: no ad money is spent and simulated results don't create pledges.</p>
        <div class="row" style="align-items:flex-start">
          ${pkg ? `<div class="field" style="flex:1"><label>Ad budget</label><p style="margin:.3rem 0 0">Set by your package: up to ${money(pkg.current.adBudgetCents)} over ${pkg.current.days} days.</p></div>`
            : `<div class="field" style="flex:1"><label for="daily">Daily ad budget (${cur()})</label><input id="daily" type="number" min="5" value="100"></div>`}
          <div class="field" style="flex:1"><label for="cpa">Target cost per backer (${cur()})</label><input id="cpa" type="number" min="1" value="15"></div>
        </div>
        <button class="btn primary">Start marketing agents</button>
      </form>`;
    $("#camp-form").addEventListener("submit", (e) => {
      e.preventDefault();
      busy(e.submitter, async () => {
        await api(`/api/projects/${p.id}/campaign`, { method: "POST", body: { dailyBudget: $("#daily")?.value, targetCpa: $("#cpa").value } });
        toast("Marketing agents started.");
        reload();
      });
    });
    return;
  }

  renderCampaign(campEl, c, { base: `/api/projects/${p.id}/campaign`, unit: "backer", units: "Backers", valueLabel: "pledged", reload });
}

// Paid AI marketing packages: what's running, when it ends, and buying the next one.
function renderPackage(el, p, pkg, reload) {
  const cur0 = pkg.current;
  const daysLeft = (iso) => Math.max(0, Math.ceil((toDate(iso) - Date.now()) / 864e5));
  const pct = (a, b) => (b ? Math.min(100, Math.round((a / b) * 100)) : 0);
  let status = "";
  if (cur0?.startsAt) {
    status = `<div class="card stack">
      <div class="row"><h2 style="margin:0">AI marketing package</h2><span class="pill live">running</span></div>
      <p style="margin:0">Ends <strong>${fmtDate(cur0.endsAt)}</strong> (${daysLeft(cur0.endsAt)} day${daysLeft(cur0.endsAt) === 1 ? "" : "s"} left), or sooner if the ad budget is used up.</p>
      <p style="margin:0">Ad budget used: <strong>${money(cur0.spentCents, 2)}</strong> of ${money(cur0.adBudgetCents, 2)} (${pct(cur0.spentCents, cur0.adBudgetCents)}%). It never spends more than this.</p>
      <div class="progress" aria-label="Ad budget used"><div style="width:${pct(cur0.spentCents, cur0.adBudgetCents)}%"></div></div>
      <p class="small muted" style="margin:0">We'll email you 3 days before it ends and when it ends.</p></div>`;
  } else if (cur0) {
    status = `<div class="card stack">
      <div class="row"><h2 style="margin:0">AI marketing package</h2><span class="pill scheduled">paid</span></div>
      <p style="margin:0">You paid ${money(cur0.amountCents, 2)}${cur0.card ? ` with ${esc(cur0.card)}` : ""}. Your ${cur0.days}-day package, with up to ${money(cur0.adBudgetCents, 2)} for ads, starts when your project is live and your campaign below is running.</p>
      ${["draft", "needs_changes"].includes(p.status) ? `<p class="small muted" style="margin:0">If the AI review rejects your project, or you delete it before launch, you get the full amount back.</p>` : ""}</div>`;
  } else if (pkg.lastEnded) {
    const e = pkg.lastEnded;
    status = `<div class="notice warn">Your last marketing package ended on <strong>${fmtDate(e.endsAt)}</strong>${e.budgetUsedUp ? " after spending its full ad budget" : ""} (${money(e.spentCents, 2)} of ${money(e.adBudgetCents, 2)} spent). Your campaign is stopped. Buy another package to pick up where it left off.</div>`;
  }

  const buy = pkg.canBuy ? `
    <form class="card stack" id="pkg-form" style="max-width:640px">
      <h2 style="margin:0">${pkg.packagesBought ? "Buy another marketing package" : "Get AI marketing for your project"}</h2>
      <p class="muted" style="margin:0">AI agents market your project on all available platforms (${esc(Object.values(config.channels).join(", "))}) for ${pkg.packageDays} days.</p>
      <div class="field"><label for="pkg-amt">How much do you want to spend? (${cur()})</label>
        <input id="pkg-amt" type="number" min="${pkg.feeCents / 100}" max="${pkg.maxCents / 100}" step="1" value="${pkg.feeCents / 100}" style="max-width:200px">
        <p class="small muted" style="margin:.3rem 0 0" id="pkg-split"></p></div>
      <p class="small muted" style="margin:0">You pay now. Your campaign never spends more than the ad budget. Full refund if the AI review rejects your project or you delete it before launch; no refunds once your project is live. See the <a href="#/refunds" target="_blank">Refund Policy</a>.</p>
      <div><button class="btn primary" id="pkg-buy">Buy package</button></div>
    </form>` : "";

  el.innerHTML = `<div class="stack" style="margin-bottom:1rem">${status}${buy}</div>`;
  const amt = $("#pkg-amt");
  if (!amt) return;
  const showSplit = () => {
    const cents = Math.round(Number(amt.value) * 100) || 0;
    $("#pkg-split").textContent = `Up to ${money(Math.floor(cents * pkg.adSpendPercent / 100), 2)} (${pkg.adSpendPercent}%) goes to ads. The rest covers card processing, AI and platform costs. Minimum ${money(pkg.feeCents)}.`;
  };
  amt.addEventListener("input", showSplit);
  amt.addEventListener("change", () => { amt.value = Math.min(pkg.maxCents / 100, Math.max(pkg.feeCents / 100, Math.round(Number(amt.value) || pkg.feeCents / 100))); showSplit(); });
  showSplit();
  $("#pkg-form").addEventListener("submit", (e) => {
    e.preventDefault();
    openPackagePayment(p, Number(amt.value), reload);
  });
}

async function openPackagePayment(p, amount, onPaid) {
  const isStripe = config.paymentProvider === "stripe";
  const dlg = document.createElement("dialog");
  dlg.innerHTML = `
    <form method="dialog" id="pkgpay-form">
      <h2>Pay for AI marketing</h2>
      <p>${money(amount * 100, 2)} ${cur()} for a ${config.marketingPackages.days}-day package on “${esc(p.title || "your project")}”.</p>
      <fieldset class="field" style="border:1px solid var(--line);border-radius:10px;padding:.8rem">
        <legend class="small" style="font-weight:700">Credit or debit card</legend>
        ${isStripe ? `<div id="pkg-card" style="padding:.6rem;border:1px solid #cfd6cf;border-radius:9px"></div>` : `
          <div class="inline-options" style="margin-bottom:.6rem"><label><input type="radio" name="funding" value="credit" checked> Credit</label><label><input type="radio" name="funding" value="debit"> Debit</label></div>
          <input id="cnum" inputmode="numeric" autocomplete="cc-number" placeholder="Card number" required style="margin-bottom:.5rem">
          <div class="row" style="gap:.5rem;flex-wrap:nowrap"><input id="cexp" placeholder="MM/YY" autocomplete="cc-exp" required><input id="ccvc" inputmode="numeric" placeholder="CVC" autocomplete="cc-csc" required></div>
          <p class="small muted" style="margin:.5rem 0 0">Demo mode: no charge is made. Try 4242 4242 4242 4242.</p>`}
      </fieldset>
      <div id="pkgpay-error"></div>
      <p class="small muted" style="margin:0 0 .75rem">Your card is charged now. By paying you agree to the <a href="#/terms" target="_blank">Terms</a> and <a href="#/refunds" target="_blank">Refund Policy</a>.</p>
      <div class="row"><button class="btn" value="cancel" formnovalidate>Cancel</button><span class="spacer"></span><button class="btn primary" id="pkgpay-btn" value="default">Pay ${money(amount * 100, 2)}</button></div>
    </form>`;
  document.body.append(dlg);
  dlg.showModal();
  dlg.addEventListener("close", () => dlg.remove());
  const showErr = (m) => { $("#pkgpay-error", dlg).innerHTML = `<p class="notice error">${esc(m)}</p>`; };
  let cardEl = null;
  if (isStripe) {
    try { cardEl = (await loadStripe()).elements().create("card"); cardEl.mount($("#pkg-card", dlg)); }
    catch (e) { showErr(e.message); }
  }
  $("#pkgpay-form", dlg).addEventListener("submit", async (e) => {
    if (e.submitter?.value === "cancel") return;
    e.preventDefault();
    await busy($("#pkgpay-btn", dlg), async () => {
      $("#pkgpay-error", dlg).innerHTML = "";
      try {
        const body = { amount };
        if (isStripe) {
          const { clientSecret, intentId } = await api(`/api/projects/${p.id}/marketing-package/intent`, { method: "POST", body });
          const result = await stripeLib.confirmCardPayment(clientSecret, { payment_method: { card: cardEl, billing_details: { name: config.user?.name, email: config.user?.email } } });
          if (result.error) throw new Error(result.error.message);
          body.intentId = intentId;
        } else {
          const [mm, yy] = $("#cexp", dlg).value.split("/").map((s) => s.trim());
          body.card = { number: $("#cnum", dlg).value, expMonth: mm, expYear: yy, cvc: $("#ccvc", dlg).value, funding: dlg.querySelector("[name=funding]:checked").value };
        }
        await api(`/api/projects/${p.id}/marketing-package`, { method: "POST", body });
        dlg.close();
        toast("Payment received. Your AI marketing package is ready.");
        onPaid();
      } catch (err) { showErr(err.message); }
    });
  });
}

// Campaign dashboard shared by project campaigns and platform campaigns.
// opts: { base, unit, units, valueLabel, reload, title? }
function renderCampaign(el, c, { base, unit, units, valueLabel, reload, title = "" }) {
  const chNames = config.channels;
  const totalsBy = Object.fromEntries(c.totals.map((t) => [t.channel, t]));
  const sum = (k) => c.totals.reduce((s, t) => s + (t[k] || 0), 0);
  const spend = sum("spendCents"), revenue = sum("revenueCents"), conv = sum("conversions"), clicks = sum("clicks");
  const kwTotal = Object.values(c.keywordCounts).reduce((a, b) => a + b, 0);
  el.innerHTML = `
    <div class="row">${title}<span class="pill ${c.status}">${c.status}</span><span class="muted small">Phase: ${esc(c.phase)} · ${money(c.dailyBudgetCents)}/day · target ${money(c.targetCpaCents)} per ${unit} · <strong>simulation mode</strong></span><span class="spacer"></span>
      <a class="btn small" href="${base}/export/keywords" download>Export keywords (CSV)</a>
      <a class="btn small" href="${base}/export/creatives" download>Export ad copy (CSV)</a>
      ${c.status === "stopped" ? "" : `<button class="btn small" id="toggle-camp">${c.status === "running" ? "Pause" : "Resume"}</button>`}</div>
    <div class="grid" style="margin-top:1rem">
      <div class="card"><div class="muted small">Ad spend (simulated)</div><div class="stat-big">${money(spend)}</div></div>
      <div class="card"><div class="muted small">${units} acquired (simulated)</div><div class="stat-big">${conv}</div><div class="small muted">${conv ? `${money(spend / conv, 2)} per ${unit}` : "—"} · ${clicks.toLocaleString()} clicks</div></div>
      <div class="card"><div class="muted small">Return on ad spend</div><div class="stat-big">${spend ? (revenue / spend).toFixed(2) : "0.00"}x</div><div class="small muted">${money(revenue)} ${valueLabel} (simulated)</div></div>
      <div class="card"><div class="muted small">Keywords managed</div><div class="stat-big">${kwTotal.toLocaleString()}</div><div class="small muted">${c.keywordCounts.active || 0} active · ${c.keywordCounts.paused || 0} paused · ${c.creatives.length} creatives</div></div>
    </div>
    <div class="two-col" style="margin-top:1.25rem">
      <section class="card">
        <h2>Channel performance & budget split</h2>
        <div class="table-wrap"><table><thead><tr><th>Channel</th><th class="num">Budget share</th><th class="num">Spend</th><th class="num">Clicks</th><th class="num">${units}</th><th class="num">Cost/${unit}</th><th class="num">ROAS</th></tr></thead>
          <tbody>${c.channels.map((ch) => { const t = totalsBy[ch] || {}; return `<tr><td>${esc(chNames[ch])}</td><td class="num"><strong>${Math.round((c.allocation[ch] || 0) * 100)}%</strong></td><td class="num">${money(t.spendCents)}</td><td class="num">${(t.clicks || 0).toLocaleString()}</td><td class="num">${t.conversions || 0}</td><td class="num">${t.conversions ? money(t.spendCents / t.conversions, 2) : "—"}</td><td class="num">${t.spendCents ? (t.revenueCents / t.spendCents).toFixed(2) + "x" : "—"}</td></tr>`; }).join("")}</tbody></table></div>
        <h3 style="margin-top:1rem">Budget allocation</h3>
        ${c.channels.map((ch) => `<div class="bar-row"><span>${esc(chNames[ch])}</span><div class="bar" style="width:${Math.max(1, (c.allocation[ch] || 0) * 100)}%"></div><span class="small">${Math.round((c.allocation[ch] || 0) * 100)}%</span></div>`).join("")}
        <p class="small muted">Budget moves toward the channels bringing in ${units.toLowerCase()} most cheaply, while every channel keeps a small share so new opportunities are still tested.</p>
      </section>
      <section class="card"><h2>Agent activity</h2><div class="log">${c.logs.map((l) => `<div><strong>${esc(l.agent)}</strong> <span class="muted small">${toDate(l.at).toLocaleTimeString()}</span><br>${esc(l.message)}</div>`).join("") || '<p class="muted">Agents are starting…</p>'}</div></section>
    </div>
    <section class="card" style="margin-top:1.25rem">
      <h2>Top keywords</h2>
      <div class="table-wrap"><table><thead><tr><th>Keyword</th><th>Channel</th><th>Match</th><th class="num">Intent</th><th class="num">Bid</th><th class="num">Clicks</th><th class="num">${units}</th><th class="num">Spend</th><th>Status</th></tr></thead>
      <tbody>${c.topKeywords.map((k) => `<tr><td>${esc(k.text)}</td><td class="small">${esc(chNames[k.channel])}</td><td class="small">${k.matchType}</td><td class="num">${Math.round(k.intent * 100)}</td><td class="num">${money(k.bidCents, 2)}</td><td class="num">${k.clicks}</td><td class="num">${k.conversions}</td><td class="num">${money(k.spendCents, 2)}</td><td><span class="pill ${k.status}">${k.status}</span></td></tr>`).join("")}</tbody></table></div>
    </section>
    <section class="card" style="margin-top:1.25rem">
      <h2>Ad & post variations</h2>
      <div class="table-wrap"><table><thead><tr><th>Channel</th><th>Type</th><th>Content</th><th class="num">CTR</th><th>Status</th></tr></thead>
      <tbody>${c.creatives.slice(0, 80).map((cr) => `<tr><td class="small">${esc(chNames[cr.channel])}</td><td class="small">${cr.kind.replace("_", " ")}</td><td class="small" style="white-space:pre-wrap;max-width:520px">${esc(cr.content)}</td><td class="num">${cr.impressions ? ((cr.clicks / cr.impressions) * 100).toFixed(2) + "%" : "—"}</td><td><span class="pill ${cr.status}">${cr.status}</span></td></tr>`).join("")}</tbody></table></div>
    </section>`;
  $("#toggle-camp")?.addEventListener("click", (e) => busy(e.currentTarget, async () => {
    await api(base, { method: "PATCH", body: { status: c.status === "running" ? "paused" : "running" } });
    reload();
  }));
  schedulePoll(reload, 6000);
}

// ------------------------------------------------------------------ platform marketing (admins)

const PLATFORM_AUDIENCES = {
  creators: { label: "Creators", blurb: "Reach people who want to raise money for an idea, and bring them to sign up and start a project.", unit: "sign-up", units: "Sign-ups", daily: 150, cpa: 20, value: 50 },
  backers: { label: "Backers", blurb: "Reach people who like discovering new ideas, and bring them to browse and back live projects.", unit: "backer", units: "Backers", daily: 100, cpa: 8, value: 20 },
};

async function pageAdmin(tab = "creators") {
  if (!config.user) return requireLogin();
  if (!config.user.isAdmin) { app.innerHTML = `<div class="card"><h1>Admins only</h1><p>Platform marketing is available to FundFast AI admins.</p></div>`; return; }
  if (!PLATFORM_AUDIENCES[tab] && tab !== "agents") tab = "creators";
  app.innerHTML = `
    <div class="row"><h1 style="margin:0">Market FundFast AI</h1></div>
    <p class="muted">These campaigns advertise the platform itself. They share the same AI agent pool as creators' project campaigns, so agents scale out across both.</p>
    <nav class="tabs">${[...Object.entries(PLATFORM_AUDIENCES).map(([k, a]) => [k, `${a.label} campaign`]), ["agents", "Agents"]].map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? "active" : ""}">${l}</button>`).join("")}</nav>
    <div id="tab"></div>`;
  app.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { location.hash = `#/admin/${b.dataset.tab}`; }));
  const el = $("#tab");
  if (tab === "agents") return manageAgents(el);
  return platformCampaignTab(el, tab);
}

async function platformCampaignTab(el, audience) {
  const a = PLATFORM_AUDIENCES[audience];
  const all = await api("/api/platform/campaigns");
  const c = all[audience];
  const base = `/api/platform/campaigns/${audience}`;
  if (c) return renderCampaign(el, c, { base, unit: a.unit, units: a.units, valueLabel: "estimated value", reload: () => platformCampaignTab(el, audience) });
  el.innerHTML = `
    <form class="card stack" id="camp-form" style="max-width:640px">
      <h2>Market FundFast AI to ${a.label.toLowerCase()}</h2>
      <p class="muted">${a.blurb} Agents research keywords, write ad and post variations, optimize bids and move budget to the channels that work best.</p>
      <p class="notice warn small">Ad channels run in <strong>simulation mode</strong> until ad accounts are connected: no ad money is spent. Use the CSV exports to load the keywords and copy into your real ad accounts.</p>
      <fieldset class="field" style="border:0;padding:0"><legend style="font-weight:600;margin-bottom:.4rem">Channels</legend>
        <div class="inline-options">${Object.entries(config.channels).map(([k, n]) => `<label><input type="checkbox" name="ch" value="${k}" checked> ${esc(n)}</label>`).join("")}</div></fieldset>
      <div class="row" style="align-items:flex-start">
        <div class="field" style="flex:1"><label for="daily">Daily ad budget (${cur()})</label><input id="daily" type="number" min="5" value="${a.daily}"></div>
        <div class="field" style="flex:1"><label for="cpa">Target cost per ${a.unit} (${cur()})</label><input id="cpa" type="number" min="1" value="${a.cpa}"></div>
        <div class="field" style="flex:1"><label for="value">Value of one ${a.unit} (${cur()})</label><input id="value" type="number" min="1" value="${a.value}"></div>
      </div>
      <button class="btn primary">Start marketing agents</button>
    </form>`;
  $("#camp-form").addEventListener("submit", (e) => {
    e.preventDefault();
    busy(e.submitter, async () => {
      await api(base, { method: "POST", body: { dailyBudget: $("#daily").value, targetCpa: $("#cpa").value, conversionValue: $("#value").value, channels: [...el.querySelectorAll("[name=ch]:checked")].map((i) => i.value) } });
      toast("Marketing agents started.");
      platformCampaignTab(el, audience);
    });
  });
}

async function manageAgents(el) {
  const s = await api("/api/marketing/pool");
  el.innerHTML = `
    <p class="muted">Each agent can handle ${s.capacityPerAgent} units of work at once. When an agent is overloaded, its excess work moves to an agent with room, and a new agent is spawned if none has room (up to ${s.maxAgents}). Idle agents are retired automatically. One marketing day runs every ${s.cycleSeconds} seconds in simulation.</p>
    <div class="row" style="margin-bottom:1rem"><strong>${s.agents.length} active agent(s)</strong><span class="muted">${s.queued} task(s) waiting</span></div>
    <div class="grid">${s.agents.map((a) => `
      <div class="agent">
        <div class="row"><strong>🤖 ${esc(a.name)}</strong><span class="spacer"></span><span class="small muted">${a.completed} tasks done</span></div>
        <div class="meter ${a.load >= a.capacity ? "hot" : ""}"><div style="width:${pct(a.load, a.capacity)}%"></div></div>
        <div class="small muted">Load ${a.load}/${a.capacity} · leads ${a.campaigns.length} campaign(s)</div>
        <ul class="small" style="margin:.4rem 0 0;padding-left:1.1rem">${a.tasks.map((t) => `<li>${esc(t)}</li>`).join("") || '<li class="muted">Idle</li>'}</ul>
      </div>`).join("")}</div>
    <section class="card" style="margin-top:1.25rem"><h2>Scaling events</h2><div class="log">${s.events.map((e) => `<div><span class="muted small">${new Date(e.at).toLocaleTimeString()}</span> ${esc(e.message)}</div>`).join("") || '<p class="muted">No events yet.</p>'}</div></section>`;
  schedulePoll(() => manageAgents(el), 2000);
}

function schedulePoll(fn, ms) {
  clearTimeout(pollTimer);
  const hash = location.hash;
  pollTimer = setTimeout(() => { if (location.hash === hash && !document.querySelector("dialog[open]")) fn(); else if (location.hash === hash) schedulePoll(fn, ms); }, ms);
}

// ------------------------------------------------------------------ router

async function route() {
  clearTimeout(pollTimer);
  currentProjectId = null;
  const parts = location.hash.replace(/^#\/?/, "").split("/");
  try {
    switch (parts[0]) {
      case "": return await pageHome();
      case "projects": case "completed":
        await pageHome(parts[0] === "completed" ? "completed" : "live");
        return document.getElementById("projects")?.scrollIntoView({ block: "start" });
      case "project": return await pageProject(parts[1]);
      case "login": return pageAuth("login");
      case "signup": return pageAuth("signup");
      case "forgot": return pageForgot();
      case "reset": return pageReset(parts[1]);
      case "dashboard": return await pageDashboard();
      case "new": return await pageNew();
      case "edit": return await pageEdit(parts[1]);
      case "manage": return await pageManage(parts[1], parts[2]);
      case "admin": return await pageAdmin(parts[1]);
      case "payouts": return await pagePayouts(parts[1]);
      case "terms": case "refunds": case "privacy":
        app.innerHTML = legalPage(parts[0], config);
        return window.scrollTo(0, 0);
      default: app.innerHTML = `<div class="card"><h1>Page not found</h1><a href="#/">Go home</a></div>`;
    }
  } catch (err) {
    if (/sign in/i.test(err.message)) { requireLogin(); return; }
    if (err.updating) {
      // Still restarting after the automatic retries: keep trying in the background.
      const hash = location.hash;
      app.innerHTML = `<div class="card"><h1>Just a moment</h1><p>${esc(UPDATING_MSG)} This page will reload by itself.</p><button class="btn" id="retry-now">Try now</button></div>`;
      $("#retry-now").addEventListener("click", () => route());
      setTimeout(() => { if (location.hash === hash && document.getElementById("retry-now")) route(); }, 15000);
      return;
    }
    app.innerHTML = `<div class="card"><h1>Something went wrong</h1><p>${esc(err.message)}</p><a href="#/">Go home</a></div>`;
  }
}

// ------------------------------------------------------------------ chatbot

const chatHistory = [];
function chatAppend(role, text) {
  const d = document.createElement("div");
  d.className = `msg ${role}`; d.textContent = text;
  $("#chat-log").append(d);
  $("#chat-log").scrollTop = $("#chat-log").scrollHeight;
  return d;
}
function initChat() {
  const panel = $("#chat-panel"), toggle = $("#chat-toggle");
  const setOpen = (open) => {
    panel.classList.toggle("open", open); toggle.setAttribute("aria-expanded", open);
    if (open) {
      if (!chatHistory.length) chatAppend("assistant", "Hi! I'm the FundFast AI assistant. I can help you create a project, understand the AI review, verify your bank, back a project, or get refunds. What can I help with?");
      $("#chat-input").focus();
    }
  };
  toggle.addEventListener("click", () => setOpen(!panel.classList.contains("open")));
  $("#chat-close").addEventListener("click", () => setOpen(false));
  $("#chat-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = $("#chat-input"); const text = input.value.trim();
    if (!text) return;
    input.value = "";
    chatAppend("user", text);
    chatHistory.push({ role: "user", content: text });
    const pending = chatAppend("assistant", "…");
    try {
      const r = await api("/api/chat", { method: "POST", body: { messages: chatHistory, projectId: currentProjectId } });
      pending.textContent = r.reply;
      chatHistory.push({ role: "assistant", content: r.reply });
    } catch (err) {
      pending.textContent = `Sorry, ${err.message}`;
      chatHistory.pop();
    }
  });
}

// ------------------------------------------------------------------ boot

(async () => {
  try { await loadConfig(); }
  catch (err) {
    app.innerHTML = `<div class="card"><h1>Just a moment</h1><p>${esc(err.updating ? UPDATING_MSG : err.message)} This page will reload by itself.</p></div>`;
    setTimeout(() => location.reload(), 15000);
    return;
  }
  initChat();
  window.addEventListener("hashchange", route);
  route();
})();
