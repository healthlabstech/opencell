// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createLive } from "../../src/live.js";
import { ApiError } from "../../src/api.js";

const DATASETS = [
  { name: "tahoe", kind: "drug", genes: 100, cells: 5 }, { name: "k562", kind: "gene", genes: 100, cells: 3 },
  { name: "parse", kind: "cytokine", genes: 100, cells: 2 }, { name: "tisch", kind: "clinical", genes: 100, cells: 2 },
];
const RESULT = {
  dataset: "tahoe", cell_idx: 0, perturbation_text: "Drug name: Panobinostat\nDrug SMILES: C", prompt_tokens: 8200, new_tokens: 310, seconds: { generate: 12.4 }, tokens_per_second: 25,
  up: ["GENE1", "GENE2", "GENE3", "GENE4", "GENE5"], down: ["DOWN1"], n_up: 5, n_down: 1, genes_in_dataset: 18080,
  top_changes: { up: [{ gene: "GENE1", lfc: 1.2 }, { gene: "GENE2", lfc: 0.6 }], down: [{ gene: "DOWN1", lfc: -0.9 }] }, prompt: "Examine how the single-cell sample",
};
const SOURCES = {
  model: { ok: true, downloads: 16530, license: "apache-2.0" }, tahoe: { ok: true, cells: 95624334 },
  cellxgene: { ok: true, human_cells: 215549150, human_datasets: 1644 },
};
const flush = () => new Promise((r) => setTimeout(r, 0));
const settle = () => new Promise((r) => setTimeout(r, 950)); // the knob moment: the result shows "before" first, then "after"

let side, api, onResult, live;
function setup(over = {}, opts = {}) {
  side = document.createElement("aside"); document.body.innerHTML = ""; document.body.append(side);
  api = {
    health: vi.fn(async () => ({ ok: true })), datasets: vi.fn(async () => ({ datasets: DATASETS })),
    sources: vi.fn(async () => SOURCES), predict: vi.fn(async () => RESULT), ...over,
  };
  onResult = vi.fn();
  live = createLive({ api, side, onResult, ...opts });
}
const q = (s) => side.querySelector(s);
// after an answer the form sits behind "Change treatment", as in the design
const submit = () => { if (!q("#lf")) q("[data-change-treatment]")?.click(); q("#lf").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); };

beforeEach(() => setup());

describe("opening the panel", () => {
  it("shows the form once the model answers, starting from the panobinostat preset", async () => {
    await live.enter(); await flush();
    expect(q("select[name=dataset]").value).toBe("tahoe");
    expect(q("input[name=name]").value).toBe("Panobinostat");
    expect(q("input[name=concentration]").value).toBe("0.5 uM");
    expect(q(".run").textContent).toMatch(/Run on the model/);
  });
  it("groups datasets by kind", async () => {
    await live.enter();
    expect([...side.querySelectorAll("optgroup")].map((g) => g.label)).toEqual(["Drug", "Gene knockdown", "Cytokine", "Clinical treatment"]);
  });
  it("says it is a new prediction, and research only", async () => {
    await live.enter();
    expect(side.textContent).toMatch(/Reads a real cell and predicts which genes move/); expect(side.textContent).toMatch(/Research only|A prediction, not a lab result|Run on the model/);
  });
  it("shows an offline message and the retry button when the server is down", async () => {
    setup({ health: vi.fn(async () => { throw new ApiError("The model server is not reachable.", { kind: "offline" }); }) });
    await live.enter();
    expect(q("[role=alert]").textContent).toMatch(/not reachable/); expect(q("[data-retry]")).toBeTruthy(); expect(q("#lf")).toBeNull();
    expect(side.textContent).toMatch(/published examples still work/);
  });
  it("retry tries again and recovers", async () => {
    let n = 0;
    setup({ health: vi.fn(async () => { if (n++ === 0) throw new ApiError("down", { kind: "offline" }); return { ok: true }; }) });
    await live.enter(); q("[data-retry]").click(); await flush(); await flush();
    expect(q("#lf")).toBeTruthy();
  });
  it("shows the loading state when the model has not finished loading", async () => {
    setup({ health: vi.fn(async () => ({ ok: false, loading: true })) });
    await live.enter();
    expect(q("[role=alert]").textContent).toMatch(/loading/i);
  });
  it("loads the datasets only once across visits", async () => {
    await live.enter(); await live.enter();
    expect(api.datasets).toHaveBeenCalledTimes(1);
  });
});

