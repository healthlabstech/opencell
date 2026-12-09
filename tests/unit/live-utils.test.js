import { describe, it, expect } from "vitest";
import {
  PRESETS, KIND_LABEL, DATASET_NOTE, groupDatasets, buildRequest, checkForm, formFromPreset,
  fmtCount, fmtSeconds, fmtLfc, geneNamesForScene, barScale, summarize, statusText, describeTreatment, DATASET_LABEL, datasetText,
  POKES, describeForm, pokeAvailability, formForKind, CELL_TYPE, cellTypeLine, cellLook, knobLine, formToParams, formFromParams,
} from "../../src/live-utils.js";

const DS = [
  { name: "tahoe", kind: "drug", genes: 100, cells: 5 }, { name: "l1000", kind: "drug", genes: 100, cells: 5 },
  { name: "k562", kind: "gene", genes: 100, cells: 5 }, { name: "parse", kind: "cytokine", genes: 100, cells: 5 }, { name: "tisch", kind: "clinical", genes: 100, cells: 5 },
];
const drugForm = () => formFromPreset(PRESETS[0]);

describe("presets", () => {
  it("each preset is complete and points at a dataset of its own kind", () => {
    const kind = { tahoe: "drug", k562: "gene" }; // the only two datasets that ship real control cells
    for (const p of PRESETS) { expect(p.label).toBeTruthy(); expect(p.note).toBeTruthy(); expect(kind[p.dataset]).toBe(p.pert.kind); }
  });
  it("uses the model card's own panobinostat example", () => {
    const p = PRESETS.find((x) => x.id === "panobinostat");
    expect(p.pert.smiles).toBe("Cc1[nH]c2ccccc2c1CCNCc1ccc(/C=C/C(=O)NO)cc1"); expect(p.pert.concentration).toBe("0.5 uM");
  });
  it("has a note for every dataset the server can list", () => {
    for (const k of ["tahoe", "l1000", "emeraldbay", "sciplex", "k562", "hepg2", "jurkat", "rpe1", "vcc", "norman", "parse", "dong", "tisch"]) expect(DATASET_NOTE[k], k).toBeTruthy();
  });
  it("labels every kind", () => expect(Object.keys(KIND_LABEL).sort()).toEqual(["clinical", "cytokine", "drug", "gene"]));
});

describe("groupDatasets", () => {
  it("groups by kind in a fixed order and sorts within a group", () => {
    const g = groupDatasets(DS);
    expect(g.map((x) => x.kind)).toEqual(["drug", "gene", "cytokine", "clinical"]);
    expect(g[0].items.map((d) => d.name)).toEqual(["l1000", "tahoe"]);
  });
  it("leaves out datasets that ship no control cells, since they cannot run", () => {
    const g = groupDatasets([{ name: "tahoe", kind: "drug", cells: 100 }, { name: "l1000", kind: "drug", cells: 0 }, { name: "parse", kind: "cytokine", cells: 0 }]);
    expect(g.map((x) => x.kind)).toEqual(["drug"]); expect(g[0].items.map((d) => d.name)).toEqual(["tahoe"]);
  });
  it("drops empty groups", () => expect(groupDatasets([DS[0]]).map((x) => x.kind)).toEqual(["drug"]));
  it("handles an empty list", () => expect(groupDatasets([])).toEqual([]));
});

describe("buildRequest", () => {
  it("builds a drug request with a zero-based cell index", () => {
    const b = buildRequest({ ...drugForm(), cell: 3 });
    expect(b).toMatchObject({ dataset: "tahoe", cell_idx: 2, top_n: 12, perturbation: { kind: "drug", name: "Panobinostat", concentration: "0.5 uM" } });
  });
  it("trims whitespace", () => expect(buildRequest({ ...drugForm(), name: "  X  " }).perturbation.name).toBe("X"));
  it("single gene goes in `gene`, upper-cased", () => expect(buildRequest({ kind: "gene", dataset: "k562", genes: " myc ", cell: 1 }).perturbation).toEqual({ kind: "gene", gene: "MYC" }));
  it("several genes go in `genes`", () => expect(buildRequest({ kind: "gene", dataset: "norman", genes: "myc, tp53+jun", cell: 1 }).perturbation).toEqual({ kind: "gene", genes: ["MYC", "TP53", "JUN"] }));
  it("cytokine gene is upper-cased", () => expect(buildRequest({ kind: "cytokine", dataset: "parse", gene: "ifng", cell: 1 }).perturbation).toEqual({ kind: "cytokine", gene: "IFNG" }));
  it("clinical uses text", () => expect(buildRequest({ kind: "clinical", dataset: "tisch", text: " anti-PD-1 ", cell: 1 }).perturbation).toEqual({ kind: "clinical", text: "anti-PD-1" }));
  it("never sends a negative cell index", () => { expect(buildRequest({ ...drugForm(), cell: 0 }).cell_idx).toBe(0); expect(buildRequest({ ...drugForm(), cell: -4 }).cell_idx).toBe(0); expect(buildRequest({ ...drugForm(), cell: "abc" }).cell_idx).toBe(0); });
  it("passes a seed only when it is a number", () => {
    expect(buildRequest({ ...drugForm(), seed: 7 }).seed).toBe(7);
    expect("seed" in buildRequest({ ...drugForm(), seed: "" })).toBe(false);
    expect("seed" in buildRequest({ ...drugForm(), seed: "x" })).toBe(false);
  });
  it("asks for up to 1024 new tokens, so the whole answer fits", () => expect(buildRequest(drugForm()).max_new_tokens).toBe(1024));
  it("lets a caller ask for more", () => expect(buildRequest({ ...drugForm(), maxTokens: 2048 }).max_new_tokens).toBe(2048));
});

