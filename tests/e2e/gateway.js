// A pretend gateway for the browser tests and for recording the demo. It answers what gateway/app.py answers,
// with fixed sample data. Nothing here is a real model result.
import { DATASETS, SOURCES, HEALTH } from "./helpers.js";

export const GW = "http://gw.test";
export const SAMPLE = {
  model: "google/cellgemma-e4b", dataset: "tahoe", kind: "drug", cell_idx: 0,
  perturbation_text: "Drug name: Panobinostat\nConcentration: 0.5 uM",
  prompt_tokens: 8200, new_tokens: 310, seconds: { generate: 12.4, total: 12.6 }, tokens_per_second: 25, text: "sample",
  up: ["CDKN1A", "GADD45A", "BTG2", "TXNIP", "HMOX1", "DDIT3", "ATF3", "FOS", "HIST1H2BK", "SESN2"],
  down: ["MYC", "CCNB1", "E2F1", "MKI67", "TOP2A", "PCNA", "CDK1", "CCNA2"],
  n_up: 10, n_down: 8, genes_in_dataset: 18080,
  top_changes: { up: [{ gene: "CDKN1A", lfc: 1.4 }, { gene: "GADD45A", lfc: 1.1 }, { gene: "BTG2", lfc: 0.9 }, { gene: "TXNIP", lfc: 0.8 }], down: [{ gene: "MYC", lfc: -1.2 }, { gene: "CCNB1", lfc: -0.9 }, { gene: "E2F1", lfc: -0.8 }, { gene: "MKI67", lfc: -0.7 }] },
  control: { cell_id: "95_006_105-lib_1873", top_genes: ["SERPINE1", "FNDC3B", "NDRG1"], n_expressed: 7000 }, truncated: false, notice: "Research use only.",
};

/**
 * opts: { runsLeft, queueSteps (how many polls say "queued" first), pollDelay, status, signedIn, over: { "/path": (route) => ... }, log: [] }
 * Returns a state object so a test can read what was asked.
 */
export async function mockGateway(page, opts = {}) {
  const S = { runsLeft: opts.runsLeft ?? 5, runs: [], polls: 0, bodies: [], signedIn: opts.signedIn !== false, ...opts };
  if (S.signedIn) {
    // seed the sign-in once per tab, so a test that signs out and reloads really is signed out
    await page.addInitScript(([k, v]) => { try { if (!sessionStorage.getItem("__seeded")) { sessionStorage.setItem("__seeded", "1"); sessionStorage.setItem(k, v); } } catch {} }, ["cellgemma.session", JSON.stringify({ token: "test-token", expires: Math.floor(Date.now() / 1000) + 36000 })]);
  }
  await page.route("**/config.js", (r) => r.fulfill({ contentType: "text/javascript", body: `window.CELLGEMMA = { gateway: "${GW}", repo: "" };` }));
  await page.route("https://accounts.google.com/**", (r) => r.abort());
  await page.route(`${GW}/**`, async (route) => {
    const req = route.request();
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "x-run-id, x-quota" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const path = new URL(req.url()).pathname;
    if (S.over?.[path]) return S.over[path](route, S);
    const json = (body, status = 200, headers = {}) => route.fulfill({ status, contentType: "application/json", headers: { ...cors, ...headers }, body: JSON.stringify(body) });
    if (path === "/config") return json({ auth: true, google_client_id: "test-client.apps.googleusercontent.com", free_runs: 5, device_runs: 5, notice: "Research use only." });
    if (path === "/status") return json({ online: S.online ?? 4, total: 4, queued: S.queued ?? 3, running: 2, wait_seconds: S.wait ?? 40, notice: "Research use only." });
    if (path === "/me") return json({ runs_left: S.runsLeft, free_runs: 5 });
    if (path === "/datasets") return json(DATASETS);
    if (path === "/sources") return json(SOURCES);
    if (path === "/genes") return json({ total: 3, genes: ["MYC", "TP53"] });
    if (path.startsWith("/gene/")) { const sym = decodeURIComponent(path.slice(6)); return json({ symbol: sym, name: `${sym}, a sample gene`, summary: "A short description from a public gene database.", type: "protein-coding", location: "8q24.21", source: "NCBI Gene, through MyGene.info", source_url: "https://www.ncbi.nlm.nih.gov/gene/1", fetched_at: "2026-12-08T10:00:00Z" }); }
    if (path === "/runs" && req.method() === "POST") {
      S.bodies.push(JSON.parse(req.postData() || "{}"));
      if (S.runsLeft <= 0) return json({ detail: "You have used all your free runs." }, 429, { "x-quota": "account" });
      S.runsLeft -= 1; const id = "run" + (S.runs.length + 1); S.runs.push({ id, polls: 0 });
      return json({ id, status: "queued" }, 202);
    }
    const m = path.match(/^\/runs\/(\w+)$/);
    if (m) {
      const r = S.runs.find((x) => x.id === m[1]); if (!r) return json({ detail: "not found" }, 404);
      if (req.method() === "DELETE") return json({ ok: true });
      r.polls += 1; S.polls += 1;
      const steps = S.queueSteps ?? 2;
      if (r.polls <= steps) return json({ id: r.id, status: "queued", position: Math.max(1, steps - r.polls + 1), wait_seconds: 40, runs_left: S.runsLeft });
      if (r.polls === steps + 1) return json({ id: r.id, status: "running", position: 0, wait_seconds: 0, runs_left: S.runsLeft });
      return json({ id: r.id, status: "done", runs_left: S.runsLeft, result: S.result || SAMPLE });
    }
    return json({ detail: "not found" }, 404);
  });
  return S;
}
