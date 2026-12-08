// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import {
  normalizeAddress, isMixedContent, isLoopback, loadConnection, saveConnection, forgetConnection,
  testConnection, PROBLEMS, makeKey, setupPaths, connectView,
} from "../../src/connect.js";

describe("normalizeAddress", () => {
  it.each([
    ["http://localhost:8811", "http://localhost:8811"],
    ["localhost:8811", "http://localhost:8811"],
    ["192.168.1.20:8811", "http://192.168.1.20:8811"],
    ["192.168.1.20", "http://192.168.1.20"],
    ["gpu.example.com", "https://gpu.example.com"],
    ["gpu.example.com:8811", "http://gpu.example.com:8811"],
    ["https://abc-def.trycloudflare.com/", "https://abc-def.trycloudflare.com"],
    ["  https://x.example.com//  ", "https://x.example.com"],
    ["http://host:8811/health", "http://host:8811"],
    ["http://host:8811/docs", "http://host:8811"],
    ["https://x.example.com/cellgemma/", "https://x.example.com/cellgemma"],
    ["https://x.example.com/cellgemma/health", "https://x.example.com/cellgemma"],
    ["/api", "/api"],
    ["/api/", "/api"],
    ["HTTP://Host:8811", "http://host:8811"],
  ])("%s -> %s", (input, want) => expect(normalizeAddress(input)).toBe(want));

  it.each([[""], ["   "], [null], [undefined], ["ftp://x"], ["http://"], ["://"], ["javascript:alert(1)"]])("%j is not an address", (x) => {
    expect(normalizeAddress(x)).toBeNull();
  });
});

describe("mixed content", () => {
  it("an https page cannot call a plain http server", () => expect(isMixedContent("https://app.example.com/", "http://10.0.0.5:8811")).toBe(true));
  it("except on this computer", () => {
    expect(isMixedContent("https://app.example.com/", "http://localhost:8811")).toBe(false);
    expect(isMixedContent("https://app.example.com/", "http://127.0.0.1:8811")).toBe(false);
  });
  it("http pages and https servers are fine", () => {
    expect(isMixedContent("http://localhost:4330/", "http://10.0.0.5:8811")).toBe(false);
    expect(isMixedContent("https://app.example.com/", "https://gpu.example.com")).toBe(false);
  });
  it("a path on the same site is fine", () => expect(isMixedContent("https://app.example.com/", "/api")).toBe(false));
  it("loopback names", () => { for (const h of ["localhost", "LOCALHOST", "127.0.0.1", "127.1.2.3", "::1", "[::1]"]) expect(isLoopback(h)).toBe(true); expect(isLoopback("10.0.0.1")).toBe(false); });
});

describe("remembering the connection", () => {
  const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), m }; };
  it("round trips", () => { const s = mem(); saveConnection(s, { base: "http://h:8811", key: "k" }); expect(loadConnection(s)).toEqual({ base: "http://h:8811", key: "k" }); });
  it("empty when nothing was saved", () => expect(loadConnection(mem())).toEqual({ base: "", key: "" }));
  it("remember off saves nothing and clears what was there", () => {
    const s = mem(); saveConnection(s, { base: "a", key: "k" }); saveConnection(s, { base: "b", key: "k", remember: false });
    expect(loadConnection(s)).toEqual({ base: "", key: "" });
  });
  it("no key drops an old key", () => { const s = mem(); saveConnection(s, { base: "a", key: "k" }); saveConnection(s, { base: "a", key: "" }); expect(loadConnection(s).key).toBe(""); });
  it("forget clears both", () => { const s = mem(); saveConnection(s, { base: "a", key: "k" }); forgetConnection(s); expect(loadConnection(s)).toEqual({ base: "", key: "" }); });
  it("storage that throws (private mode) never breaks the page", () => {
    const bad = { getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); }, removeItem() { throw new Error("no"); } };
    expect(loadConnection(bad)).toEqual({ base: "", key: "" });
    expect(() => saveConnection(bad, { base: "a" })).not.toThrow();
    expect(() => forgetConnection(bad)).not.toThrow();
  });
});

const HEALTH = { ok: true, loading: false, error: null, model: "google/cellgemma-e4b", gpu: "NVIDIA L4", auth_required: false, share: false };
const reply = (status, body, headers = {}) => ({ ok: status < 400, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => { if (body === undefined) throw new Error("not json"); return body; } });
const PAGE = "http://localhost:4330/";
const run = (fetchImpl, over = {}) => testConnection({ base: "http://gpu:8811", pageUrl: PAGE, fetchImpl, ...over });