describe("checkForm", () => {
  it("accepts every preset", () => { for (const p of PRESETS) expect(checkForm(formFromPreset(p), { cells: 5 })).toEqual([]); });
  it("has three presets: two drugs on Tahoe and one K562 knockdown", () => expect(PRESETS.map((p) => p.dataset)).toEqual(["tahoe", "k562", "tahoe"]));
  it("wants a dataset", () => expect(checkForm({ ...drugForm(), dataset: "" })[0]).toMatch(/dataset/i));
  it("wants drug name, SMILES and concentration", () => {
    expect(checkForm({ ...drugForm(), name: "" }).join()).toMatch(/name/);
    expect(checkForm({ ...drugForm(), smiles: " " }).join()).toMatch(/SMILES/);
    expect(checkForm({ ...drugForm(), concentration: "" }).join()).toMatch(/Concentration/);
  });
  it.each(["0.5", "uM", "lots"])("rejects concentration %s", (c) => expect(checkForm({ ...drugForm(), concentration: c }).join()).toMatch(/unit/));
  it.each(["0.5 uM", "10 nM", "1µM"])("accepts concentration %s", (c) => expect(checkForm({ ...drugForm(), concentration: c })).toEqual([]));
  it("wants a gene, and at most four", () => {
    const f = formFromPreset(PRESETS[1]);
    expect(checkForm({ ...f, genes: "" }).join()).toMatch(/gene/);
    expect(checkForm({ ...f, genes: "A B" }).join()).toMatch(/One gene at a time/);
    expect(checkForm({ ...f, dataset: "norman", genes: "A B C D E" }).join()).toMatch(/four/);
    expect(checkForm({ ...f, dataset: "norman", genes: "A B" })).toEqual([]);
  });
  it("wants a cytokine gene", () => expect(checkForm({ kind: "cytokine", dataset: "parse", gene: "", cell: 1 }).join()).toMatch(/cytokine/));
  it("wants a clinical treatment name", () => expect(checkForm({ kind: "clinical", dataset: "tisch", text: "", cell: 1 }).join()).toMatch(/treatment/));
  it("keeps the cell number inside the shipped cells", () => {
    expect(checkForm({ ...drugForm(), cell: 6 }, { cells: 5 }).join()).toMatch(/1 to 5/);
    expect(checkForm({ ...drugForm(), cell: 0 }, { cells: 5 }).join()).toMatch(/1 to 5/);
    expect(checkForm({ ...drugForm(), cell: 1.5 }, { cells: 5 }).join()).toMatch(/1 to 5/);
    expect(checkForm({ ...drugForm(), cell: 5 }, { cells: 5 })).toEqual([]);
  });
  it("reports every problem at once", () => expect(checkForm({ kind: "drug", dataset: "", name: "", smiles: "", concentration: "", cell: 0 }).length).toBeGreaterThanOrEqual(5));
});

describe("formFromPreset", () => {
  it("fills only the fields for its kind", () => {
    const g = formFromPreset(PRESETS[1]);
    expect(g).toMatchObject({ kind: "gene", dataset: "k562", genes: "MYC", name: "", cell: 1 });
  });
});

