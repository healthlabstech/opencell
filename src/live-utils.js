// Pure helpers for the live panel: presets, building and checking a request, formatting results.
// No DOM in here, so every function can be tested on its own.

// Starting points taken from the model card's own examples (https://huggingface.co/google/cellgemma-e4b).
export const PRESETS = [
  {
    id: "panobinostat", label: "Panobinostat", note: "A drug that blocks HDAC enzymes", dataset: "tahoe",
    pert: { kind: "drug", name: "Panobinostat", smiles: "Cc1[nH]c2ccccc2c1CCNCc1ccc(/C=C/C(=O)NO)cc1", concentration: "0.5 uM" },
  },
  { id: "myc", label: "MYC knockdown", note: "Switch off one growth gene in K562 cells", dataset: "k562", pert: { kind: "gene", gene: "MYC" } },
  {
    id: "vorinostat", label: "Vorinostat", note: "A second HDAC blocker, to compare", dataset: "tahoe",
    pert: { kind: "drug", name: "Vorinostat", smiles: "ONC(=O)CCCCCCC(=O)Nc1ccccc1", concentration: "0.5 uM" },
  },
];

export const KIND_LABEL = { drug: "Drug", gene: "Gene knockdown", cytokine: "Cytokine", clinical: "Clinical treatment" };
export const DATASET_NOTE = {
  tahoe: "Cancer cell lines", l1000: "Bulk drug screen", emeraldbay: "Cancer drug screen", sciplex: "Three cancer cell lines",
  k562: "K562 cells, knockdown", hepg2: "HepG2 cells, knockdown", jurkat: "Jurkat T cells, knockdown", rpe1: "RPE1 cells, knockdown",
  vcc: "Stem cells, knockdown", norman: "K562 cells, gene pairs", parse: "Immune cells, cytokines", dong: "Immune cells, cytokines", tisch: "Tumour cells, clinical therapy",
};

export const DATASET_LABEL = {
  tahoe: "Tahoe-100M", l1000: "LINCS L1000", emeraldbay: "EmeraldBay", sciplex: "sci-Plex 3", k562: "Nadig & Replogle", hepg2: "Nadig & Replogle", jurkat: "Nadig & Replogle",
  rpe1: "Nadig & Replogle", vcc: "Virtual Cell Challenge", norman: "Norman", parse: "Parse 10M PBMC", dong: "Dong PBMC", tisch: "TISCH2",
};
/** What the dataset picker shows: plain words first, the public benchmark's name after. */
export function datasetText(name) { return `${DATASET_NOTE[name] || name} · ${DATASET_LABEL[name] || name}`; }

/** Group the datasets that can really run (they have control cells) by perturbation kind, in a stable order. */
export function groupDatasets(list) {
  const order = ["drug", "gene", "cytokine", "clinical"];
  return order
    .map((kind) => ({ kind, label: KIND_LABEL[kind], items: list.filter((d) => d.kind === kind && d.cells > 0).sort((a, b) => a.name.localeCompare(b.name)) }))
    .filter((g) => g.items.length);
}

/** The form -> request body the API expects. Throws nothing: use `checkForm` first. */
/** How many tokens the model may write. The hosted site keeps the default so a run ends in about a minute and a half. */
export const ANSWER_LENGTHS = [
  { tokens: 1024, label: "Short (1,024 tokens)", note: "The top of the model's list. About a minute and a half on a fast GPU." },
  { tokens: 4096, label: "Longer (4,096 tokens)", note: "Four times as many genes. Several minutes." },
  { tokens: 8192, label: "As the model card (8,192 tokens)", note: "The most the server allows. Can take 15 minutes or more." },
];
export function answerTokens(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 16 ? Math.min(n, 8192) : 1024;
}

