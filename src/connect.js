// Connecting OpenCell to a CellGemma server that the visitor runs. Pure helpers (easy to test) first, then the screen.
// OpenCell holds no model. It talks to one over HTTP. This file turns "it does not work" into a sentence that says why.

const KEY_ADDR = "cellgemma.api";
const KEY_TOKEN = "cellgemma.key";

const isIPv4 = (h) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h);
export const isLoopback = (host) => /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i.test(host);

/** What the visitor typed -> a base address, or null. "192.168.1.5:8811" gets http, "gpu.example.com" gets https. */
export function normalizeAddress(input) {
  let s = String(input ?? "").trim();
  if (!s) return null;
  if (s.startsWith("/")) return s.replace(/\/+$/, "") || null; // a path on the same site, such as the dev proxy "/api"
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    const host = s.split(/[/:?#]/)[0];
    s = ((isIPv4(host) || isLoopback(host) || /:\d+/.test(s.split("/")[0])) ? "http://" : "https://") + s;
  }
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (!u.hostname) return null;
  // keep a path prefix (a server behind /cellgemma), drop a pasted route such as /health or /docs
  const path = u.pathname.replace(/\/(health|docs|openapi\.json|predict|datasets)\/?$/, "").replace(/\/+$/, "");
  return `${u.protocol}//${u.host}${path}`;
}

/** An https page cannot call a plain http server, except on this computer. */
export function isMixedContent(pageUrl, base) {
  try {
    const page = new URL(pageUrl), b = new URL(base, pageUrl);
    return page.protocol === "https:" && b.protocol === "http:" && !isLoopback(b.hostname);
  } catch { return false; }
}

export function loadConnection(storage) {
  try { return { base: storage.getItem(KEY_ADDR) || "", key: storage.getItem(KEY_TOKEN) || "" }; } catch { return { base: "", key: "" }; }
}
export function saveConnection(storage, { base, key = "", remember = true }) {
  try {
    if (!remember) { storage.removeItem(KEY_ADDR); storage.removeItem(KEY_TOKEN); return; }
    storage.setItem(KEY_ADDR, base);
    if (key) storage.setItem(KEY_TOKEN, key); else storage.removeItem(KEY_TOKEN);
  } catch { /* private mode: the connection simply is not remembered */ }
}
export function forgetConnection(storage) {
  try { storage.removeItem(KEY_ADDR); storage.removeItem(KEY_TOKEN); } catch { /* nothing to forget */ }
}

/** Every problem has its own short title and a next step in plain words. */
export const PROBLEMS = {
  empty: { title: "Type the address of your CellGemma server first.", fix: "It looks like http://192.168.1.20:8811 or https://your-server.example.com." },
  bad: { title: "That does not look like an address.", fix: "Use the form http://host:8811 or https://host. Paste what your server printed when it started." },
  mixed: {
    title: "This page is on https, but that server is plain http.",
    fix: "Browsers block that. Pick one: open OpenCell from your own computer (npm run dev), or put the server behind https (a Cloudflare or Tailscale tunnel gives you an https address in one command).",
  },
  offline: {
    title: "Nothing answered at that address.",
    fix: "Check that the server is running and the address and port are right. If it runs on another machine, check its firewall allows the port, and that you used its network address, not localhost.",
  },
  cors: {
    title: "The server is there, but it will not talk to this page.",
    fix: "Its allow-list does not include this site. Start the server with CELLGEMMA_CORS set to this page's address (shown in the steps below), or leave CELLGEMMA_CORS unset to allow any site.",
  },
  timeout: { title: "The server took too long to answer.", fix: "It may be busy loading the model, or the network is slow. Wait a minute and test again." },
  wrong: { title: "Something answered, but it is not a CellGemma server.", fix: "The address works but the reply is not what OpenCell expects. Check the port, and that you started server.py from this project." },
  loading: { title: "Connected. The model is still loading.", fix: "The first start downloads and loads about 16 GB. It can take several minutes. Test again when the server log says it is ready." },
  failed: { title: "Connected, but the model failed to load.", fix: "Read the server log for the reason. The most common cause is not enough GPU memory." },
  needkey: { title: "This server needs an access key.", fix: "Paste the key that whoever runs the server gave you into the key box." },
  wrongkey: { title: "That access key was not accepted.", fix: "Check for a missing or extra character. Keys are case-sensitive." },
  ok: { title: "Connected.", fix: "" },
};

const problem = (code, extra = {}) => ({ ok: code === "ok", code, ...PROBLEMS[code], ...extra });

/**
 * Find out what is wrong, in this order: bad address, https page vs http server, nobody there, blocked by the browser,
 * not CellGemma, still loading, key. A browser reports "blocked" and "nobody there" the same way, so a second request
 * that the browser lets through without reading it tells them apart.
 */
export async function testConnection({ base, key = "", pageUrl = typeof location !== "undefined" ? location.href : "https://localhost/", fetchImpl = (...a) => fetch(...a), timeoutMs = 8000 } = {}) {
  if (!String(base || "").trim()) return problem("empty");
  const addr = normalizeAddress(base);
  if (!addr) return problem("bad");
  if (isMixedContent(pageUrl, addr)) return problem("mixed", { base: addr });

  const get = async (path, opts = {}) => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
    try { return await fetchImpl(addr + path, { signal: ctl.signal, ...opts }); } finally { clearTimeout(t); }
  };
  let res;
  try {
    res = await get("/health");
  } catch (e) {
    if (e && e.name === "AbortError") return problem("timeout", { base: addr });
    try { await get("/health", { mode: "no-cors" }); return problem("cors", { base: addr }); } catch { return problem("offline", { base: addr }); }
  }
  let h = null;
  try { h = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || !h || typeof h !== "object" || !("ok" in h) || !("model" in h)) return problem("wrong", { base: addr });
  if (h.error) return problem("failed", { base: addr, health: h, detail: h.error });
  if (h.auth_required || res.headers?.get?.("www-authenticate")) {
    let probe;
    try { probe = await get("/datasets", key ? { headers: { Authorization: `Bearer ${key}` } } : {}); } catch { return problem("offline", { base: addr }); }
    if (probe.status === 401) return problem(key ? "wrongkey" : "needkey", { base: addr, health: h });
  }
  if (!h.ok) return problem("loading", { base: addr, health: h });
  return problem("ok", { base: addr, health: h, gpu: h.gpu || h.device || "", model: h.model, authRequired: !!h.auth_required, share: !!h.share });
}

