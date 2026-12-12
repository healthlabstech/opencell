// Client for the CellGemma API (see server/server.py). It runs wherever you start it: your computer, a cloud GPU, a team server.
// The page talks to "/api" and the dev server forwards that to the server, so the browser never needs the address.
// Use ?api=http://host:8811, or the Connect screen, to point somewhere else.

export class ApiError extends Error {
  /** kind: offline | timeout | loading | invalid | notfound | server */
  constructor(message, { status = 0, kind = "server" } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.kind = kind;
  }
}

/** Which server to talk to: ?api= in the address, else the one the visitor connected earlier, else "/api" (the dev proxy). */
export function apiBase(search = typeof location !== "undefined" ? location.search : "", envBase = "", saved = "") {
  const q = new URLSearchParams(search).get("api");
  return (q || saved || envBase || "/api").replace(/\/+$/, "");
}

/** Turn FastAPI's `detail` (a string, or a list of validation errors) into one readable line. */
export function detailText(detail, fallback = "The model server refused the request.") {
  if (!detail) return fallback;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const parts = detail.map((d) => {
      const where = Array.isArray(d.loc) ? d.loc.filter((x) => x !== "body").join(".") : "";
      return where ? `${where}: ${d.msg}` : d.msg;
    }).filter(Boolean);
    return parts.length ? parts.join("; ") : fallback;
  }
  return fallback;
}

export function createClient({ base = apiBase(), key = "", fetchImpl = (...a) => fetch(...a), timeoutMs = 15000, predictTimeoutMs = 240000 } = {}) {
  const conn = { base, key };
  async function call(path, { method = "GET", body, timeout = timeoutMs, signal } = {}) {
    const ctl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeout);
    if (signal) signal.addEventListener("abort", () => ctl.abort(), { once: true });
    let res;
    try {
      const headers = { ...(body ? { "Content-Type": "application/json" } : {}), ...(conn.key ? { Authorization: `Bearer ${conn.key}` } : {}) };
      res = await fetchImpl(conn.base + path, {
        method, signal: ctl.signal,
        headers: Object.keys(headers).length ? headers : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      if (timedOut) throw new ApiError("The model server took too long to answer.", { kind: "timeout" });
      if (e && e.name === "AbortError") throw new ApiError("Cancelled.", { kind: "cancelled" });
      throw new ApiError("The model server is not reachable.", { kind: "offline" });
    } finally {
      clearTimeout(timer);
    }
    let data = null;
    try { data = await res.json(); } catch { /* body is not JSON */ }
    if (res.ok) return data;
    const msg = detailText(data && data.detail);
    if (res.status === 401) throw new ApiError(msg, { status: 401, kind: "auth" });
    if (res.status === 429) throw new ApiError(msg, { status: 429, kind: "busy" });
    if (res.status === 503) throw new ApiError(msg === "The model server refused the request." ? "The model is still loading." : msg, { status: 503, kind: "loading" });
    if (res.status === 404) throw new ApiError(msg, { status: 404, kind: "notfound" });
    if (res.status === 422) throw new ApiError(msg, { status: 422, kind: "invalid" });
    throw new ApiError(msg === "The model server refused the request." ? `The model server returned ${res.status}.` : msg, { status: res.status, kind: "server" });
  }

  return {
    get base() { return conn.base; },
    get key() { return conn.key; },
    /** Point the client at another server without reloading the page. */
    setConnection({ base: b, key: k = "" }) { conn.base = String(b).replace(/\/+$/, ""); conn.key = k; },
    health: () => call("/health"),
    datasets: () => call("/datasets"),
    sources: () => call("/sources", { timeout: 60000 }),
    gene: (symbol) => call(`/gene/${encodeURIComponent(symbol)}`, { timeout: 25000 }),
    genes: (q = "", limit = 25) => call(`/genes?q=${encodeURIComponent(q)}&limit=${limit}`),
    share: (run, note = "") => call("/share", { method: "POST", body: { consent: true, run, note } }),
    // a longer answer (your own model, up to 8,192 tokens) can take a quarter of an hour
    predict: (body, opts = {}) => call("/predict", { method: "POST", body, timeout: body?.max_new_tokens > 1024 ? Math.max(predictTimeoutMs, 1800000) : predictTimeoutMs, signal: opts.signal }),
  };
}