export function buildRequest(form) {
  const kind = form.kind;
  const pert = { kind };
  if (kind === "drug") {
    pert.name = (form.name || "").trim();
    pert.smiles = (form.smiles || "").trim();
    pert.concentration = (form.concentration || "").trim();
  } else if (kind === "gene") {
    const genes = (form.genes || "").split(/[\s,+]+/).map((g) => g.trim().toUpperCase()).filter(Boolean);
    if (genes.length > 1) pert.genes = genes; else pert.gene = genes[0] || "";
  } else if (kind === "cytokine") {
    pert.gene = (form.gene || "").trim().toUpperCase();
  } else {
    pert.text = (form.text || "").trim();
  }
  const body = { dataset: form.dataset, perturbation: pert, cell_idx: Math.max(0, (Number(form.cell) || 1) - 1), top_n: 12, max_new_tokens: answerTokens(form.maxTokens) };
  if (form.seed !== "" && form.seed != null && Number.isFinite(Number(form.seed))) body.seed = Number(form.seed);
  return body;
}

/** Plain-words problems with the form, or an empty list. Mirrors what the server checks. */
export function checkForm(form, { cells = 1 } = {}) {
  const errs = [];
  if (!form.dataset) errs.push("Pick a dataset.");
  if (form.kind === "drug") {
    if (!(form.name || "").trim()) errs.push("Give the drug a name.");
    if (!(form.smiles || "").trim()) errs.push("Paste the drug's SMILES string.");
    const c = (form.concentration || "").trim();
    if (!/\d/.test(c) || !/[a-zA-Zµ]/.test(c)) errs.push("Concentration needs a number and a unit, like 0.5 uM.");
  } else if (form.kind === "gene") {
    const genes = (form.genes || "").split(/[\s,+]+/).filter(Boolean);
    if (!genes.length) errs.push("Name a gene to switch off.");
    if (genes.length > 1 && form.dataset !== "norman") errs.push("One gene at a time here. Pairs only make sense on the Norman screen.");
    if (genes.length > 4) errs.push("Use up to four genes.");
  } else if (form.kind === "cytokine") {
    if (!(form.gene || "").trim()) errs.push("Name the cytokine's gene, like IFNG.");
  } else if (form.kind === "clinical") {
    if (!(form.text || "").trim()) errs.push("Name the treatment.");
  }
  const cell = Number(form.cell);
  if (!Number.isInteger(cell) || cell < 1 || cell > cells) errs.push(`Pick a control cell from 1 to ${cells}.`);
  return errs;
}

export function formFromPreset(p) {
  const f = { kind: p.pert.kind, dataset: p.dataset, cell: 1, name: "", smiles: "", concentration: "", genes: "", gene: "", text: "", seed: "" };
  if (p.pert.kind === "drug") Object.assign(f, { name: p.pert.name, smiles: p.pert.smiles, concentration: p.pert.concentration });
  if (p.pert.kind === "gene") f.genes = p.pert.gene || (p.pert.genes || []).join(" ");
  if (p.pert.kind === "cytokine") f.gene = p.pert.gene;
  if (p.pert.kind === "clinical") f.text = p.pert.text;
  return f;
}

/** 318627124 -> "318.6 million". Under a thousand stays whole. */
export function fmtCount(n) {
  if (n == null || !Number.isFinite(Number(n))) return "n/a";
  n = Number(n);
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} billion`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} million`;
  if (n >= 1e4) return `${Math.round(n / 1e3)} thousand`;
  return n.toLocaleString("en-US");
}

export function fmtSeconds(s) {
  if (s == null || !Number.isFinite(Number(s))) return "n/a";
  return s < 10 ? `${Number(s).toFixed(1)} s` : `${Math.round(s)} s`;
}