describe("real data panel", () => {
  it("shows live counts with their sources", async () => {
    await live.enter(); await flush(); await flush();
    const s = q("[data-testid=sources]").textContent;
    expect(s).toMatch(/215\.5 million human cells/); expect(s).toMatch(/95\.6 million cells/); expect(s).toMatch(/16,530 downloads/); expect(s).toMatch(/apache-2\.0/);
    expect(q("[data-testid=sources] a[href^='https://huggingface.co/google/cellgemma-e4b']")).toBeTruthy();
  });
  it("says so when sources are unreachable", async () => {
    setup({ sources: vi.fn(async () => { throw new ApiError("x", { kind: "offline" }); }) });
    await live.enter(); await flush(); await flush();
    expect(side.textContent).toMatch(/could not be reached/);
  });
  it("marks one failed source without hiding the others", async () => {
    setup({ sources: vi.fn(async () => ({ ...SOURCES, tahoe: { ok: false } })) });
    await live.enter(); await flush(); await flush();
    expect(q("[data-testid=sources] .miss")).toBeTruthy(); expect(q("[data-testid=sources]").textContent).toMatch(/215\.5 million/);
  });
});

describe("form behaviour", () => {
  beforeEach(async () => { await live.enter(); await flush(); });
  it("lists only the datasets that have control cells", async () => {
    setup({ datasets: vi.fn(async () => ({ datasets: [...DATASETS, { name: "l1000", kind: "drug", genes: 0, cells: 0 }, { name: "norman", kind: "gene", genes: 0, cells: 0 }] })) });
    await live.enter(); await flush();
    const vals = [...side.querySelectorAll("select[name=dataset] option")].map((o) => o.value);
    expect(vals).not.toContain("l1000"); expect(vals).not.toContain("norman"); expect(vals).toContain("tahoe");
  });
  it("preset buttons fill the form", () => {
    q("[data-preset=myc]").click();
    expect(q("select[name=dataset]").value).toBe("k562"); expect(q("input[name=genes]").value).toBe("MYC"); expect(q("input[name=name]")).toBeNull();
  });
  it("changing the dataset swaps the fields for its kind", () => {
    const sel = q("select[name=dataset]"); sel.value = "parse"; sel.dispatchEvent(new Event("change", { bubbles: true }));
    expect(q("input[name=gene]")).toBeTruthy(); expect(q("input[name=smiles]")).toBeNull();
    const sel2 = q("select[name=dataset]"); sel2.value = "tisch"; sel2.dispatchEvent(new Event("change", { bubbles: true }));
    expect(q("input[name=text]")).toBeTruthy();
  });
  it("limits the control cell to the cells shipped for that dataset", () => {
    q("[data-preset=myc]").click();
    expect(q("input[name=cell]").max).toBe("3"); expect(q(".cellrow small").textContent).toBe("· of 3");
  });
  it("keeps typed values across a re-render triggered by the result", async () => {
    const i = q("input[name=name]"); i.value = "Vorinostat"; i.dispatchEvent(new Event("input", { bubbles: true }));
    submit(); await flush();
    expect(api.predict.mock.calls[0][0].perturbation.name).toBe("Vorinostat");
  });
});