describe("formatting", () => {
  it.each([[null, "n/a"], ["x", "n/a"], [999, "999"], [12345, "12 thousand"], [95624334, "95.6 million"], [215549150, "215.5 million"], [4286159337, "4.3 billion"]])("fmtCount(%s) = %s", (n, s) => expect(fmtCount(n)).toBe(s));
  it.each([[null, "n/a"], [0.34, "0.3 s"], [9.96, "10.0 s"], [10, "10 s"], [47.6, "48 s"]])("fmtSeconds(%s) = %s", (n, s) => expect(fmtSeconds(n)).toBe(s));
  it.each([[0.456, "+0.46"], [-0.456, "−0.46"], [0, "0.00"], ["x", "n/a"], [null, "0.00"]])("fmtLfc(%s) = %s", (n, s) => expect(fmtLfc(n)).toBe(s));
});

describe("results", () => {
  const resp = { up: ["A", "B", "C", "D", "E"], down: ["Z"], n_up: 5, n_down: 1, genes_in_dataset: 18080 };
  it("geneNamesForScene takes the first four ups", () => expect(geneNamesForScene(resp)).toEqual(["A", "B", "C", "D"]));
  it("geneNamesForScene copes with nothing", () => { expect(geneNamesForScene(null)).toEqual([]); expect(geneNamesForScene({})).toEqual([]); });
  it("summarize", () => { expect(summarize(resp)).toBe("5 genes turned up and 1 turned down, out of 18,080."); expect(summarize(null)).toBe(""); });
  it("barScale scales to the biggest change", () => {
    const r = barScale([{ gene: "A", lfc: -2 }, { gene: "B", lfc: 1 }]);
    expect(r.map((x) => x.pct)).toEqual([100, 50]);
  });
  it("barScale does not divide by zero", () => expect(barScale([{ gene: "A", lfc: 0 }])[0].pct).toBe(0));
  it("barScale of nothing", () => expect(barScale([])).toEqual([]));
});

describe("statusText", () => {
  it("offline", () => expect(statusText(null)).toMatchObject({ tone: "off" }));
  it("online shows the call count and does not name the hardware", () => {
    const s = statusText({ ok: true, gpu: "Example GPU", model: "m", calls: 1 });
    expect(s.tone).toBe("on"); expect(s.text).toBe("Live model"); expect(s.text + s.title).not.toContain("Example GPU"); expect(s.title).toContain("1 prediction served");
  });
  it("pluralises calls", () => expect(statusText({ ok: true, gpu: "g", model: "m", calls: 3 }).title).toContain("3 predictions"));
  it("loading", () => expect(statusText({ ok: false, loading: true }).tone).toBe("wait"));
  it("failed", () => { const s = statusText({ ok: false, loading: false, error: "OSError: x" }); expect(s.tone).toBe("off"); expect(s.title).toContain("OSError"); });
});

describe("describeTreatment", () => {
  it("drug with concentration", () => expect(describeTreatment({ perturbation_text: "Drug name: Panobinostat\nDrug SMILES: C\nConcentration: 0.5 uM" })).toBe("Panobinostat at 0.5 uM"));
  it("drug without concentration", () => expect(describeTreatment({ perturbation_text: "Drug name: X\nDrug SMILES: C" })).toBe("X"));
  it("gene knockdown names only the gene, not the knowledge-graph block", () => expect(describeTreatment({ perturbation_text: "Gene knockdown: MYC\nMYC functional EP300\nEP300 functional MAX" })).toBe("MYC switched off"));
  it("a pair", () => expect(describeTreatment({ perturbation_text: "Gene knockdown: MYC\nMYC functional EP300\nGene knockdown: TP53\nTP53 functional MDM2" })).toBe("MYC and TP53 switched off"));
  it("plain text fallback, trimmed", () => expect(describeTreatment({ perturbation_text: "anti-PD-1" })).toBe("anti-PD-1"));
  it("never leaks the template labels", () => { const t = describeTreatment({ perturbation_text: "Drug name: A\nConcentration: 1 uM" }); expect(t).not.toMatch(/Drug name|Concentration:/); });
  it("copes with nothing", () => { expect(describeTreatment(null)).toBe(""); expect(describeTreatment({})).toBe(""); });
});

describe("datasetText", () => {
  it("plain words first, the public name after", () => { expect(datasetText("tahoe")).toBe("Cancer cell lines · Tahoe-100M"); expect(datasetText("k562")).toBe("K562 cells, knockdown · Nadig & Replogle"); });
  it("falls back to the code for an unknown dataset", () => expect(datasetText("zzz")).toBe("zzz · zzz"));
  it("every option stays short enough for the picker", () => { for (const k of Object.keys(DATASET_LABEL)) expect(datasetText(k).length, k).toBeLessThanOrEqual(46); });
});