/** A random key the visitor can use for their own server. 32 hex characters. */
export function makeKey(cryptoImpl = typeof crypto !== "undefined" ? crypto : null) {
  const bytes = new Uint8Array(16);
  if (cryptoImpl?.getRandomValues) cryptoImpl.getRandomValues(bytes); else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Copy-paste steps for three ways to run a server. The commands are the ones in docs/CONNECT.md.
 * Only the first has been run from start to finish on a real machine; the others say so.
 */
export function setupPaths({ origin = "https://explorer.example.com", key = "" } = {}) {
  const k = key || "PASTE-A-KEY-HERE";
  const install = [
    "cd opencell/server",
    "./start.sh                      # makes a private Python folder, installs, starts on port 8811",
  ].join("\n");
  return [
    {
      id: "own", label: "On my computer", blurb: "Fastest start. You need an NVIDIA GPU with about 24 GB of memory or more. Smaller cards and Macs have not been tried.",
      tested: "Run end to end on an NVIDIA GPU machine. Not yet run on a clean laptop.",
      steps: [
        { text: "Install PyTorch for your machine from pytorch.org first. The server needs it but cannot pick the right build for you." },
        { text: "Start the server. The first start downloads the model (about 16 GB, free, Apache-2.0):", code: install },
        { text: "Wait until the address http://localhost:8811/health says \"ok\": true, then type http://localhost:8811 above and press Test." },
      ],
    },
    {
      id: "cloud", label: "On a cloud GPU", blurb: "Rent a GPU by the hour from any provider, including Indian ones. A 24 GB card is enough. Stop it when you are done so it stops billing.",
      tested: "The server commands match the tested path. Docker and tunnel steps were not run here.",
      steps: [
        { text: "Rent a machine with an NVIDIA GPU of 24 GB or more and Ubuntu. Open a terminal on it (ssh)." },
        { text: "Start the server with a key and your page's address allowed:", code: `cd opencell/server\nCELLGEMMA_API_KEY=${k} \\\nCELLGEMMA_CORS=${origin} \\\nCELLGEMMA_RATE_PER_MIN=6 \\\n./start.sh` },
        { text: "Give it an https address (needed if you open this page from https). One command, no account for a quick tunnel:", code: "cloudflared tunnel --url http://localhost:8811" },
        { text: "Paste the https address it prints, and the key, above. Press Test." },
      ],
    },
    {
      id: "team", label: "A server my team runs", blurb: "One shared server for several people. Put it behind your own https address and give each person the key.",
      tested: "The key, allow-list, rate limit and queue cap are covered by automated tests with a stand-in model.",
      steps: [
        { text: "Run it with Docker, which keeps the setup the same on every machine:", code: `docker compose up -d   # from opencell/server, with CELLGEMMA_API_KEY=${k} CELLGEMMA_CORS=${origin} set` },
        { text: "Put your own https proxy in front (Caddy, nginx, a cloud load balancer). Send the real visitor address in X-Forwarded-For and set CELLGEMMA_TRUST_PROXY=1." },
        { text: "Give your team the address and the key. Each person pastes both above." },
      ],
    },
  ];
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** The Connect screen, as markup. `state` is { base, key, remember, result, busy, path }. */
export function connectView(state, { origin = typeof location !== "undefined" ? location.origin : "", reason = "" } = {}) {
  const paths = setupPaths({ origin, key: state.key });
  const cur = paths.find((p) => p.id === state.path) || paths[0];
  const r = state.result;
  const result = state.busy
    ? `<div class="conn-res" role="status" data-testid="conn-result">Testing…</div>`
    : r ? `<div class="conn-res ${r.ok ? "ok" : "bad"}" role="${r.ok ? "status" : "alert"}" data-testid="conn-result" data-code="${esc(r.code)}"><b>${esc(r.title)}</b>${r.fix ? `<p>${esc(r.fix)}</p>` : ""}${r.detail ? `<p class="mono">${esc(r.detail)}</p>` : ""}${r.ok ? `<p>${esc(r.model || "")}${r.gpu ? ` on ${esc(r.gpu)}` : ""}</p>` : ""}</div>`
      : "";
  return `<div class="connect" data-testid="connect">
    ${reason ? `<div class="receipt err" role="alert"><div class="label">Model not reachable</div><p class="muted">${esc(reason)} The three published examples still work. <button class="ghost" type="button" data-retry>Try again</button></p></div>` : ""}
    <h3>Connect your CellGemma</h3>
    <p class="body">OpenCell has no model inside it. It shows the work of a CellGemma you run. Start one with the steps below, then paste its address here. Your address and key stay in this browser.</p>
    <form class="conn-form" id="cf" autocomplete="off">
      <label>Server address<input name="base" type="text" inputmode="url" spellcheck="false" placeholder="http://localhost:8811" value="${esc(state.base)}"></label>
      <label>Access key <small>(only if your server asks for one)</small><span class="keyrow"><input name="key" type="password" spellcheck="false" autocomplete="off" value="${esc(state.key)}"><button type="button" class="ghost" data-makekey>Make a key</button></span></label>
      <label class="check"><input name="remember" type="checkbox" ${state.remember ? "checked" : ""}> Remember on this computer</label>
      <div class="conn-actions"><button class="run" type="submit" ${state.busy ? "disabled" : ""}>Test and connect</button>${state.base ? `<button type="button" class="ghost" data-forget>Forget</button>` : ""}</div>
    </form>
    ${result}
    <h3>No server yet?</h3>
    <div class="paths" role="tablist" aria-label="Ways to run CellGemma">${paths.map((p) => `<button type="button" role="tab" class="path${p.id === cur.id ? " on" : ""}" aria-selected="${p.id === cur.id}" data-path="${p.id}">${esc(p.label)}</button>`).join("")}</div>
    <div class="setup" data-testid="setup" data-shown="${cur.id}"><p class="body">${esc(cur.blurb)}</p>
      <ol>${cur.steps.map((s) => `<li>${esc(s.text)}${s.code ? `<div class="code"><pre>${esc(s.code)}</pre><button type="button" class="ghost" data-copy="${esc(s.code)}">Copy</button></div>` : ""}</li>`).join("")}</ol>
      <p class="cap">${esc(cur.tested)}</p>
      <p class="cap">Full guide with every option: docs/CONNECT.md. The model is free under Apache-2.0 and is for research use only.</p>
    </div>
  </div>`;
}
