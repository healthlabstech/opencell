// Shared bits for the browser tests.
export const HEALTH = { ok: true, loading: false, error: null, model: "google/cellgemma-e4b", gpu: "Example GPU", device: "cuda:0", dtype: "bfloat16", calls: 0, errors: 0, notice: "Research use only." };
// The model repo ships real control cells for two datasets only; the others list with cells: 0 and are not offered.
export const DATASETS = { datasets: [
  { name: "tahoe", kind: "drug", genes: 19720, cells: 100, available: true }, { name: "k562", kind: "gene", genes: 18238, cells: 100, available: true },
  { name: "l1000", kind: "drug", genes: 0, cells: 0, available: false }, { name: "norman", kind: "gene", genes: 0, cells: 0, available: false },
  { name: "parse", kind: "cytokine", genes: 0, cells: 0, available: false }, { name: "tisch", kind: "clinical", genes: 0, cells: 0, available: false },
] };
export const SOURCES = { fetched_at: "2026-12-07T10:00:00Z",
  model: { ok: true, downloads: 16530, likes: 685, license: "apache-2.0" }, tahoe: { ok: true, cells: 95624334 },
  cellxgene: { ok: true, human_cells: 215549150, human_datasets: 1644 } };
export const RESULT = {
  model: "google/cellgemma-e4b", dataset: "tahoe", kind: "drug", cell_idx: 0, perturbation_text: "Drug name: Panobinostat\nDrug SMILES: C\nConcentration: 0.5 uM",
  prompt_tokens: 8200, new_tokens: 310, seconds: { generate: 12.4, total: 12.6 }, tokens_per_second: 25, text: "+GENE1 -DOWN1", up: ["GENE1", "GENE2", "GENE3", "GENE4", "GENE5"], down: ["DOWN1"],
  n_up: 5, n_down: 1, genes_in_dataset: 18080,
  top_changes: { up: [{ gene: "GENE1", lfc: 1.2 }, { gene: "GENE2", lfc: 0.6 }], down: [{ gene: "DOWN1", lfc: -0.9 }] },
  control: { cell_id: "95_006_105-lib_1873", top_genes: ["SERPINE1", "FNDC3B", "NDRG1"], n_expressed: 7000 }, truncated: true,
  prompt: "Examine how the single-cell sample, captured in 'Source:'", notice: "Research use only.",
};

/** Answer every /api call from fixtures. `over` can replace any route with (route) => ... */
export async function mockApi(page, over = {}) {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api/, "");
    if (over[path]) return over[path](route);
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/health") return json(HEALTH);
    if (path === "/datasets") return json(DATASETS);
    if (path === "/sources") return json(SOURCES);
    if (path === "/genes") return json({ total: 3, genes: ["MYC", "TP53"] });
    if (path === "/predict") return json(RESULT);
    if (path.startsWith("/gene/")) { const sym = decodeURIComponent(path.slice(6)); return json({ symbol: sym, name: `${sym} test gene`, summary: "A made-up description for the test.", type: "protein-coding", location: "8q24.21", source: "NCBI Gene, through MyGene.info", source_url: "https://www.ncbi.nlm.nih.gov/gene/1", fetched_at: "2026-12-08T10:00:00Z" }); }
    return json({ detail: "not found" }, 404);
  });
}

export async function offlineApi(page) {
  await page.route("**/api/**", (route) => route.abort("connectionrefused"));
}

/** Collect console errors and uncaught exceptions; ignore network noise from blocked APIs. */
export function watchErrors(page) {
  const errs = [];
  page.on("pageerror", (e) => errs.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|net::ERR|ERR_CONNECTION|favicon/i.test(m.text())) errs.push(m.text()); });
  return errs;
}

/** The published examples 1 and 2 (the Simulations page). */
export async function open(page, qs = "") {
  await page.goto("/simulations/?q=lo&px=0.35" + qs);
  await page.waitForSelector("#rail .ex");
}
/** The Reported benchmarks page. */
export async function openBench(page, qs = "") {
  await page.goto("/benchmarks/?q=lo&px=0.35" + qs);
  await page.waitForSelector("#chart .row");
}
/** The app, already past the front door in "your own server" mode, so the browser tests can talk to the mocked /api. */
export async function openApp(page, qs = "") {
  await page.addInitScript(() => { try { sessionStorage.setItem("cellgemma.mode", "own"); } catch { /* none */ } });
  await page.goto("/app/?q=lo&px=0.35" + qs);
  await page.waitForSelector("#side h2");
}