describe("running a prediction", () => {
  beforeEach(async () => { await live.enter(); await flush(); });
  it("sends the request the API expects, without asking for the prompt", async () => {
    submit(); await flush();
    const body = api.predict.mock.calls[0][0];
    expect(body).toMatchObject({ dataset: "tahoe", cell_idx: 0, top_n: 12, include_prompt: false, perturbation: { kind: "drug", name: "Panobinostat" } });
    expect(api.predict.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });
  it("shows a progress card while waiting, then the result", async () => {
    let done; api.predict.mockImplementation(() => new Promise((r) => { done = r; }));
    submit(); await flush();
    expect(q(".run-card")).toBeTruthy(); expect(q(".run").disabled).toBe(true); expect(q(".run").textContent).toMatch(/Running/);
    done(RESULT); await flush();
    expect(q(".run-card")).toBeNull(); expect(q("[data-testid=result]")).toBeTruthy();
  });
  it("swaps the form for the run summary and the prediction, with a way back", async () => {
    submit(); await flush();
    expect(q(".pane-l [data-testid=runsum]")).toBeTruthy(); expect(q(".pane-r [data-testid=result]")).toBeTruthy();
    expect(q("#lf")).toBeNull(); expect(q("[data-change-treatment]")).toBeTruthy();
    q("[data-change-treatment]").click(); expect(q("#lf")).toBeTruthy(); expect(q("[data-testid=result]")).toBeNull();
  });
  it("scrolls the result into view when it lands", async () => {
    const spy = vi.fn(); Element.prototype.scrollIntoView = spy;
    submit(); await flush();
    expect(spy).toHaveBeenCalled(); delete Element.prototype.scrollIntoView;
  });
  it("renders counts and bars in plain words", async () => {
    submit(); await flush(); await settle();
    expect(q("[data-testid=summary]").textContent).toBe("5 genes turned up and 1 turned down, out of 18,080.");
    expect(side.querySelectorAll(".bars .up").length).toBe(2); expect(side.querySelectorAll(".bars .down").length).toBe(1);
    expect(q(".bars .up b").textContent).toBe("+1.20"); expect(q(".bars .down b").textContent).toBe("−0.90");
  });
  it("shows the real control cell and its most active genes", async () => {
    api.predict.mockResolvedValue({ ...RESULT, control: { cell_id: "95_006_105-lib_1873", top_genes: ["SERPINE1", "FNDC3B"], n_expressed: 7000 } });
    submit(); await flush();
    expect(q("[data-testid=control]").textContent).toMatch(/Real control cell\s*95_006_105-lib_1873/); expect(q("[data-testid=control]").textContent).toMatch(/Its most active genes: SERPINE1, FNDC3B\./);
  });
  it("copes with an answer that has no control info", async () => {
    submit(); await flush();
    expect(q("[data-testid=control]")).toBeNull();
  });
  it("keeps prompt text, token counts and speeds off the screen by default", async () => {
    submit(); await flush();
    const t = side.textContent;
    expect(t).not.toMatch(/token/i); expect(t).not.toMatch(/tok\/s/); expect(t).not.toMatch(/Examine how/); expect(t).not.toMatch(/What the model was given/);
    expect(q("[data-testid=technical]")).toBeNull();
  });
  it("shows them only when details are asked for", async () => {
    setup({}, { details: true }); await live.enter(); await flush();
    submit(); await flush();
    expect(q(".stats").textContent).toMatch(/8,200 tokens/); expect(q(".stats").textContent).toMatch(/12 s/); expect(q(".stats").textContent).toMatch(/25 tok\/s/);
    expect(q("details pre").textContent).toMatch(/^Examine how/);
    expect(api.predict.mock.calls[0][0].include_prompt).toBe(true);
  });
  it("shows dataset names in plain words, not codes", async () => {
    const opts = [...side.querySelectorAll("select[name=dataset] option")].map((o) => o.textContent);
    expect(opts).toContain("Cancer cell lines · Tahoe-100M");
    expect(opts.every((t) => t.includes(" · "))).toBe(true);
  });
  it("hands the result to the page so the 3D cell can light up", async () => {
    submit(); await flush();
    expect(onResult).toHaveBeenCalledWith(RESULT, expect.objectContaining({ kind: "drug", dataset: "tahoe" }));
  });
  it("says so when the model was stopped early, and not otherwise", async () => {
    api.predict.mockResolvedValue({ ...RESULT, truncated: true });
    submit(); await flush();
    expect(q(".runsum .note").textContent).toMatch(/stopped early/);
    api.predict.mockResolvedValue({ ...RESULT, truncated: false });
    submit(); await flush();
    expect(q(".runsum .note")).toBeNull();
  });
  it("shows five genes each way and the rest on request", async () => {
    api.predict.mockResolvedValue({ ...RESULT, top_changes: { up: Array.from({ length: 8 }, (_, i) => ({ gene: `U${i}`, lfc: 1 - i / 10 })), down: [{ gene: "D0", lfc: -0.5 }] } });
    submit(); await flush();
    expect(side.querySelectorAll(".bars .up").length).toBe(5); q("[data-more]").click();
    expect(side.querySelectorAll(".bars .up").length).toBe(8);
  });
  it("escapes anything the server sends back", async () => {
    setup({}, { details: true }); await live.enter(); await flush();
    api.predict.mockResolvedValue({ ...RESULT, top_changes: { up: [{ gene: "<img src=x onerror=alert(1)>", lfc: 1 }], down: [] }, prompt: "<script>x</script>" });
    submit(); await flush();
    expect(side.querySelector("img")).toBeNull(); expect(side.querySelector("script")).toBeNull(); expect(side.textContent).toContain("<img src=x");
  });
  it("shows 'Nothing' when a side is empty", async () => {
    api.predict.mockResolvedValue({ ...RESULT, top_changes: { up: [], down: [] }, n_up: 0, n_down: 0 });
    submit(); await flush();
    expect(side.querySelectorAll(".bars .none").length).toBe(2);
  });
  it("does not call the API for an invalid form and says why", async () => {
    const i = q("input[name=concentration]"); i.value = "lots"; i.dispatchEvent(new Event("input", { bubbles: true }));
    submit(); await flush();
    expect(api.predict).not.toHaveBeenCalled(); expect(q("[role=alert]").textContent).toMatch(/unit/);
  });
  it("shows the server's reason on a 422", async () => {
    api.predict.mockRejectedValue(new ApiError("no knowledge-graph sentence for ZZZ", { kind: "invalid", status: 422 }));
    q("[data-preset=myc]").click(); submit(); await flush();
    expect(q("[data-testid=error]").textContent).toMatch(/no knowledge-graph sentence for ZZZ/);
    expect(q("[data-testid=result]")).toBeNull();
  });
  it("shows a timeout and lets the visitor try again", async () => {
    api.predict.mockRejectedValueOnce(new ApiError("The model server took too long to answer.", { kind: "timeout" }));
    submit(); await flush();
    expect(q("[data-testid=error]").textContent).toMatch(/too long/);
    submit(); await flush();
    expect(q("[data-testid=result]")).toBeTruthy();
  });
  it("ignores a second submit while one is running", async () => {
    api.predict.mockImplementation(() => new Promise(() => {}));
    submit(); await flush(); submit(); await flush();
    expect(api.predict).toHaveBeenCalledTimes(1);
  });
  it("Stop cancels the request and returns to the form", async () => {
    api.predict.mockImplementation((b, { signal }) => new Promise((_, rej) => signal.addEventListener("abort", () => rej(new ApiError("Cancelled.", { kind: "cancelled" })))));
    submit(); await flush();
    q("[data-cancel]").click(); await flush();
    expect(q(".run-card")).toBeNull(); expect(q(".run").disabled).toBe(false); expect(q("[data-testid=error]")).toBeNull();
  });
  it("leaving the panel cancels a running request", async () => {
    let aborted = false;
    api.predict.mockImplementation((b, { signal }) => new Promise(() => signal.addEventListener("abort", () => { aborted = true; })));
    submit(); await flush(); live.exit();
    expect(aborted).toBe(true);
  });
  it("a gene dataset sends a gene request", async () => {
    q("[data-preset=myc]").click(); submit(); await flush();
    expect(api.predict.mock.calls[0][0]).toMatchObject({ dataset: "k562", perturbation: { kind: "gene", gene: "MYC" } });
  });
  it("a cytokine dataset sends a cytokine request", async () => {
    const sel = q("select[name=dataset]"); sel.value = "parse"; sel.dispatchEvent(new Event("change", { bubbles: true }));
    q("input[name=gene]").value = "ifng"; q("input[name=gene]").dispatchEvent(new Event("input", { bubbles: true }));
    submit(); await flush();
    expect(api.predict.mock.calls[0][0]).toMatchObject({ dataset: "parse", perturbation: { kind: "cytokine", gene: "IFNG" } });
  });
});


/* ------------------------------------------------------------------ the four pokes */
describe("the four kinds of poke", () => {
  const pokes = () => [...side.querySelectorAll(".poke")];
  it("shows all four, even when only some can run", async () => {
    setup({ datasets: vi.fn(async () => ({ datasets: [{ name: "tahoe", kind: "drug", cells: 3 }, { name: "k562", kind: "gene", cells: 3 }, { name: "parse", kind: "cytokine", cells: 0 }, { name: "tisch", kind: "clinical", cells: 0 }] })) });
    await live.enter(); await flush();
    expect(pokes().map((b) => b.dataset.poke)).toEqual(["drug", "gene", "cytokine", "clinical"]);
    expect(pokes().map((b) => b.disabled)).toEqual([false, false, true, true]);
  });
  it("says why a kind cannot run, in words", async () => {
    setup({ datasets: vi.fn(async () => ({ datasets: [{ name: "tahoe", kind: "drug", cells: 3 }, { name: "parse", kind: "cytokine", cells: 0 }] })) });
    await live.enter(); await flush();
    const cyto = pokes().find((b) => b.dataset.poke === "cytokine");
    expect(cyto.textContent).toMatch(/Needs control cells/);
    expect(cyto.getAttribute("aria-disabled")).toBe("true");
  });
  it("marks the chosen kind", async () => {
    await live.enter(); await flush();
    expect(pokes().find((b) => b.getAttribute("aria-checked") === "true").dataset.poke).toBe("drug");
  });
  it("picking a kind switches the form and the dataset", async () => {
    await live.enter(); await flush();
    q("[data-poke=gene]").click();
    expect(q("input[name=genes]")).toBeTruthy(); expect(q("select[name=dataset]").value).toBe("k562");
    expect(q("[data-poke=gene]").getAttribute("aria-checked")).toBe("true");
  });
  it("clicking a disabled kind does nothing", async () => {
    setup({ datasets: vi.fn(async () => ({ datasets: [{ name: "tahoe", kind: "drug", cells: 3 }, { name: "parse", kind: "cytokine", cells: 0 }] })) });
    await live.enter(); await flush();
    q("[data-poke=cytokine]").click();
    expect(q("input[name=name]")).toBeTruthy();
  });
  it("tells the 3D cell which poke to show", async () => {
    const onPoke = vi.fn(); setup({}, { onPoke }); await live.enter(); await flush();
    q("[data-poke=cytokine]").click();
    expect(onPoke).toHaveBeenCalledWith("cytokine", 4);
  });
  it("starts the poke picture when a run starts and stops it when the answer lands", async () => {
    const onPoke = vi.fn(), onRun = vi.fn(); setup({}, { onPoke, onRun }); await live.enter(); await flush();
    submit(); await flush();
    expect(onRun).toHaveBeenCalledWith(expect.objectContaining({ kind: "drug" }));
    expect(onPoke).toHaveBeenLastCalledWith(null);
  });
  it("stops the picture when the run fails", async () => {
    const onPoke = vi.fn(); setup({ predict: vi.fn(async () => { throw new ApiError("boom", { kind: "server" }); }) }, { onPoke });
    await live.enter(); await flush(); submit(); await flush();
    expect(onPoke).toHaveBeenLastCalledWith(null);
  });
});

/* ------------------------------------------------------------------ which cell */
describe("which cell is this", () => {
  it("names the cell type in plain words under the dataset", async () => {
    await live.enter(); await flush();
    expect(q("[data-testid=celltype]").textContent).toMatch(/A549/);
  });
  it("changes the line when the dataset changes, and tells the page to restyle the cell", async () => {
    const onLook = vi.fn(); setup({}, { onLook }); await live.enter(); await flush();
    const sel = q("select[name=dataset]"); sel.value = "k562"; sel.dispatchEvent(new Event("change", { bubbles: true }));
    expect(q("[data-testid=celltype]").textContent).toMatch(/K562/); expect(onLook).toHaveBeenLastCalledWith("k562", expect.anything());
  });
  it("puts the cell type, not the dataset code, in the result heading", async () => {
    await live.enter(); await flush();
    submit(); await flush();
    expect(q("[data-testid=runsum]").textContent).toMatch(/A549, control cell 1/); expect(q("[data-testid=runsum]").textContent).toMatch(/Tahoe-100M/); expect(q("[data-testid=runsum]").textContent).not.toMatch(/tahoe\b(?!-)/);
  });
});

/* ------------------------------------------------------------------ the knob moment */
describe("before and after the treatment", () => {
  beforeEach(async () => { await live.enter(); await flush(); });
  it("tells the cell it is 'before' first, then 'after'", async () => {
    const onPhase = vi.fn(); setup({}, { onPhase }); await live.enter(); await flush();
    submit(); await flush();
    expect(onPhase).toHaveBeenCalledWith(false);
    await settle();
    expect(onPhase).toHaveBeenLastCalledWith(true);
  });
  it("starts at zero change, then shows the scores", async () => {
    submit(); await flush();
    expect(q(".result").classList.contains("before")).toBe(true); expect(q(".bars .up b").textContent).toBe("0.00");
    await settle();
    expect(q(".result").classList.contains("before")).toBe(false); expect(q(".bars .up b").textContent).toBe("+1.20");
  });
  it("lets the visitor flip between before and after", async () => {
    const onPhase = vi.fn(); setup({}, { onPhase }); await live.enter(); await flush();
    submit(); await flush(); await settle();
    q("[data-phase=before]").click();
    expect(onPhase).toHaveBeenLastCalledWith(false); expect(q("[data-phase=before]").getAttribute("aria-pressed")).toBe("true"); expect(q(".bars .up b").textContent).toBe("0.00");
    q("[data-phase=after]").click();
    expect(onPhase).toHaveBeenLastCalledWith(true); expect(q(".bars .down b").textContent).toBe("−0.90");
  });
  it("a manual choice is not overridden by the automatic move", async () => {
    submit(); await flush();
    q("[data-phase=before]").click(); await settle();
    expect(q(".result").classList.contains("before")).toBe(true);
  });
  it("explains the knob idea in one line", async () => {
    submit(); await flush();
    expect(q("[data-testid=knobline]").textContent).toBe("5 knobs turned up, 1 turned down. The rest barely moved.");
    expect(q(".result .cap").textContent).toMatch(/natural-log scale/);
  });
});

/* ------------------------------------------------------------------ gene card */
describe("gene card", () => {
  const CARD = { symbol: "GENE1", name: "gene one", summary: "Does a thing.", type: "protein-coding", location: "8q24", source: "NCBI Gene, through MyGene.info", source_url: "https://www.ncbi.nlm.nih.gov/gene/1", fetched_at: "2026-12-08T10:00:00Z" };
  beforeEach(async () => { setup({ gene: vi.fn(async () => CARD) }); await live.enter(); await flush(); submit(); await flush(); });
  it("every gene name in the bars is a button", () => {
    expect(side.querySelectorAll(".bars button.g").length).toBe(3);
  });
  it("opens a card with the official description and its source", async () => {
    q(".bars button.g").click(); await flush();
    const c = q("[data-testid=gene-card]");
    expect(c.textContent).toMatch(/gene one/); expect(c.textContent).toMatch(/Does a thing/); expect(c.textContent).toMatch(/8q24/); expect(c.textContent).toMatch(/official scientific description/);
    expect(c.querySelector("a").href).toBe("https://www.ncbi.nlm.nih.gov/gene/1"); expect(c.querySelector("a").title).toMatch(/2026-12-08/);
    expect(api.gene).toHaveBeenCalledWith("GENE1");
  });
  it("names in the caption open it too", async () => {
    q(".bars button.g").click(); await flush();
    expect(q("[data-testid=gene-card]")).toBeTruthy();
  });
  it("shows a looking-up state first", async () => {
    let done; api.gene.mockImplementation(() => new Promise((r) => { done = r; }));
    q(".bars button.g").click();
    expect(q("[data-testid=gene-card]").textContent).toMatch(/Looking up GENE1/); expect(q("[data-testid=gene-card]").getAttribute("aria-busy")).toBe("true"); expect(q("[data-testid=gene-card] .sk")).not.toBeNull();
    done(CARD); await flush();
    expect(q("[data-testid=gene-card]").textContent).toMatch(/gene one/);
  });
  it("says so plainly when the gene is not in the database", async () => {
    api.gene.mockRejectedValue(new ApiError("No gene called X", { kind: "notfound", status: 404 }));
    q(".bars button.g").click(); await flush();
    expect(q("[data-testid=gene-card]").textContent).toMatch(/has no entry called GENE1/);
  });
  it("says so when the source is down", async () => {
    api.gene.mockRejectedValue(new ApiError("The public gene source could not be reached.", { kind: "loading", status: 503 }));
    q(".bars button.g").click(); await flush();
    expect(q("[data-testid=gene-card] [role=alert], [data-testid=gene-card].err").textContent).toMatch(/could not be reached/);
  });
  it("copes with a gene that has no description", async () => {
    api.gene.mockResolvedValue({ ...CARD, summary: "" });
    q(".bars button.g").click(); await flush();
    expect(q("[data-testid=gene-card]").textContent).toMatch(/no description for this gene yet/);
  });
  it("closes", async () => {
    q(".bars button.g").click(); await flush();
    q("[data-card-close]").click();
    expect(q("[data-testid=gene-card]")).toBeNull();
  });
  it("is cleared when a new run starts, and keeps the result visible while open", async () => {
    q(".bars button.g").click(); await flush();
    expect(q(".genelist")).toBeTruthy(); expect(q("[data-testid=gene-card]")).toBeTruthy();
    live.run(); await flush();
    expect(q("[data-testid=gene-card]")).toBeNull();
  });
  it("escapes odd characters in names", async () => {
    api.predict.mockResolvedValue({ ...RESULT, top_changes: { up: [{ gene: "A<b>", lfc: 1 }], down: [] } });
    submit(); await flush();
    expect(q(".bars button.g").textContent).toBe("A<b>"); expect(side.innerHTML).not.toMatch(/<b>A<b>/);
  });
});

/* ---------------------------------------------------------------- connect your own server, and opt-in sharing */

const memStore = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
const OK = { ok: true, code: "ok", title: "Connected.", fix: "", base: "http://gpu:8811", model: "google/cellgemma-e4b", gpu: "NVIDIA L4" };
const down = () => vi.fn(async () => { throw new ApiError("The model server is not reachable.", { kind: "offline" }); });
function setupConn({ test = vi.fn(async () => OK), store = memStore(), health, ...over } = {}) {
  const conn = { base: "/api", key: "" };
  const api = {
    get base() { return conn.base; }, get key() { return conn.key; }, setConnection: vi.fn((c) => { conn.base = c.base; conn.key = c.key || ""; }),
    health: health || down(), datasets: vi.fn(async () => ({ datasets: DATASETS })), sources: vi.fn(async () => SOURCES), predict: vi.fn(async () => RESULT), share: vi.fn(async () => ({ saved: true })), ...over,
  };
  const copy = vi.fn(async () => {});
  side = document.createElement("aside"); document.body.innerHTML = ""; document.body.append(side);
  live = createLive({ api, side, store, test, copy });
  return { api, test, store, copy, conn };
}
const type = (name, value) => { const el = q(`[name=${name}]`); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); };
const submitConn = () => q("#cf").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

