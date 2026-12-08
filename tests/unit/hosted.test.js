// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHostedClient, deviceId, loadSession, saveSession, clearSession } from "../../src/hosted.js";
import { explainResult, resultCsv, resultJson, downloadName, summaryText, queueText } from "../../src/live-utils.js";

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
const res = (status, body, headers = {}) => ({ ok: status < 400, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => { if (body === undefined) throw new Error("x"); return body; } });
const DEV = "d0123456789abcdef0123456789abcdef";

describe("device id", () => {
  it("is made once and kept", () => {
    const s = mem(); const a = deviceId(s), b = deviceId(s);
    expect(a).toBe(b); expect(a).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
  });
  it("a damaged saved id is replaced", () => {
    const s = mem(); s.setItem("cellgemma.device", "bad!"); expect(deviceId(s)).toMatch(/^d[0-9a-f]{32}$/);
  });
  it("still works when storage is blocked", () => {
    const bad = { getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); } };
    expect(deviceId(bad)).toMatch(/^d[0-9a-f]{32}$/);
  });
});

describe("the sign-in is kept only for the tab", () => {
  it("round trips and expires", () => {
    const s = mem(); saveSession(s, { token: "t", expires: 2000 });
    expect(loadSession(s, 1000 * 1000)).toEqual({ token: "t", expires: 2000 });
    expect(loadSession(s, 1999 * 1000)).toBeNull();      // about to end: treated as ended
    clearSession(s); expect(loadSession(s, 0)).toBeNull();
  });
  it("garbage is ignored", () => { const s = mem(); s.setItem("cellgemma.session", "{nope"); expect(loadSession(s)).toBeNull(); });
});

function client(fetchImpl, over = {}) { return createHostedClient({ base: "https://api.example.com/", fetchImpl, storage: mem(), device: DEV, pollMs: 1, ...over }); }

describe("hosted client", () => {
  it("signs in with the Google credential and the device, and keeps the token for next calls", async () => {
    const f = vi.fn(async (u) => (u.endsWith("/auth/google") ? res(200, { token: "tok", expires: 9999999999, runs_left: 5, free_runs: 5 }) : res(200, { runs_left: 5, free_runs: 5 })));
    const c = client(f);
    expect(c.signedIn).toBe(false);
    await c.signIn("google-credential");
    expect(f.mock.calls[0][0]).toBe("https://api.example.com/auth/google");
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ credential: "google-credential", device: DEV });
    expect(f.mock.calls[0][1].headers.Authorization).toBeUndefined();
    expect(c.signedIn).toBe(true); expect(c.runsLeft).toBe(5);
    await c.me();
    expect(f.mock.calls[1][1].headers).toMatchObject({ Authorization: "Bearer tok", "X-Device-Id": DEV });
  });
  it("sign out forgets the token everywhere", async () => {
    const s = mem(); const f = vi.fn(async () => res(200, { token: "tok", expires: 9999999999, runs_left: 5, free_runs: 5 }));
    const c = client(f, { storage: s }); await c.signIn("x");
    expect(s.m.has("cellgemma.session")).toBe(true);
    c.signOut(); expect(c.signedIn).toBe(false); expect(s.m.has("cellgemma.session")).toBe(false);
  });
  it("a saved session is picked up on a new page", () => {
    const s = mem(); saveSession(s, { token: "tok", expires: Math.floor(Date.now() / 1000) + 3600 });
    expect(client(vi.fn(), { storage: s }).signedIn).toBe(true);
  });
  it("health comes from the public status and says how many model servers are up", async () => {
    const c = client(async () => res(200, { online: 3, total: 4, queued: 2, wait_seconds: 120, notice: "n" }));
    expect(await c.health()).toMatchObject({ ok: true, gpu: "3 of 4 model servers", queued: 2, wait_seconds: 120 });
  });
  it("no model server online is reported as not ok, with a plain reason", async () => {
    const h = await client(async () => res(200, { online: 0, total: 4, queued: 0 })).health();
    expect(h.ok).toBe(false); expect(h.error).toMatch(/offline/);
  });
  it.each([
    [401, {}, "auth"], [429, { "x-quota": "account" }, "quota"], [429, {}, "busy"], [503, {}, "busy"], [404, {}, "notfound"], [422, {}, "invalid"], [409, { "x-run-id": "r1" }, "active"], [500, {}, "server"],
  ])("HTTP %i %j becomes the %s problem", async (status, headers, kind) => {
    const c = client(async () => res(status, { detail: "words from the server" }, headers));
    await expect(c.datasets()).rejects.toMatchObject({ kind, message: "words from the server" });
  });
  it("a 401 ends the local session", async () => {
    const s = mem(); saveSession(s, { token: "tok", expires: Math.floor(Date.now() / 1000) + 3600 });
    const onChange = vi.fn(); const c = client(async () => res(401, { detail: "Sign in again." }), { storage: s, onChange });
    await expect(c.me()).rejects.toMatchObject({ kind: "auth" });
    expect(c.signedIn).toBe(false); expect(s.m.has("cellgemma.session")).toBe(false); expect(onChange).toHaveBeenCalled();
  });
  it("network failure is offline; abort is cancelled", async () => {
    await expect(client(async () => { throw new TypeError("Failed to fetch"); }).datasets()).rejects.toMatchObject({ kind: "offline" });
    await expect(client(async () => { throw Object.assign(new Error("a"), { name: "AbortError" }); }).datasets()).rejects.toMatchObject({ kind: "cancelled" });
  });
});

