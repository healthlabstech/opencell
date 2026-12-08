import { describe, it, expect, vi, afterEach } from "vitest";
import { apiBase, detailText, createClient, ApiError } from "../../src/api.js";

const reply = (status, body) => vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => { if (body === undefined) throw new Error("not json"); return body; } }));

afterEach(() => vi.useRealTimers());

describe("apiBase", () => {
  it("defaults to /api", () => expect(apiBase("", "")).toBe("/api"));
  it("uses ?api= when given", () => expect(apiBase("?api=http://x:8811", "")).toBe("http://x:8811"));
  it("strips trailing slashes", () => expect(apiBase("?api=http://x:8811//", "")).toBe("http://x:8811"));
  it("falls back to the env value", () => expect(apiBase("", "https://e/api/")).toBe("https://e/api"));
  it("query wins over env", () => expect(apiBase("?api=/q", "/env")).toBe("/q"));
  it("ignores unrelated params", () => expect(apiBase("?live=1", "")).toBe("/api"));
});

describe("detailText", () => {
  it("passes strings through", () => expect(detailText("no")).toBe("no"));
  it("joins validation errors with their field", () => expect(detailText([{ loc: ["body", "temperature"], msg: "too big" }, { loc: ["body", "cell_idx"], msg: "too small" }])).toBe("temperature: too big; cell_idx: too small"));
  it("handles an error without a location", () => expect(detailText([{ msg: "bad" }])).toBe("bad"));
  it("falls back for empty or odd input", () => { expect(detailText(null)).toMatch(/refused/); expect(detailText([])).toMatch(/refused/); expect(detailText({})).toMatch(/refused/); });
  it("uses a custom fallback", () => expect(detailText(undefined, "x")).toBe("x"));
});

describe("createClient", () => {
  it("GETs health from the base", async () => {
    const f = reply(200, { ok: true });
    const c = createClient({ base: "/api", fetchImpl: f });
    expect(await c.health()).toEqual({ ok: true });
    expect(f.mock.calls[0][0]).toBe("/api/health");
    expect(f.mock.calls[0][1].method).toBe("GET");
  });
  it("encodes the gene query", async () => {
    const f = reply(200, { genes: [] });
    await createClient({ base: "/api", fetchImpl: f }).genes("a b&c", 5);
    expect(f.mock.calls[0][0]).toBe("/api/genes?q=a%20b%26c&limit=5");
  });
  it("POSTs predict as JSON", async () => {
    const f = reply(200, { up: [] });
    await createClient({ base: "/api", fetchImpl: f }).predict({ dataset: "tahoe" });
    const [url, opt] = f.mock.calls[0];
    expect(url).toBe("/api/predict"); expect(opt.method).toBe("POST");
    expect(opt.headers["Content-Type"]).toBe("application/json"); expect(JSON.parse(opt.body)).toEqual({ dataset: "tahoe" });
  });
  it("hits datasets and sources", async () => {
    const f = reply(200, {});
    const c = createClient({ base: "/api", fetchImpl: f });
    await c.datasets(); await c.sources();
    expect(f.mock.calls.map((x) => x[0])).toEqual(["/api/datasets", "/api/sources"]);
  });
  it("maps a network failure to offline", async () => {
    const c = createClient({ fetchImpl: vi.fn(async () => { throw new TypeError("fetch failed"); }) });
    await expect(c.health()).rejects.toMatchObject({ name: "ApiError", kind: "offline" });
  });
  it("maps 503 to loading", async () => {
    const c = createClient({ fetchImpl: reply(503, { detail: "model is still loading" }) });
    await expect(c.health()).rejects.toMatchObject({ kind: "loading", status: 503, message: "model is still loading" });
  });
  it("gives a default message for a bare 503", async () => {
    const c = createClient({ fetchImpl: reply(503, {}) });
    await expect(c.health()).rejects.toMatchObject({ kind: "loading", message: "The model is still loading." });
  });
  it("maps 404 to notfound", async () => {
    const c = createClient({ fetchImpl: reply(404, { detail: "unknown dataset 'x'" }) });
    await expect(c.predict({})).rejects.toMatchObject({ kind: "notfound", message: "unknown dataset 'x'" });
  });
  it("maps 422 with a string detail", async () => {
    const c = createClient({ fetchImpl: reply(422, { detail: "no knowledge-graph sentence for ZZZ" }) });
    await expect(c.predict({})).rejects.toMatchObject({ kind: "invalid", message: "no knowledge-graph sentence for ZZZ" });
  });
  it("maps 422 with validation errors", async () => {
    const c = createClient({ fetchImpl: reply(422, { detail: [{ loc: ["body", "temperature"], msg: "must be at most 1.5" }] }) });
    await expect(c.predict({})).rejects.toMatchObject({ kind: "invalid", message: "temperature: must be at most 1.5" });
  });
  it("maps 500 to server with the detail", async () => {
    const c = createClient({ fetchImpl: reply(500, { detail: "generation failed: cuda oom" }) });
    await expect(c.predict({})).rejects.toMatchObject({ kind: "server", status: 500, message: "generation failed: cuda oom" });
  });
  it("names the status when a 500 has no detail", async () => {
    const c = createClient({ fetchImpl: reply(502, undefined) });
    await expect(c.health()).rejects.toMatchObject({ kind: "server", message: "The model server returned 502." });
  });
  it("times out", async () => {
    vi.useFakeTimers();
    const f = vi.fn((url, { signal }) => new Promise((_, rej) => signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })))));
    const p = createClient({ fetchImpl: f, timeoutMs: 1000 }).health();
    const assertion = expect(p).rejects.toMatchObject({ kind: "timeout" });
    await vi.advanceTimersByTimeAsync(1100);
    await assertion;
  });
  it("gives predict a longer timeout than health", async () => {
    vi.useFakeTimers();
    const f = vi.fn((url, { signal }) => new Promise((_, rej) => signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })))));
    const c = createClient({ fetchImpl: f, timeoutMs: 1000, predictTimeoutMs: 50000 });
    let state = "pending";
    c.predict({}).catch((e) => { state = e.kind; });
    await vi.advanceTimersByTimeAsync(10000);
    expect(state).toBe("pending");
    await vi.advanceTimersByTimeAsync(41000);
    expect(state).toBe("timeout");
  });
  it("cancels on the caller's signal", async () => {
    const f = vi.fn((url, { signal }) => new Promise((_, rej) => signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })))));
    const ctl = new AbortController();
    const p = createClient({ fetchImpl: f }).predict({}, { signal: ctl.signal });
    ctl.abort();
    await expect(p).rejects.toMatchObject({ kind: "cancelled" });
  });
  it("ApiError carries status and kind", () => {
    const e = new ApiError("x", { status: 418, kind: "teapot" });
    expect(e).toBeInstanceOf(Error); expect([e.status, e.kind, e.name]).toEqual([418, "teapot", "ApiError"]);
  });
});