describe("pokeAvailability", () => {
  const DS = [{ name: "tahoe", kind: "drug", cells: 5 }, { name: "k562", kind: "gene", cells: 3 }, { name: "norman", kind: "gene", cells: 0 }, { name: "parse", kind: "cytokine", cells: 0 }];
  it("always lists the four kinds in a fixed order", () => expect(pokeAvailability(DS).map((p) => p.kind)).toEqual(["drug", "gene", "cytokine", "clinical"]));
  it("an empty server list still gives four, none available", () => { const a = pokeAvailability([]); expect(a).toHaveLength(4); expect(a.every((p) => !p.available)).toBe(true); });
  it("available when a dataset of that kind has control cells", () => expect(pokeAvailability(DS).filter((p) => p.available).map((p) => p.kind)).toEqual(["drug", "gene"]));
  it("picks the first runnable dataset by name", () => expect(pokeAvailability(DS).find((p) => p.kind === "gene").dataset).toBe("k562"));
  it("explains a kind whose datasets lack control cells", () => expect(pokeAvailability(DS).find((p) => p.kind === "cytokine").reason).toMatch(/control cells/));
  it("explains a kind the server does not know", () => expect(pokeAvailability(DS).find((p) => p.kind === "clinical").reason).toMatch(/Not available/));
  it("every kind has a label and a one-line plain description", () => POKES.forEach((p) => { expect(p.label.length).toBeGreaterThan(2); expect(p.line.endsWith(".")).toBe(true); }));
});

describe("formForKind", () => {
  const DS = [{ name: "tahoe", kind: "drug", cells: 5 }, { name: "k562", kind: "gene", cells: 3 }, { name: "parse", kind: "cytokine", cells: 2 }, { name: "tisch", kind: "clinical", cells: 0 }];
  it("drug starts from the Panobinostat example", () => expect(formForKind("drug", DS)).toMatchObject({ kind: "drug", dataset: "tahoe", name: "Panobinostat", concentration: "0.5 uM" }));
  it("gene starts from MYC on K562", () => expect(formForKind("gene", DS)).toMatchObject({ kind: "gene", dataset: "k562", genes: "MYC" }));
  it("cytokine gets a plain default", () => expect(formForKind("cytokine", DS)).toMatchObject({ kind: "cytokine", dataset: "parse", gene: "IFNG" }));
  it("is null when the kind cannot run", () => expect(formForKind("clinical", DS)).toBeNull());
  it("is null for something that is not a kind", () => expect(formForKind("magic", DS)).toBeNull());
  it("always starts on control cell 1", () => expect(formForKind("gene", DS).cell).toBe(1));
  it("builds a request the server accepts", () => { const b = buildRequest(formForKind("cytokine", DS)); expect(b.perturbation).toEqual({ kind: "cytokine", gene: "IFNG" }); expect(checkForm(formForKind("cytokine", DS), { cells: 2 })).toEqual([]); });
});