describe("testConnection says what is wrong", () => {
  it("nothing typed", async () => expect(await run(vi.fn(), { base: "" })).toMatchObject({ ok: false, code: "empty" }));
  it("not an address", async () => expect(await run(vi.fn(), { base: "ftp://x" })).toMatchObject({ code: "bad" }));
  it("https page, http server: no request is even made", async () => {
    const f = vi.fn();
    const r = await run(f, { pageUrl: "https://app.example.com/", base: "http://10.0.0.5:8811" });
    expect(r.code).toBe("mixed"); expect(f).not.toHaveBeenCalled();
  });
  it("nobody there", async () => {
    const f = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    expect(await run(f)).toMatchObject({ code: "offline", base: "http://gpu:8811" });
    expect(f).toHaveBeenCalledTimes(2); // the second, no-cors, request is what tells "blocked" from "not there"
  });
  it("there, but the browser blocks the reply (CORS)", async () => {
    const f = vi.fn(async (u, o) => { if (o?.mode === "no-cors") return { type: "opaque" }; throw new TypeError("Failed to fetch"); });
    expect(await run(f)).toMatchObject({ code: "cors" });
  });
  it("too slow", async () => {
    const f = vi.fn((u, o) => new Promise((_, rej) => o.signal.addEventListener("abort", () => rej(Object.assign(new Error("a"), { name: "AbortError" })))));
    expect(await run(f, { timeoutMs: 10 })).toMatchObject({ code: "timeout" });
  });
  it("a web page that is not CellGemma", async () => {
    expect((await run(async () => reply(200, undefined))).code).toBe("wrong");
    expect((await run(async () => reply(200, { hello: "world" }))).code).toBe("wrong");
    expect((await run(async () => reply(404, { detail: "nope" }))).code).toBe("wrong");
    expect((await run(async () => reply(200, [1, 2]))).code).toBe("wrong");
    expect((await run(async () => reply(200, null))).code).toBe("wrong");
  });
  it("model still loading", async () => {
    const r = await run(async () => reply(200, { ...HEALTH, ok: false, loading: true }));
    expect(r).toMatchObject({ ok: false, code: "loading" });
  });
  it("model failed to load, with the server's reason", async () => {
    const r = await run(async () => reply(200, { ...HEALTH, ok: false, error: "OutOfMemoryError: CUDA" }));
    expect(r).toMatchObject({ code: "failed", detail: "OutOfMemoryError: CUDA" });
  });
  it("key needed and none given", async () => {
    const f = vi.fn(async (u) => (u.endsWith("/health") ? reply(200, { ...HEALTH, auth_required: true }) : reply(401, { detail: "key" })));
    expect(await run(f)).toMatchObject({ code: "needkey" });
  });
  it("key given but wrong", async () => {
    const f = vi.fn(async (u) => (u.endsWith("/health") ? reply(200, { ...HEALTH, auth_required: true }) : reply(401, { detail: "key" })));
    expect(await run(f, { key: "nope" })).toMatchObject({ code: "wrongkey" });
  });
  it("key right: the check sends it as a Bearer token", async () => {
    const f = vi.fn(async (u) => (u.endsWith("/health") ? reply(200, { ...HEALTH, auth_required: true }) : reply(200, { datasets: [] })));
    const r = await run(f, { key: "good" });
    expect(r).toMatchObject({ ok: true, code: "ok", authRequired: true });
    expect(f.mock.calls[1][1].headers).toEqual({ Authorization: "Bearer good" });
  });
  it("all good, and it says which model and GPU", async () => {
    const r = await run(async () => reply(200, { ...HEALTH, share: true }));
    expect(r).toMatchObject({ ok: true, code: "ok", model: "google/cellgemma-e4b", gpu: "NVIDIA L4", share: true, base: "http://gpu:8811" });
  });
  it("tidies the address before asking", async () => {
    const f = vi.fn(async () => reply(200, HEALTH));
    await run(f, { base: "gpu:8811/health" });
    expect(f.mock.calls[0][0]).toBe("http://gpu:8811/health");
  });
  it("every problem has a title and a next step", () => {
    for (const [code, p] of Object.entries(PROBLEMS)) { expect(p.title.length, code).toBeGreaterThanOrEqual(10); if (code !== "ok") expect(p.fix.length, code).toBeGreaterThan(20); }
  });
  it("never uses jargon the visitor cannot act on without saying what to do", () => {
    expect(PROBLEMS.cors.fix).toMatch(/CELLGEMMA_CORS/);
    expect(PROBLEMS.mixed.fix).toMatch(/https/);
  });
});