describe("a run through the line", () => {
  const view = (status, over = {}) => ({ id: "r1", status, position: 0, wait_seconds: 0, runs_left: 4, ...over });
  it("submits, shows the place in line, and returns the result", async () => {
    const seq = [view("queued", { position: 2, wait_seconds: 120 }), view("queued", { position: 1, wait_seconds: 60 }), view("running"), view("done", { result: { up: ["MYC"] } })];
    const f = vi.fn(async (u, o) => (o.method === "POST" ? res(202, view("queued", { position: 2 })) : res(200, seq.shift())));
    const seen = []; const c = client(f);
    const out = await c.predict({ dataset: "tahoe", include_prompt: true, perturbation: { kind: "drug" } }, { onProgress: (p) => seen.push(p.status + p.position) });
    expect(out).toEqual({ up: ["MYC"] });
    expect(seen).toEqual(["queued2", "queued1", "running0", "done0"]);
    expect(JSON.parse(f.mock.calls[0][1].body).include_prompt).toBeUndefined();     // the prompt is never asked for
    expect(c.runsLeft).toBe(4);
  });
  it("a run that already exists is picked up instead of started twice", async () => {
    const f = vi.fn(async (u, o) => (o.method === "POST" ? res(409, { detail: "busy" }, { "x-run-id": "r9" }) : res(200, view("done", { id: "r9", result: { ok: 1 } }))));
    expect(await client(f).predict({ dataset: "tahoe" })).toEqual({ ok: 1 });
    expect(f.mock.calls[1][0]).toBe("https://api.example.com/runs/r9");
  });
  it("an error from the model comes back as a plain error", async () => {
    const f = vi.fn(async (u, o) => (o.method === "POST" ? res(202, view("queued")) : res(200, view("error", { error: "The model could not run this request." }))));
    await expect(client(f).predict({ dataset: "tahoe" })).rejects.toMatchObject({ message: "The model could not run this request." });
  });
  it("a refused start (quota) says why and keeps the quota kind", async () => {
    const f = vi.fn(async () => res(429, { detail: "You have used your 5 free runs." }, { "x-quota": "account" }));
    await expect(client(f).predict({ dataset: "tahoe" })).rejects.toMatchObject({ kind: "quota", quota: "account" });
  });
  it("stopping while waiting cancels the run in the line", async () => {
    const ctl = new AbortController();
    const f = vi.fn(async (u, o) => {
      if (o.method === "POST") return res(202, view("queued"));
      if (o.method === "DELETE") return res(200, view("cancelled"));
      ctl.abort(); return res(200, view("queued"));
    });
    await expect(client(f).predict({ dataset: "tahoe" }, { signal: ctl.signal })).rejects.toMatchObject({ kind: "cancelled" });
    expect(f.mock.calls.some(([u, o]) => o.method === "DELETE" && u.endsWith("/runs/r1"))).toBe(true);
  });
  it("a short network blip while waiting does not lose the run", async () => {
    let n = 0;
    const f = vi.fn(async (u, o) => { if (o.method === "POST") return res(202, view("queued")); if (n++ < 2) throw new TypeError("x"); return res(200, view("done", { result: { ok: 1 } })); });
    expect(await client(f).predict({ dataset: "tahoe" })).toEqual({ ok: 1 });
  });
  it("a long outage gives up with an offline problem", async () => {
    const f = vi.fn(async (u, o) => { if (o.method === "POST") return res(202, view("queued")); throw new TypeError("x"); });
    await expect(client(f).predict({ dataset: "tahoe" })).rejects.toMatchObject({ kind: "offline" });
  });
});