describe("cell types", () => {
  it("every dataset the model knows has a plain-words line and a look", () => { for (const k of Object.keys(DATASET_LABEL)) { expect(CELL_TYPE[k], k).toBeTruthy(); expect(cellTypeLine(k).length).toBeGreaterThan(10); } });
  it("looks have colours the 3D cell can use", () => { for (const k of Object.keys(CELL_TYPE)) { const l = cellLook(k); expect(l.tint).toMatch(/^#[0-9A-F]{6}$/i); expect(l.deep).toMatch(/^#[0-9A-F]{6}$/i); expect(l.cyto).toMatch(/^#[0-9A-F]{6}$/i); expect(l.nucleus).toBeGreaterThan(0.3); expect(l.nucleus).toBeLessThan(0.65); expect(l.size).toBeGreaterThan(0.7); expect(l.size).toBeLessThan(1.2); } });
  it("different kinds of cell look different", () => { expect(cellLook("k562").tint).not.toBe(cellLook("hepg2").tint); expect(cellLook("parse").tint).not.toBe(cellLook("tahoe").tint); });
  it("falls back for an unknown dataset", () => { expect(cellTypeLine("zzz")).toBe("Human cells"); expect(cellLook("zzz")).toEqual(cellLook("tahoe")); });
  it("never claims more than the data says", () => { expect(cellTypeLine("k562")).toMatch(/leukaemia/); expect(cellTypeLine("hepg2")).toMatch(/liver/); expect(cellTypeLine("tahoe")).not.toMatch(/patient/i); });
});

describe("knobLine", () => {
  it("says it in knob words", () => expect(knobLine({ n_up: 128, n_down: 127 })).toBe("128 knobs turned up, 127 turned down. The rest barely moved."));
  it("formats big numbers", () => expect(knobLine({ n_up: 1280, n_down: 0 })).toMatch(/1,280 knobs turned up, 0 turned down/));
  it("is empty for nothing", () => expect(knobLine(null)).toBe(""));
});

describe("describeForm", () => {
  it("drug", () => expect(describeForm({ kind: "drug", name: "Panobinostat", concentration: "0.5 uM" })).toBe("Panobinostat at 0.5 uM"));
  it("drug without a strength", () => expect(describeForm({ kind: "drug", name: "X", concentration: "" })).toBe("X"));
  it("gene", () => expect(describeForm({ kind: "gene", genes: "myc" })).toBe("MYC switched off"));
  it("a pair", () => expect(describeForm({ kind: "gene", genes: "myc, tp53" })).toBe("MYC and TP53 switched off"));
  it("cytokine", () => expect(describeForm({ kind: "cytokine", gene: "ifng" })).toBe("IFNG signal"));
  it("clinical", () => expect(describeForm({ kind: "clinical", text: "anti-PD-1 therapy" })).toBe("anti-PD-1 therapy"));
  it("nothing", () => { expect(describeForm(null)).toBe(""); expect(describeForm({ kind: "gene", genes: "" })).toBe(""); });
});

describe("shareable links", () => {
  const params = (f) => formFromParams(formToParams(f), DS);
  it("a drug form survives the round trip", () => {
    const f = { ...drugForm(), cell: 3, name: "Drug X", smiles: "CCO", concentration: "2 uM" };
    expect(params(f)).toEqual({ kind: "drug", dataset: "tahoe", cell: 3, name: "Drug X", smiles: "CCO", concentration: "2 uM", genes: "", gene: "", text: "", seed: "" });
  });
  it("each kind round-trips its own fields", () => {
    expect(params({ kind: "gene", dataset: "k562", cell: 1, genes: "myc tp53" })).toMatchObject({ kind: "gene", dataset: "k562", genes: "myc tp53" });
    expect(params({ kind: "cytokine", dataset: "parse", cell: 1, gene: "ifng" })).toMatchObject({ kind: "cytokine", gene: "ifng" });
    expect(params({ kind: "clinical", dataset: "tisch", cell: 1, text: "anti-PD-1 therapy" })).toMatchObject({ kind: "clinical", text: "anti-PD-1 therapy" });
  });
  it("leaves blank fields out of the URL", () => {
    const q = formToParams({ kind: "drug", dataset: "tahoe", cell: 1, name: "", smiles: "", concentration: "" });
    expect(q.has("name")).toBe(false); expect(q.has("smiles")).toBe(false); expect(q.has("concentration")).toBe(false);
  });
  it("keeps a drug name with special characters readable", () => {
    const q = formToParams({ kind: "drug", dataset: "tahoe", cell: 1, name: "A & B = C", smiles: "", concentration: "" });
    expect(q.get("name")).toBe("A & B = C");
    expect(formFromParams(q, DS).name).toBe("A & B = C");
  });
  it("a link never carries keys, servers or run state", () => {
    const q = formToParams(drugForm());
    expect(q.toString()).not.toMatch(/key|base|api|run/i);
  });
  it("ignores an unknown kind", () => expect(formFromParams(new URLSearchParams("dataset=tahoe&kind=magic"), DS)).toBeNull());
  it("ignores an unknown dataset", () => expect(formFromParams(new URLSearchParams("dataset=zzz&kind=drug"), DS)).toBeNull());
  it("ignores a dataset that does not match the kind", () => expect(formFromParams(new URLSearchParams("dataset=parse&kind=drug"), DS)).toBeNull());
  it("ignores unrelated parameters", () => {
    const f = formFromParams(new URLSearchParams("dataset=tahoe&kind=drug&name=Drug X&smiles=CCO&server=https://evil&key=secret"), DS);
    expect(f.name).toBe("Drug X"); expect(f.smiles).toBe("CCO"); expect(f.dataset).toBe("tahoe");
  });
  it("clamps the control cell to the dataset's real cells", () => {
    expect(formFromParams(new URLSearchParams("dataset=tahoe&kind=drug&cell=99"), DS).cell).toBe(5);
    expect(formFromParams(new URLSearchParams("dataset=tahoe&kind=drug&cell=0"), DS).cell).toBe(1);
    expect(formFromParams(new URLSearchParams("dataset=tahoe&kind=drug&cell=abc"), DS).cell).toBe(1);
  });
});