describe("keys and setup steps", () => {
  it("a made key is 32 hex characters and different each time", () => {
    const a = makeKey(), b = makeKey();
    expect(a).toMatch(/^[0-9a-f]{32}$/); expect(a).not.toBe(b);
  });
  it("uses the browser's random source when there is one", () => {
    expect(makeKey({ getRandomValues: (b) => { b.fill(255); return b; } })).toBe("ff".repeat(16));
  });
  it("three ways to run a server, each with steps", () => {
    const p = setupPaths({ origin: "https://app.example.com", key: "abc" });
    expect(p.map((x) => x.id)).toEqual(["own", "cloud", "team"]);
    for (const x of p) { expect(x.steps.length).toBeGreaterThan(1); expect(x.tested.length).toBeGreaterThan(10); }
  });
  it("the page's address and the key are filled into the commands", () => {
    const cloud = setupPaths({ origin: "https://app.example.com", key: "abc123" }).find((x) => x.id === "cloud");
    const cmd = cloud.steps.map((s) => s.code || "").join("\n");
    expect(cmd).toContain("CELLGEMMA_API_KEY=abc123"); expect(cmd).toContain("CELLGEMMA_CORS=https://app.example.com");
  });
  it("without a key the command says where to put one", () => {
    expect(JSON.stringify(setupPaths())).toContain("PASTE-A-KEY-HERE");
  });
  it("is honest about what was tested", () => {
    const p = setupPaths();
    expect(p[0].tested).toMatch(/NVIDIA GPU/); expect(p[0].tested).toMatch(/Not yet run on a clean laptop/);
    expect(p[1].tested).toMatch(/not run here/i);
  });
});

describe("connectView", () => {
  it("has the address box, key box, test button and setup steps", () => {
    document.body.innerHTML = connectView({ base: "", key: "", remember: true, result: null, busy: false, path: "own" }, { origin: "http://x" });
    expect(document.querySelector("input[name=base]")).toBeTruthy();
    expect(document.querySelector("input[name=key]").type).toBe("password");
    expect(document.querySelector("button[type=submit]").textContent).toMatch(/Test and connect/);
    expect(document.querySelectorAll("[data-path]").length).toBe(3);
    expect(document.querySelectorAll("[data-copy]").length).toBeGreaterThan(0);
  });
  it("escapes what the visitor typed", () => {
    document.body.innerHTML = connectView({ base: '"><img src=x onerror=alert(1)>', key: "", remember: true, result: null, busy: false, path: "own" });
    expect(document.querySelector("img")).toBeNull();
  });
  it("shows the result with its code, as an alert when bad", () => {
    document.body.innerHTML = connectView({ base: "x", key: "", remember: true, result: { ok: false, code: "cors", ...PROBLEMS.cors }, busy: false, path: "own" });
    const r = document.querySelector("[data-testid=conn-result]");
    expect(r.getAttribute("role")).toBe("alert"); expect(r.dataset.code).toBe("cors"); expect(r.textContent).toMatch(/allow-list/);
  });
  it("the test button is disabled while testing", () => {
    document.body.innerHTML = connectView({ base: "x", key: "", remember: true, result: null, busy: true, path: "own" });
    expect(document.querySelector("button[type=submit]").disabled).toBe(true);
  });
  it("forget only shows when there is something to forget", () => {
    document.body.innerHTML = connectView({ base: "", key: "", remember: true, result: null, busy: false, path: "own" });
    expect(document.querySelector("[data-forget]")).toBeNull();
    document.body.innerHTML = connectView({ base: "x", key: "", remember: true, result: null, busy: false, path: "own" });
    expect(document.querySelector("[data-forget]")).toBeTruthy();
  });
  it("each path tab shows its own steps", () => {
    for (const id of ["own", "cloud", "team"]) {
      document.body.innerHTML = connectView({ base: "", key: "", remember: true, result: null, busy: false, path: id });
      expect(document.querySelector("[data-testid=setup]").dataset.shown).toBe(id);
    }
  });
});
