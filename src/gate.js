// The front door of the app: sign in with Google, then choose how to run CellGemma.
import { MODEL_URL } from "./site.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let gisPromise = null;
/** Loads Google's sign-in script once. */
export function loadGis(doc = document) {
  if (typeof window !== "undefined" && window.google?.accounts?.id) return Promise.resolve(window.google);
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((resolve, reject) => {
    const s = doc.createElement("script");
    s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.defer = true;
    s.onload = () => resolve(window.google);
    s.onerror = () => { gisPromise = null; reject(new Error("Google sign-in could not load. Check your connection or an ad blocker.")); };
    doc.head.append(s);
  });
  return gisPromise;
}

export const PRIVACY_SHORT = "We use your Google account only to check it is you and to count your free runs. We keep a scrambled id and a number, never your name or email, and your results are not saved to your account: download them. To learn how the model is used, the treatment you enter and the model's answer are logged on our servers without any link to you.";

export const SELF_HOST_STEPS = [
  { t: "Get the code", c: "git clone https://github.com/healthlabstech/opencell\ncd opencell" },
  { t: "Start a CellGemma server (needs an NVIDIA GPU, about 24 GB or more)", c: "cd server\n./start.sh" },
  { t: "Start the interface and open it", c: "cd ..\nnpm install\nCELLGEMMA_UPSTREAM=http://localhost:8811 npm run dev" },
];

/**
 * state: { step: "loading" | "signin" | "choose" | "self", cfg, signedIn, runsLeft, freeRuns, error, busy }
 * The gate never decides anything itself. It draws, and calls back.
 */
export function gateView(s, repo) {
  const brand = `<div class="gate-brand"><span class="mark" aria-hidden="true"></span><b>OpenCell</b></div>`;
  if (s.step === "loading") return `<div class="gate-card" role="status" aria-busy="true">${brand}<p class="muted delayed"><span class="spinner" aria-hidden="true"></span> Getting ready…</p></div>`;
  if (s.step === "signin") {
    return `<div class="gate-card" data-testid="gate-signin">${brand}
      <h1>Sign in to start</h1>
      <p class="lead">One click with Google. It lets us give everyone a fair number of free runs.</p>
      <div id="g-btn" class="g-btn" aria-label="Sign in with Google"></div>
      ${s.error ? `<p class="gate-err" role="alert">${esc(s.error)}</p>` : ""}
      <p class="fine" data-testid="privacy-short">${esc(PRIVACY_SHORT)} <a href="/privacy/">Read more</a></p>
      <p class="fine"><a href="${esc(repo)}" target="_blank" rel="noopener">Rather not sign in? Self-host it from GitHub.</a></p></div>`;
  }
  if (s.step === "self") {
    return `<div class="gate-card wide" data-testid="gate-self">${brand}
      <button class="link back" type="button" data-gate-back>← Back to the options</button>
      <h1>Run it yourself</h1>
      <p class="lead">The interface and the model server are open source. You need an NVIDIA GPU with about 24 GB of memory or more. The model is free to download (Apache-2.0).</p>
      <ol class="steps">${SELF_HOST_STEPS.map((x) => `<li>${esc(x.t)}<div class="code"><pre>${esc(x.c)}</pre><button type="button" class="ghost" data-copy="${esc(x.c)}">Copy</button></div></li>`).join("")}</ol>
      <div class="gate-actions"><a class="btn primary" href="${esc(repo)}" target="_blank" rel="noopener">Get it on GitHub</a><a class="btn" href="${esc(repo)}/blob/main/docs/CONNECT.md" target="_blank" rel="noopener">Full guide</a></div>
      <p class="fine">Model: <a href="${MODEL_URL}" target="_blank" rel="noopener">google/cellgemma-e4b</a>. Research use only.</p></div>`;
  }
  const live = s.cfg?.hostedOk;
  const left = s.runsLeft == null ? "" : `<span class="chip">${s.runsLeft} of ${s.freeRuns} free runs left</span>`;
  const liveCard = `<button class="opt primary" type="button" data-choose="live" ${live ? "" : "disabled"} data-testid="opt-live">
      <span class="opt-n">1</span><span class="opt-t">Use live</span>${live ? left : `<span class="chip warn">Not available here</span>`}
      <span class="opt-d">Run CellGemma on our servers. Nothing to install. ${s.freeRuns || 5} free runs.</span>
      <span class="opt-note">Heavy traffic right now: queues can be longer than usual.</span></button>`;
  return `<div class="gate-card wide" data-testid="gate-choose">${brand}
    <div class="gate-head"><h1>How do you want to run CellGemma?</h1>${s.signedIn ? `<button class="link" type="button" data-signout>Sign out</button>` : ""}</div>
    <div class="opts">
      ${liveCard}
      <button class="opt" type="button" data-choose="own" data-testid="opt-own"><span class="opt-n">2</span><span class="opt-t">Bring your CellGemma API key</span>
        <span class="opt-d">Connect a CellGemma server that you run. No limits from us, and your runs go only to your server.</span></button>
      <button class="opt" type="button" data-choose="self" data-testid="opt-self"><span class="opt-n">3</span><span class="opt-t">Self host it</span>
        <span class="opt-d">Get the code on GitHub and run the model and this interface yourself.</span></button>
    </div>
    <p class="fine" data-testid="privacy-short">${esc(PRIVACY_SHORT)} <a href="/privacy/">Read more</a></p></div>`;
}