const R = { dataset: "tahoe", kind: "drug", model: "google/cellgemma-e4b", n_up: 40, n_down: 12, perturbation_text: "Drug name: Panobinostat\nDrug SMILES: C\nConcentration: 0.5 uM",
  top_changes: { up: [{ gene: "AAA", lfc: 1.234567 }, { gene: "BBB", lfc: 0.5 }, { gene: "CCC", lfc: 0.4 }], down: [{ gene: "XXX", lfc: -0.9 }] }, control: { cell_id: "cell-1" }, up: ["AAA"], down: ["XXX"], text: "+AAA -XXX", truncated: true };

describe("reading and keeping a result", () => {
  it("explains the result in plain words", () => {
    const e = explainResult(R);
    expect(e.what[0]).toBe("40 genes are predicted to become more active, led by AAA, BBB and CCC.");
    expect(e.what[1]).toMatch(/12 genes .* less active, led by XXX\./);
    expect(e.what.join(" ")).toMatch(/not a measurement/); expect(e.what.join(" ")).toMatch(/stopped early/);
    expect(e.next.join(" ")).toMatch(/Compare treatments/); expect(e.next.join(" ")).toMatch(/lab/);
  });
  it("a gene knockdown is pointed at ranking targets", () => {
    expect(explainResult({ ...R, kind: "gene" }).next[0]).toMatch(/Rank targets/);
  });
  it("copes with nothing moving", () => {
    const e = explainResult({ ...R, n_up: 0, n_down: 0, top_changes: { up: [], down: [] }, truncated: false });
    expect(e.what[0]).toMatch(/No genes are predicted to become more active/);
  });
  it("the CSV is one row per gene with the treatment and the date", () => {
    const rows = resultCsv(R, new Date("2026-12-08T10:00:00Z")).trim().split("\r\n");
    expect(rows[0]).toBe("gene,direction,rank,predicted_change,dataset,treatment,control_cell,model,date");
    expect(rows).toHaveLength(5);
    expect(rows[1]).toMatch(/^AAA,up,1,1\.2346,tahoe,.*Panobinostat.*,cell-1,google\/cellgemma-e4b,2026-12-08$/);
    expect(rows[4]).toMatch(/^XXX,down,1,-0\.9000,/);
  });
  it("a typed treatment can never become a spreadsheet formula, and quotes are escaped", () => {
    const evil = { ...R, perturbation_text: 'Drug name: =HYPERLINK("http://x","y")\nDrug SMILES: C' };
    const csv = resultCsv(evil, new Date("2026-12-08T10:00:00Z"));
    expect(csv).not.toMatch(/,=HYPERLINK/); expect(csv).toMatch(/'=HYPERLINK/); expect(csv).toMatch(/""http:/);
  });
  it("the JSON holds the full record and the research notice", () => {
    const j = JSON.parse(resultJson(R, { dataset: "tahoe" }, new Date("2026-12-08T10:00:00Z")));
    expect(j).toMatchObject({ tool: "OpenCell", dataset: "tahoe", up: ["AAA"], control_cell: "cell-1", request: { dataset: "tahoe" } });
    expect(j.note).toMatch(/Research use only/); expect(j.prompt).toBeUndefined();
  });
  it("file names are safe and dated", () => {
    expect(downloadName(R, "csv", new Date("2026-12-08T10:00:00Z"))).toMatch(/^cellgemma-[a-z0-9-]+-2026-12-08\.csv$/);
    expect(downloadName({ dataset: "../../x" }, "json", new Date("2026-12-08T10:00:00Z"))).not.toMatch(/[./\\]{2}/);
  });
  it("a summary to paste into a message", () => { expect(summaryText(R)).toMatch(/Research use only/); });
});

describe("the line, in words", () => {
  it("next, number N, and a rough wait", () => {
    expect(queueText({ status: "queued", position: 1, wait_seconds: 40 })).toBe("You are next in line. Estimated wait: about a minute.");
    expect(queueText({ status: "queued", position: 4, wait_seconds: 300 })).toBe("You are number 4 in line. Estimated wait: about 5 minutes.");
    expect(queueText({ status: "queued", position: 2, wait_seconds: 5 })).toMatch(/under a minute/);
  });
  it("running, and nothing yet", () => {
    expect(queueText({ status: "running" })).toMatch(/working on your run/);
    expect(queueText(null)).toMatch(/Sending/);
  });
});