describe("the Connect screen", () => {
  it("opens by itself when no server answers, with the reason and a way to retry", async () => {
    setupConn(); await live.enter();
    expect(q("[data-testid=connect]")).toBeTruthy();
    expect(q("[role=alert]").textContent).toMatch(/not reachable/); expect(q("[data-retry]")).toBeTruthy();
    expect(q("#lf")).toBeNull();
  });
  it("tests what was typed, then connects, remembers it and shows the form", async () => {
    const t = setupConn({ health: vi.fn(async () => { throw new ApiError("x", { kind: "offline" }); }) });
    await live.enter();
    t.api.health.mockResolvedValue({ ok: true, share: false });
    type("base", "gpu:8811"); type("key", "secret"); submitConn(); await flush(); await flush(); await flush();
    expect(t.test).toHaveBeenCalledWith({ base: "gpu:8811", key: "secret" });
    expect(t.api.setConnection).toHaveBeenCalledWith({ base: "http://gpu:8811", key: "secret" });
    expect(t.store.m.get("cellgemma.api")).toBe("http://gpu:8811"); expect(t.store.m.get("cellgemma.key")).toBe("secret");
    expect(q("#lf")).toBeTruthy(); expect(q("[data-testid=connect]")).toBeNull();
    expect(q("[data-testid=connbar]").textContent).toMatch(/http:\/\/gpu:8811/);
  });
  it("a failed test explains the problem and saves nothing", async () => {
    const bad = vi.fn(async () => ({ ok: false, code: "cors", title: "The server is there, but it will not talk to this page.", fix: "Set CELLGEMMA_CORS." }));
    const t = setupConn({ test: bad }); await live.enter();
    type("base", "http://gpu:8811"); submitConn(); await flush(); await flush();
    expect(q("[data-testid=conn-result]").dataset.code).toBe("cors");
    expect(q("[data-testid=conn-result]").textContent).toMatch(/CELLGEMMA_CORS/);
    expect(t.api.setConnection).not.toHaveBeenCalled(); expect(t.store.m.size).toBe(0);
    expect(q("input[name=base]").value).toBe("http://gpu:8811");   // what was typed is still there
  });
  it("a server that is still loading is remembered, so the next test is one press", async () => {
    const t = setupConn({ test: vi.fn(async () => ({ ...OK, ok: false, code: "loading", title: "Connected. The model is still loading." })) }); await live.enter();
    type("base", "gpu:8811"); submitConn(); await flush(); await flush();
    expect(t.api.setConnection).toHaveBeenCalled(); expect(t.store.m.get("cellgemma.api")).toBe("http://gpu:8811");
    expect(q("[data-testid=conn-result]").dataset.code).toBe("loading");
  });
  it("'remember' off keeps the address out of storage", async () => {
    const t = setupConn(); await live.enter();
    t.api.health.mockResolvedValue({ ok: true });
    type("base", "gpu:8811"); const cb = q("[name=remember]"); cb.checked = false; cb.dispatchEvent(new Event("change", { bubbles: true }));
    submitConn(); await flush(); await flush(); await flush();
    expect(t.api.setConnection).toHaveBeenCalled(); expect(t.store.m.size).toBe(0);
  });
  it("starts with the address and key saved last time", async () => {
    setupConn({ store: memStore({ "cellgemma.api": "http://saved:8811", "cellgemma.key": "kk" }) }); await live.enter();
    expect(q("input[name=base]").value).toBe("http://saved:8811"); expect(q("input[name=key]").value).toBe("kk");
  });
  it("Make a key puts a new key in the box and into the commands", async () => {
    setupConn(); await live.enter();
    q("[data-path=cloud]").click();
    expect(q("[data-testid=setup]").textContent).toContain("PASTE-A-KEY-HERE");
    q("[data-makekey]").click();
    const k = q("input[name=key]").value;
    expect(k).toMatch(/^[0-9a-f]{32}$/); expect(q("[data-testid=setup]").textContent).toContain(`CELLGEMMA_API_KEY=${k}`);
  });
  it("the three setup paths switch", async () => {
    setupConn(); await live.enter();
    for (const id of ["cloud", "team", "own"]) { q(`[data-path=${id}]`).click(); expect(q("[data-testid=setup]").dataset.shown).toBe(id); }
  });
  it("Copy sends the command to the clipboard", async () => {
    const t = setupConn(); await live.enter();
    q("[data-copy]").click(); await flush();
    expect(t.copy).toHaveBeenCalledWith(expect.stringContaining("start.sh")); expect(q("[data-copy]").textContent).toBe("Copied");
  });
  it("Forget clears the saved address and key", async () => {
    const t = setupConn({ store: memStore({ "cellgemma.api": "http://saved:8811", "cellgemma.key": "kk" }) }); await live.enter();
    q("[data-forget]").click();
    expect(t.store.m.size).toBe(0); expect(q("input[name=base]").value).toBe("");
  });
  it("when connected, Change opens the screen again, and typing there never touches the run form", async () => {
    setupConn({ health: vi.fn(async () => ({ ok: true })) }); await live.enter();
    const before = { ...live.state.form };
    q("[data-change-server]").click();
    expect(q("[data-testid=connect]")).toBeTruthy();
    type("base", "other:1"); type("key", "zzz");
    expect(live.state.form).toEqual(before);
  });
  it("a run refused for a missing key offers to enter it", async () => {
    setupConn({ health: vi.fn(async () => ({ ok: true })), predict: vi.fn(async () => { throw new ApiError("This server needs an access key.", { kind: "auth", status: 401 }); }) });
    await live.enter(); submit(); await flush(); await flush();
    expect(q("[data-testid=error]").textContent).toMatch(/access key/); q("[data-change-server]").click();
    expect(q("[data-testid=connect]")).toBeTruthy();
  });
  it("a busy server says it is not the visitor's fault", async () => {
    setupConn({ health: vi.fn(async () => ({ ok: true })), predict: vi.fn(async () => { throw new ApiError("The model is busy with other runs. Try again in a minute.", { kind: "busy", status: 429 }); }) });
    await live.enter(); submit(); await flush(); await flush();
    expect(q("[data-testid=error]").textContent).toMatch(/busy/); expect(q("[data-testid=error]").textContent).toMatch(/Nothing is wrong with your input/);
  });
  it("a test that throws is reported as nobody answering", async () => {
    setupConn({ test: vi.fn(async () => { throw new Error("boom"); }) }); await live.enter();
    type("base", "x:1"); submitConn(); await flush(); await flush();
    expect(q("[data-testid=conn-result]").dataset.code).toBe("offline");
  });
});

