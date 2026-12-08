// The hosted service. The visitor signs in with Google, then each run goes into a line in front of our model servers.
// This file only talks to the gateway (gateway/app.py). It never sees a model server and holds no secret.
// It offers the same methods as the direct client in api.js, so the rest of the page does not care which one it has.
import { ApiError, detailText } from "./api.js";

const DEVICE_KEY = "cellgemma.device";
const SESSION_KEY = "cellgemma.session";

/** A random id for this browser, kept in localStorage. It only helps count free runs per device. It is not a fingerprint. */
export function deviceId(storage, cryptoImpl = typeof crypto !== "undefined" ? crypto : null) {
  try {
    const have = storage.getItem(DEVICE_KEY);
    if (have && /^[A-Za-z0-9_-]{16,64}$/.test(have)) return have;
  } catch { /* storage blocked */ }
  const bytes = new Uint8Array(16);
  if (cryptoImpl?.getRandomValues) cryptoImpl.getRandomValues(bytes); else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  const id = "d" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  try { storage.setItem(DEVICE_KEY, id); } catch { /* the id lives for this page only */ }
  return id;
}

/** The sign-in lives in sessionStorage: it ends when the tab closes. Nothing about the person is kept in the browser. */
export function loadSession(storage, now = Date.now()) {
  try {
    const s = JSON.parse(storage.getItem(SESSION_KEY) || "null");
    if (s && typeof s.token === "string" && s.expires * 1000 > now + 30000) return s;
  } catch { /* none */ }
  return null;
}
export function saveSession(storage, s) { try { storage.setItem(SESSION_KEY, JSON.stringify(s)); } catch { /* none */ } }
export function clearSession(storage) { try { storage.removeItem(SESSION_KEY); } catch { /* none */ } }

export function createHostedClient({ base = "", fetchImpl = (...a) => fetch(...a), storage = null, device = "", pollMs = 2000, timeoutMs = 20000, onChange = () => {} } = {}) {
  const st = { token: "", expires: 0, runsLeft: null, freeRuns: 5, lastStatus: null };
  const root = String(base).replace(/\/+$/, "");
  if (storage) { const s = loadSession(storage); if (s) { st.token = s.token; st.expires = s.expires; } }
  const sleep = (ms, signal) => new Promise((res) => { const t = setTimeout(res, ms); signal?.addEventListener("abort", () => { clearTimeout(t); res(); }, { once: true }); });

  async function call(path, { method = "GET", body, auth = true, timeout = timeoutMs, signal } = {}) {
    const ctl = new AbortController(); let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeout);
    signal?.addEventListener("abort", () => ctl.abort(), { once: true });
    const headers = { "X-Device-Id": device };
    if (body) headers["Content-Type"] = "application/json";
    if (auth && st.token) headers.Authorization = `Bearer ${st.token}`;
    let res;
    try { res = await fetchImpl(root + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: ctl.signal }); }
    catch (e) {
      if (timedOut) throw new ApiError("The service took too long to answer.", { kind: "timeout" });
      if (e && e.name === "AbortError") throw new ApiError("Cancelled.", { kind: "cancelled" });
      throw new ApiError("The service is not reachable. Check your connection and try again.", { kind: "offline" });
    } finally { clearTimeout(timer); }
    let data = null; try { data = await res.json(); } catch { /* not json */ }
    if (res.ok) return { data, headers: res.headers };
    const msg = detailText(data && data.detail, `The service returned ${res.status}.`);
    const kind = res.status === 401 ? "auth" : res.status === 429 ? (res.headers?.get?.("x-quota") ? "quota" : "busy") : res.status === 404 ? "notfound" : res.status === 422 || res.status === 400 ? "invalid" : res.status === 503 ? "busy" : res.status === 409 ? "active" : "server";
    if (kind === "auth") { st.token = ""; if (storage) clearSession(storage); onChange(); }
    const err = new ApiError(msg, { status: res.status, kind });
    err.runId = res.headers?.get?.("x-run-id") || null;
    err.quota = res.headers?.get?.("x-quota") || null;
    throw err;
  }
  const get = async (path, opts) => (await call(path, opts)).data;

  async function poll(id, { signal, onProgress }) {
    let fails = 0;
    for (;;) {
      if (signal?.aborted) {
        try { await call(`/runs/${id}`, { method: "DELETE" }); } catch { /* it may already be running */ }
        throw new ApiError("Cancelled.", { kind: "cancelled" });
      }
      let v;
      try { v = await get(`/runs/${id}`); fails = 0; }
      catch (e) { if (e.kind === "offline" && ++fails < 4) { await sleep(pollMs, signal); continue; } throw e; }
      if (typeof v.runs_left === "number") { st.runsLeft = v.runs_left; onChange(); }
      onProgress?.(v);
      if (v.status === "done") return v.result;
      if (v.status === "error" || v.status === "cancelled") throw new ApiError(v.error || "The run did not finish.", { kind: "server" });
      await sleep(pollMs, signal);
    }
  }

  return {
    hosted: true, label: "Hosted by Health Labs",
    get base() { return root || "(this site)"; }, get key() { return ""; },
    get signedIn() { return !!st.token && st.expires * 1000 > Date.now(); },
    get runsLeft() { return st.runsLeft; }, get freeRuns() { return st.freeRuns; }, get lastStatus() { return st.lastStatus; },
    setConnection() {},
    config: () => get("/config", { auth: false }),
    async signIn(credential) {
      const d = await get("/auth/google", { method: "POST", body: { credential, device }, auth: false });
      st.token = d.token; st.expires = d.expires; st.runsLeft = d.runs_left; st.freeRuns = d.free_runs;
      if (storage) saveSession(storage, { token: d.token, expires: d.expires });
      onChange();
      return d;
    },
    signOut() { st.token = ""; st.runsLeft = null; if (storage) clearSession(storage); onChange(); },
    async me() { const d = await get("/me"); st.runsLeft = d.runs_left; st.freeRuns = d.free_runs; onChange(); return d; },
    async health() {
      const s = await get("/status", { auth: false });
      st.lastStatus = s; onChange();
      return { ok: s.online > 0, loading: false, error: s.online > 0 ? null : "The model servers are offline right now. Try again soon.", gpu: `${s.online} of ${s.total} model servers`, model: "google/cellgemma-e4b", queued: s.queued, wait_seconds: s.wait_seconds, share: false, notice: s.notice };
    },
    datasets: () => get("/datasets"),
    sources: () => get("/sources", { timeout: 60000 }),
    gene: (symbol) => get(`/gene/${encodeURIComponent(symbol)}`, { timeout: 25000 }),
    genes: (q = "", limit = 25) => get(`/genes?q=${encodeURIComponent(q)}&limit=${limit}`),
    async predict(body, opts = {}) {
      const { include_prompt, ...req } = body; // the gateway never returns the prompt
      let id;
      try { id = (await get("/runs", { method: "POST", body: req, signal: opts.signal })).id; }
      catch (e) { if (e.kind === "active" && e.runId) id = e.runId; else throw e; }
      return poll(id, opts);
    },
  };
}