describe("connecting to your own server", () => {
  it("apiBase prefers ?api=, then the saved address, then the proxy", () => {
    expect(apiBase("?api=http://q:1", "", "http://saved:2")).toBe("http://q:1");
    expect(apiBase("", "", "http://saved:2/")).toBe("http://saved:2");
    expect(apiBase("", "", "")).toBe("/api");
  });
  it("sends the key as a Bearer token on every call, with or without a body", async () => {
    const f = reply(200, {});
    const c = createClient({ base: "https://h", key: "k1", fetchImpl: f });
    await c.health(); await c.predict({ a: 1 });
    expect(f.mock.calls[0][1].headers).toEqual({ Authorization: "Bearer k1" });
    expect(f.mock.calls[1][1].headers).toEqual({ "Content-Type": "application/json", Authorization: "Bearer k1" });
  });
  it("sends no headers at all when there is no key and no body", async () => {
    const f = reply(200, {});
    await createClient({ base: "/api", fetchImpl: f }).health();
    expect(f.mock.calls[0][1].headers).toBeUndefined();
  });
  it("setConnection moves the same client to another server and key", async () => {
    const f = reply(200, {});
    const c = createClient({ base: "/api", fetchImpl: f });
    c.setConnection({ base: "https://other.example.com/", key: "abc" });
    await c.health();
    expect(f.mock.calls[0][0]).toBe("https://other.example.com/health");
    expect(f.mock.calls[0][1].headers.Authorization).toBe("Bearer abc");
    expect(c.base).toBe("https://other.example.com"); expect(c.key).toBe("abc");
    c.setConnection({ base: "/api" });
    expect(c.key).toBe("");
  });
  it("401 becomes an auth problem the screen can act on", async () => {
    const f = reply(401, { detail: "This server needs an access key. Add it on the Connect screen." });
    await expect(createClient({ fetchImpl: f }).datasets()).rejects.toMatchObject({ kind: "auth", status: 401 });
  });
  it("429 becomes a busy problem and keeps the server's words", async () => {
    const f = reply(429, { detail: "The model is busy with other runs. Try again in a minute." });
    await expect(createClient({ fetchImpl: f }).predict({})).rejects.toMatchObject({ kind: "busy", message: expect.stringContaining("busy") });
  });
  it("share sends a clear yes with the run", async () => {
    const f = reply(200, { saved: true });
    await createClient({ base: "/api", fetchImpl: f }).share({ dataset: "tahoe" }, "odd");
    const [url, opt] = f.mock.calls[0];
    expect(url).toBe("/api/share"); expect(JSON.parse(opt.body)).toEqual({ consent: true, run: { dataset: "tahoe" }, note: "odd" });
  });
});