describe("sharing a run (opt-in)", () => {
  const done = async (health) => { const t = setupConn({ health: vi.fn(async () => health) }); await live.enter(); submit(); await flush(); await flush(); await settle(); return t; };
  it("is not offered when the server does not collect runs", async () => {
    await done({ ok: true, share: false });
    expect(q("[data-testid=result]")).toBeTruthy(); expect(q("[data-testid=share]")).toBeNull();
  });
  it("is offered when it does, unticked", async () => {
    await done({ ok: true, share: true });
    expect(q("[data-testid=share]")).toBeTruthy(); expect(q("[name=share-consent]").checked).toBe(false);
    expect(q("[data-testid=share]").textContent).toMatch(/No name or address/);
  });
  it("pressing send without ticking sends nothing", async () => {
    const t = await done({ ok: true, share: true });
    q("[data-share]").click();
    expect(t.api.share).not.toHaveBeenCalled(); expect(q("[data-testid=share] [role=alert]").textContent).toMatch(/Tick the box first/);
  });
  it("sends the treatment, the genes and the note after a clear yes", async () => {
    const t = await done({ ok: true, share: true });
    const cb = q("[name=share-consent]"); cb.checked = true; cb.dispatchEvent(new Event("change", { bubbles: true }));
    type("share-note", "looks odd"); q("[data-share]").click(); await flush(); await flush();
    expect(t.api.share).toHaveBeenCalledTimes(1);
    const [run, note] = t.api.share.mock.calls[0];
    expect(note).toBe("looks odd");
    expect(run).toMatchObject({ dataset: "tahoe", up: RESULT.up, down: RESULT.down, perturbation: { kind: "drug", name: "Panobinostat" } });
    expect(Object.keys(run).sort()).toEqual(["dataset", "down", "model", "perturbation", "text", "up"]);
    expect(q("[data-testid=share]").textContent).toMatch(/Sent/);
  });
  it("says so when sending fails, and keeps the note", async () => {
    const t = await done({ ok: true, share: true });
    t.api.share.mockRejectedValue(new ApiError("The server could not save the run.", { kind: "server" }));
    const cb = q("[name=share-consent]"); cb.checked = true; cb.dispatchEvent(new Event("change", { bubbles: true }));
    type("share-note", "keep me"); q("[data-share]").click(); await flush(); await flush();
    expect(q("[data-testid=share] [role=alert]").textContent).toMatch(/could not save/); expect(q("[name=share-note]").value).toBe("keep me");
  });
  it("a new run starts unticked again", async () => {
    const t = await done({ ok: true, share: true });
    const cb = q("[name=share-consent]"); cb.checked = true; cb.dispatchEvent(new Event("change", { bubbles: true }));
    submit(); await flush(); await flush(); await settle();
    expect(q("[name=share-consent]").checked).toBe(false); expect(t.api.share).not.toHaveBeenCalled();
  });
});