export function createGate({ root, hosted, cfg, repo, mode, onChoose, onSignOut, loadGoogle = loadGis, copy = (t) => navigator.clipboard?.writeText(t) }) {
  const S = { step: "loading", cfg: { hostedOk: false }, signedIn: false, runsLeft: null, freeRuns: 5, error: "" };
  let pendingChoice = "";

  function draw() {
    root.hidden = false;
    root.innerHTML = gateView(S, repo);
    if (S.step === "signin") mountButton();
  }

  async function mountButton() {
    const holder = root.querySelector("#g-btn"); if (!holder) return;
    try {
      const g = await loadGoogle();
      g.accounts.id.initialize({ client_id: S.cfg.clientId, callback: onCredential, ux_mode: "popup", auto_select: false, itp_support: true });
      g.accounts.id.renderButton(holder, { theme: "outline", size: "large", shape: "pill", text: "continue_with", width: 300 });
    } catch (e) { S.error = e.message; holder.insertAdjacentHTML("afterend", `<p class="gate-err" role="alert">${esc(e.message)}</p>`); }
  }

  async function onCredential(resp) {
    try {
      const d = await hosted.signIn(resp.credential);
      S.signedIn = true; S.runsLeft = d.runs_left; S.freeRuns = d.free_runs; S.error = "";
      S.step = "choose"; draw();
    } catch (e) { S.error = e.message || "Sign-in failed."; S.step = "signin"; draw(); }
  }

  async function start() {
    draw();
    let c = null;
    if (hosted) { try { c = await hosted.config(); } catch { c = null; } }
    S.cfg = { hostedOk: !!(c && c.auth && c.google_client_id), clientId: c?.google_client_id || "" };
    S.freeRuns = c?.free_runs || 5;
    if (S.cfg.hostedOk && hosted.signedIn) { try { const m = await hosted.me(); S.signedIn = true; S.runsLeft = m.runs_left; S.freeRuns = m.free_runs; } catch { /* sign in again */ } }
    S.step = S.cfg.hostedOk && !S.signedIn ? "signin" : "choose";
    draw();
  }

  root.addEventListener("click", (ev) => {
    const ch = ev.target.closest("[data-choose]");
    if (ch && !ch.disabled) {
      const k = ch.dataset.choose;
      if (k === "self") { S.step = "self"; draw(); return; }
      onChoose(k); return;
    }
    if (ev.target.closest("[data-gate-back]")) { S.step = "choose"; draw(); return; }
    if (ev.target.closest("[data-signout]")) { hosted?.signOut(); S.signedIn = false; S.runsLeft = null; S.step = S.cfg.hostedOk ? "signin" : "choose"; onSignOut?.(); draw(); return; }
    const cp = ev.target.closest("[data-copy]");
    if (cp) Promise.resolve(copy(cp.dataset.copy)).then(() => { cp.textContent = "Copied"; }, () => { cp.textContent = "Select and copy"; });
  });

  return { start, close() { root.hidden = true; root.innerHTML = ""; }, state: S, draw };
}