export function fmtLfc(x) {
  const v = Number(x);
  if (!Number.isFinite(v)) return "n/a";
  return (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(2);
}

/** Names to light up in the 3D cell: the first few genes the model ranked as turning up. */
export function geneNamesForScene(resp, n = 4) {
  const up = (resp && resp.up) || [];
  return up.slice(0, n);
}

/** Bar widths (0..100) for the largest changes, scaled to the biggest one shown. */
export function barScale(rows, floor = 0) {
  const m = Math.max(0.0001, floor, ...rows.map((r) => Math.abs(r.lfc)));
  return rows.map((r) => ({ ...r, pct: Math.round((Math.abs(r.lfc) / m) * 100) }));
}

/** One-line summary used under the result heading and for the status text. */
export function summarize(resp) {
  if (!resp) return "";
  return `${resp.n_up} genes turned up and ${resp.n_down} turned down, out of ${resp.genes_in_dataset.toLocaleString("en-US")}.`;
}

export function statusText(health) {
  if (!health) return { tone: "off", text: "Model offline · published results only", title: "The model server is not reachable. The three examples still work." };
  if (health.ok) return { tone: "on", text: "Live model", title: `${health.model} is running. ${health.calls} prediction${health.calls === 1 ? "" : "s"} served.` };
  if (health.loading) return { tone: "wait", text: "Model loading…", title: "The server is up and the model is loading." };
  return { tone: "off", text: "Model unavailable", title: health.error || "The server is up but the model is not loaded." };
}

/** "Panobinostat at 0.5 uM", "MYC switched off": the treatment in words, taken from what the server echoes back. */
export function describeTreatment(resp) {
  const lines = ((resp && resp.perturbation_text) || "").split("\n");
  const val = (label) => (lines.find((l) => l.startsWith(label)) || "").slice(label.length).trim();
  const name = val("Drug name:");
  if (name) { const c = val("Concentration:"); return c ? `${name} at ${c}` : name; }
  const genes = lines.filter((l) => l.startsWith("Gene knockdown:")).map((l) => l.slice("Gene knockdown:".length).trim().split(/\s+/)[0]);
  if (genes.length) return `${genes.join(" and ")} switched off`;
  return (lines[0] || "").slice(0, 60);
}

/* ------------------------------------------------------------------ the four kinds of poke */
export const POKES = [
  { kind: "drug", label: "Drug", line: "A chemical added to the cell, at a set strength." },
  { kind: "gene", label: "Gene knockdown", line: "One recipe's knob turned almost to zero." },
  { kind: "cytokine", label: "Cytokine", line: "A signal molecule that immune cells send each other." },
  { kind: "clinical", label: "Clinical treatment", line: "A treatment given to real patients." },
];
// Plain starting values for each kind, used when the picker is clicked. Gene and drug reuse the model card's own examples.
const KIND_DEFAULT = {
  drug: { name: "Panobinostat", smiles: PRESETS[0].pert.smiles, concentration: "0.5 uM" },
  gene: { genes: "MYC" },
  cytokine: { gene: "IFNG" },
  clinical: { text: "anti-PD-1 therapy" },
};

/** Each of the four kinds, with whether it can run now (a dataset of that kind has real control cells) and, if not, why. */
export function pokeAvailability(datasets = []) {
  return POKES.map((p) => {
    const items = datasets.filter((d) => d.kind === p.kind && d.cells > 0).sort((a, b) => a.name.localeCompare(b.name));
    const known = datasets.some((d) => d.kind === p.kind);
    return { ...p, available: items.length > 0, dataset: items[0]?.name || null, reason: items.length ? "" : known ? "Needs control cells that are not shipped yet" : "Not available on this server" };
  });
}

/** The control cells the model card ships are real cells of one line each (controls_sample.json: cell_line). */
export const CONTROL_LINE = { tahoe: "A549", k562: "K562" };
export const CONTROL_NOTE = { tahoe: "Control cells here are A549 lung cancer cells.", k562: "Control cells here are K562 leukaemia cells." };
/** "A549 control cell 1": the chip above the 3D cell. */
export function controlCellLabel(dataset, n) { return `${CONTROL_LINE[dataset] || "Control"} control cell${n ? ` ${n}` : ""}`; }

/** A fresh form for the chosen kind, on the first dataset that can run it. Null when none can. */
export function formForKind(kind, datasets = []) {
  const p = pokeAvailability(datasets).find((x) => x.kind === kind);
  if (!p || !p.available) return null;
  const preset = PRESETS.find((x) => x.pert.kind === kind && x.dataset === p.dataset);
  if (preset) return formFromPreset(preset);
  return { kind, dataset: p.dataset, cell: 1, name: "", smiles: "", concentration: "", genes: "", gene: "", text: "", seed: "", ...KIND_DEFAULT[kind] };
}

/* ------------------------------------------------------------------ which cell is this */
// Plain words for what the cells in each dataset are, and the look the 3D cell takes on. Looks are tints, size and nucleus share only.
export const CELL_TYPE = {
  tahoe: { line: "Human cancer cell lines grown in dishes", look: { tint: "#9DD2C5", deep: "#4A9A89", cyto: "#E3E0F6", nucleus: 0.46, size: 1 } },
  l1000: { line: "Human cancer cell lines, measured in bulk", look: { tint: "#A7CFE3", deep: "#4C8BAA", cyto: "#E3EEF6", nucleus: 0.44, size: 1 } },
  emeraldbay: { line: "Human cancer cells from a drug screen", look: { tint: "#A7CFE3", deep: "#4C8BAA", cyto: "#E3EEF6", nucleus: 0.44, size: 1 } },
  sciplex: { line: "Three human cancer cell lines", look: { tint: "#9DD2C5", deep: "#4A9A89", cyto: "#E3E0F6", nucleus: 0.44, size: 1 } },
  k562: { line: "K562: a human blood-cancer (leukaemia) cell line", look: { tint: "#A9C3EA", deep: "#5C84C6", cyto: "#E4EAF8", nucleus: 0.5, size: 0.92 } },
  hepg2: { line: "HepG2: a human liver-cancer cell line", look: { tint: "#E3C79A", deep: "#B98A4A", cyto: "#F6EBD8", nucleus: 0.4, size: 1.05 } },
  jurkat: { line: "Jurkat: a human T-cell (immune) leukaemia line", look: { tint: "#C3B6EA", deep: "#7B64C4", cyto: "#ECE6FA", nucleus: 0.56, size: 0.88 } },
  rpe1: { line: "RPE1: a human retina-lining cell line", look: { tint: "#B5D9A8", deep: "#6AA05A", cyto: "#E8F3E2", nucleus: 0.4, size: 1.04 } },
  vcc: { line: "H1: human stem cells", look: { tint: "#F0B7C8", deep: "#CC6F8D", cyto: "#F9E3EA", nucleus: 0.5, size: 0.95 } },
  norman: { line: "K562 leukaemia cells with two genes switched off", look: { tint: "#A9C3EA", deep: "#5C84C6", cyto: "#E4EAF8", nucleus: 0.5, size: 0.92 } },
  parse: { line: "Immune cells from human blood", look: { tint: "#F2D88F", deep: "#C9A13A", cyto: "#FAF0CF", nucleus: 0.56, size: 0.86 } },
  dong: { line: "Immune cells from human blood", look: { tint: "#F2D88F", deep: "#C9A13A", cyto: "#FAF0CF", nucleus: 0.56, size: 0.86 } },
  tisch: { line: "Tumour-area cells from patients on therapy", look: { tint: "#F0B7A8", deep: "#C9705A", cyto: "#FAE4DD", nucleus: 0.5, size: 1 } },
};
export const cellTypeLine = (name) => CELL_TYPE[name]?.line || "Human cells";
export const cellLook = (name) => CELL_TYPE[name]?.look || CELL_TYPE.tahoe.look;

/** How a result reads in words: what moved, in knob language. */
export function knobLine(resp) {
  if (!resp) return "";
  return `${resp.n_up.toLocaleString("en-US")} knobs turned up, ${resp.n_down.toLocaleString("en-US")} turned down. The rest barely moved.`;
}

/** The treatment on the form, in words, for the title while the model works: "Panobinostat at 0.5 uM", "MYC switched off". */
export function describeForm(f) {
  if (!f) return "";
  if (f.kind === "drug") return [f.name, f.concentration && `at ${f.concentration}`].filter(Boolean).join(" ");
  if (f.kind === "gene") { const g = (f.genes || "").split(/[\s,+]+/).filter(Boolean).map((x) => x.toUpperCase()); return g.length ? `${g.join(" and ")} switched off` : ""; }
  if (f.kind === "cytokine") return f.gene ? `${f.gene.toUpperCase()} signal` : "";
  return f.text || "";
}

/* ------------------------------------------------------------------ share a setup as a link */

/** URL params describing a form. Only the treatment travels in the link — never a key or a server address. */
export function formToParams(f) {
  const p = new URLSearchParams();
  if (!f) return p;
  if (f.dataset) p.set("dataset", f.dataset);
  if (f.kind) p.set("kind", f.kind);
  const cell = Number(f.cell);
  if (Number.isInteger(cell) && cell > 1) p.set("cell", String(cell));
  if (f.kind === "drug") {
    if ((f.name || "").trim()) p.set("name", f.name.trim());
    if ((f.smiles || "").trim()) p.set("smiles", f.smiles.trim());
    if ((f.concentration || "").trim()) p.set("concentration", f.concentration.trim());
  } else if (f.kind === "gene") {
    if ((f.genes || "").trim()) p.set("genes", f.genes.trim());
  } else if (f.kind === "cytokine") {
    if ((f.gene || "").trim()) p.set("gene", f.gene.trim());
  } else if (f.kind === "clinical") {
    if ((f.text || "").trim()) p.set("text", f.text.trim());
  }
  return p;
}

/**
 * A form from shared-link params, or null when they do not describe a runnable setup.
 * Unknown parameters and invalid values are ignored: the kind must be one of the four,
 * the dataset must exist and match the kind, and the control cell is clamped to the
 * dataset's real cells.
 */
export function formFromParams(params, datasets = []) {
  const kind = params.get("kind");
  if (!POKES.some((x) => x.kind === kind)) return null;
  const dataset = datasets.find((d) => d.name === params.get("dataset") && d.kind === kind);
  if (!dataset) return null;
  const f = { kind, dataset: dataset.name, cell: 1, name: "", smiles: "", concentration: "", genes: "", gene: "", text: "", seed: "" };
  const cell = Number(params.get("cell"));
  f.cell = Math.min(Math.max(1, Number.isInteger(cell) ? cell : 1), dataset.cells || 1);
  if (kind === "drug") { f.name = params.get("name") || ""; f.smiles = params.get("smiles") || ""; f.concentration = params.get("concentration") || ""; }
  if (kind === "gene") f.genes = params.get("genes") || "";
  if (kind === "cytokine") f.gene = params.get("gene") || "";
  if (kind === "clinical") f.text = params.get("text") || "";
  return f;
}

/* ---------------------------------------------------------------- what a result means, and taking it away */

const list = (names) => names.length <= 1 ? names.join("") : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** Plain words for what the result is, and what people usually do next. Grounded in the model card's intended uses. */
export function explainResult(r) {
  const up = (r.top_changes?.up || []).slice(0, 3).map((x) => x.gene), down = (r.top_changes?.down || []).slice(0, 3).map((x) => x.gene);
  const what = [];
  what.push(r.n_up ? `${r.n_up} genes are predicted to become more active${up.length ? `, led by ${list(up)}` : ""}.` : "No genes are predicted to become more active.");
  what.push(r.n_down ? `${r.n_down} genes are predicted to become less active${down.length ? `, led by ${list(down)}` : ""}.` : "No genes are predicted to become less active.");
  what.push("Each bar is how far the model predicts a gene's RNA level moves compared with the same cell untreated, on a natural-log scale (a change of 0.33 is about 1.4 times). A longer bar is a bigger predicted change. It is a prediction, not a measurement.");
  what.push("The model lists the genes whose response is specific to this treatment, beyond the average response across the screen. Genes are DNA in the nucleus; what the model predicts is how much of each is copied into RNA.");
  if (r.truncated) what.push("The model keeps listing genes for a very long time, so it was stopped early to keep this quick. What you see is the top of its ranked list, not the whole list.");
  const next = [];
  if (r.kind === "gene") next.push("Rank targets: genes whose switch-off moves the most are candidates to follow up. Run a few knockdowns and compare.");
  else next.push("Compare treatments: run a second drug or dose and see whether the same genes move. Overlap points to a shared effect.");
  next.push("Read the genes: tap a name to see what it does, then ask whether that fits the effect you expect.");
  next.push("Take it to the lab: this is a hypothesis. Test the genes that matter to you before relying on them.");
  return { what, next };
}

const CSV_BAD = /^[=+\-@\t\r]/;
const csvCell = (v, text = true) => {
  let s = String(v ?? "");
  if (text && CSV_BAD.test(s)) s = "'" + s;       // a spreadsheet must never run a typed treatment name as a formula
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Long format, one row per gene, so it opens cleanly in a spreadsheet or pandas. */
export function resultCsv(r, now = new Date()) {
  const meta = [describeTreatment(r), r.control?.cell_id || "", r.model || "google/cellgemma-e4b", now.toISOString().slice(0, 10)];
  const head = "gene,direction,rank,predicted_change,dataset,treatment,control_cell,model,date";
  const rows = [];
  for (const [dir, items] of [["up", r.top_changes?.up || []], ["down", r.top_changes?.down || []]]) {
    items.forEach((x, i) => rows.push([csvCell(x.gene), dir, i + 1, Number(x.lfc).toFixed(4), csvCell(r.dataset), ...meta.map((m) => csvCell(m))].join(",")));
  }
  return [head, ...rows].join("\r\n") + "\r\n";
}

export function resultJson(r, form, now = new Date()) {
  return JSON.stringify({
    tool: "OpenCell", model: r.model || "google/cellgemma-e4b", date: now.toISOString(),
    dataset: r.dataset, treatment: describeTreatment(r), request: form || null, control_cell: r.control?.cell_id || null,
    up: r.up, down: r.down, top_changes: r.top_changes, model_text: r.text, truncated: !!r.truncated,
    note: "Research use only. A prediction, not a measurement. Test in the lab before relying on it.",
  }, null, 2);
}

export function downloadName(r, ext, now = new Date()) {
  const slug = String(describeTreatment(r) || r.dataset || "run").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "run";
  return `cellgemma-${slug}-${now.toISOString().slice(0, 10)}.${ext}`;
}

export function summaryText(r) {
  const { what } = explainResult(r);
  return `CellGemma prediction: ${describeTreatment(r)} (${cellTypeLine(r.dataset)})\n${what.slice(0, 2).join("\n")}\nResearch use only. Test in the lab before relying on it.`;
}

/** "You are 3rd in line" and a rough wait, from the gateway's answer. */
export function queueText(p) {
  if (!p) return "Sending to the model…";
  if (p.status === "running") return "The model is working on your run now.";
  if (p.status !== "queued") return "Sending to the model…";
  const ord = (n) => n === 1 ? "next" : `number ${n}`;
  const w = p.wait_seconds || 0, wait = w >= 90 ? `about ${Math.round(w / 60)} minutes` : w >= 20 ? "about a minute" : "under a minute";
  return `You are ${ord(p.position)} in line. Estimated wait: ${wait}.`;
}