describe("sharing a setup as a link", () => {
  it("a shared link fills the form without running", async () => {
    history.pushState({}, "", "/?dataset=k562&kind=gene&genes=MYC%20TP53&cell=2");
    try {
      await live.enter(); await flush();
      expect(q("select[name=dataset]").value).toBe("k562");
      expect(q("input[name=genes]").value).toBe("MYC TP53");
      expect(q("input[name=cell]").value).toBe("2");
      expect(q(".run").textContent).toMatch(/Run on the model/);
      expect(api.predict).not.toHaveBeenCalled();
    } finally { history.pushState({}, "", "/"); }
  });

  it("a shared link with bad values falls back to the preset", async () => {
    history.pushState({}, "", "/?dataset=zzz&kind=drug&cell=999");
    try {
      await live.enter(); await flush();
      expect(q("select[name=dataset]").value).toBe("tahoe");
      expect(q("input[name=name]").value).toBe("Panobinostat");
      expect(api.predict).not.toHaveBeenCalled();
    } finally { history.pushState({}, "", "/"); }
  });

  it("copy link on the form puts the setup in the URL", async () => {
    const copy = vi.fn(async () => {});
    setup({}, { copy });
    await live.enter(); await flush();
    q("[data-link]").click(); await flush();
    expect(copy).toHaveBeenCalledTimes(1);
    const u = new URL(copy.mock.calls[0][0]);
    expect(u.searchParams.get("dataset")).toBe("tahoe");
    expect(u.searchParams.get("kind")).toBe("drug");
    expect(u.searchParams.get("name")).toBe("Panobinostat");
    expect(u.searchParams.get("concentration")).toBe("0.5 uM");
    expect(u.toString()).not.toMatch(/key|base|api/i);
    expect(q("[data-link]").textContent).toBe("Copied");
  });

  it("copy link appears on the result too", async () => {
    const copy = vi.fn(async () => {});
    setup({}, { copy });
    await live.enter(); await flush();
    submit(); await flush(); await settle();
    const btn = q(".runsum [data-link]");
    expect(btn).toBeTruthy();
    btn.click(); await flush();
    expect(copy).toHaveBeenCalledTimes(1);
    expect(new URL(copy.mock.calls[0][0]).searchParams.get("kind")).toBe("drug");
  });
});
