// Where in the cell each gene's protein works, and what that says about a model run.
// Pure functions only (no DOM, no three.js), so the build script, the app and the tests all share them.
//
// Data: Human Protein Atlas (imaging; CC BY 4.0) first, UniProt subcellular locations for the genes it lacks.
// A run is summarised against ALL genes, not as raw counts: the nucleus holds about 46 percent of genes, so raw counts would
// make every treatment look the same. A part of the cell is called "affected" only when it holds clearly more of the changed
// genes than chance, by a hypergeometric test with Benjamini-Hochberg correction.

export const COMPARTMENTS = [
  { id: "nucleus", name: "Nucleus", short: "nucleus" },
  { id: "mito", name: "Mitochondria", short: "mitochondria" },
  { id: "er", name: "Endoplasmic reticulum", short: "endoplasmic reticulum" },
  { id: "golgi", name: "Golgi apparatus", short: "Golgi apparatus" },
  { id: "vesicles", name: "Vesicles", short: "vesicles" },
  { id: "surface", name: "Cell surface", short: "cell surface" },
  { id: "cytoskeleton", name: "Cytoskeleton", short: "cytoskeleton" },
  { id: "cytosol", name: "Cytosol", short: "cytosol" },
];
export const CID = Object.fromEntries(COMPARTMENTS.map((c, i) => [c.id, i]));

// Human Protein Atlas location terms, grouped into our eight parts
const HPA = {
  nucleus: ["Nucleoplasm", "Nuclear speckles", "Nuclear bodies", "Nucleoli", "Nucleoli fibrillar center", "Nucleoli rim", "Nuclear membrane", "Kinetochore", "Mitotic chromosome", "Chromatin"],
  mito: ["Mitochondria"],
  er: ["Endoplasmic reticulum"],
  golgi: ["Golgi apparatus"],
  vesicles: ["Vesicles", "Lysosomes", "Endosomes", "Peroxisomes", "Lipid droplets"],
  surface: ["Plasma membrane", "Cell Junctions", "Focal adhesion sites"],
  cytoskeleton: ["Actin filaments", "Intermediate filaments", "Microtubules", "Centrosome", "Centriolar satellite", "Cytokinetic bridge", "Midbody", "Microtubule ends", "Cleavage furrow", "Mitotic spindle", "Rods & Rings", "Aggresome", "Cytoplasmic bodies"],
  cytosol: ["Cytosol"],
};
const HPA_TO = new Map(Object.entries(HPA).flatMap(([id, terms]) => terms.map((t) => [t, CID[id]])));
export const mapHpaTerm = (t) => HPA_TO.get(t);

// UniProt location text ("Endoplasmic reticulum membrane", "Cytoplasm, cytoskeleton") into our eight parts
export function mapUniprotTerm(text) {
  const l = String(text || "").toLowerCase();
  if (/mitochond/.test(l)) return CID.mito;
  if (/endoplasmic|sarcoplasmic reticulum/.test(l)) return CID.er;
  if (/golgi/.test(l)) return CID.golgi;
  if (/nucle|chromosom|chromatin/.test(l)) return CID.nucleus;
  if (/lysosom|endosom|vesicle|peroxisom|granule|lipid droplet|vacuole/.test(l)) return CID.vesicles;
  if (/cytoskeleton|microtubule|centrosome|actin|filament/.test(l)) return CID.cytoskeleton;
  if (/cell membrane|cell junction|cell surface|secreted|extracellular|focal adhesion|plasma membrane/.test(l)) return CID.surface; // a bare "Membrane" is too vague to place
  if (/cytoplasm|cytosol/.test(l)) return CID.cytosol;
  return undefined;
}

// One whole number per gene: main part (3 bits), other parts (8 bits), reliability (2 bits), source (1 bit)
export const RELIABILITY = ["Uncertain", "Approved", "Supported", "Enhanced"];
export const encodeLoc = (main, others, rel, src) => main | (others << 3) | (rel << 11) | (src << 13);
export function decodeLoc(n) {
  const main = n & 7, mask = (n >> 3) & 255, rel = (n >> 11) & 3, src = (n >> 13) & 1;
  const others = []; for (let i = 0; i < 8; i++) if (mask & (1 << i) && i !== main) others.push(i);
  return { main, others, reliability: RELIABILITY[rel], source: src ? "UniProt" : "Human Protein Atlas" };
}

/** table: { v, bg: [8 counts], n, g: { GENE: number } } as written by scripts/build-locations.mjs */
export function locate(table, gene) {
  const n = table?.g?.[String(gene).toUpperCase()] ?? table?.g?.[gene];
  return n == null ? null : decodeLoc(n);
}

// ---- the genome: where each gene itself sits (it is DNA, so it is in the nucleus; 13 protein-coding genes are on mitochondrial DNA) ----
// GRCh38 chromosome lengths in base pairs: chromosomes 1 to 22, X, Y
export const CHROMS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "X", "Y"];
export const CHROM_LEN = [248956422, 242193529, 198295559, 190214555, 181538259, 170805979, 159345973, 145138636, 138394717, 133797422, 135086622, 133275309, 114364328, 107043718, 101991189, 90338345, 83257441, 80373285, 58617616, 64444167, 46709983, 50818468, 156040895, 57227415];
export const MT = 24;
/** One whole number per gene: chromosome index (0 to 23, or 24 for mitochondrial DNA) times 1024, plus its place along it in 1024 steps. */
export function encodeChrom(name, start) {
  if (name === "MT") return MT * 1024;
  const i = CHROMS.indexOf(name); if (i < 0) return null;
  return i * 1024 + Math.min(1023, Math.round((start / CHROM_LEN[i]) * 1023));
}
/** { chrom: "14", index, t, mt } or null when the gene has no position. t is 0 to 1 along the chromosome. */
export function genomePos(table, gene) {
  const n = table?.c?.[String(gene).toUpperCase()]; if (n == null) return null;
  const index = n >> 10; if (index === MT) return { chrom: "MT", index, t: 0.5, mt: true };
  return { chrom: CHROMS[index], index, t: (n & 1023) / 1023, mt: false };
}
/** Count a run's genes by where they sit on the genome. */
export function genomeSummary(table, up, down) {
  const out = { nuclear: 0, mt: 0, none: 0, mtGenes: [], noneGenes: [], byChrom: new Array(24).fill(0) };
  for (const g of [...(up || []), ...(down || [])]) {
    const p = genomePos(table, g);
    if (!p) { out.none++; out.noneGenes.push(g); } else if (p.mt) { out.mt++; out.mtGenes.push(g); } else { out.nuclear++; out.byChrom[p.index]++; }
  }
  return out;
}

// ---- statistics ----
let LF = null;
const logFact = (n) => { if (!LF) { LF = new Float64Array(30001); for (let i = 1; i <= 30000; i++) LF[i] = LF[i - 1] + Math.log(i); } return LF[n]; };
const logChoose = (n, k) => (k < 0 || k > n ? -Infinity : logFact(n) - logFact(k) - logFact(n - k));
const lse = (xs) => { const m = Math.max(...xs); return m + Math.log(xs.reduce((s, x) => s + Math.exp(x - m), 0)); };
/** P(X >= k) when drawing n genes from N, of which K sit in this part. */
export function hyperUpper(k, n, K, N) {
  if (k <= 0) return 1;
  const lo = Math.max(k, n - (N - K)), hi = Math.min(n, K), t = [];
  for (let x = lo; x <= hi; x++) t.push(logChoose(K, x) + logChoose(N - K, n - x) - logChoose(N, n));
  return t.length ? Math.min(1, Math.exp(lse(t))) : 0;
}
/** Benjamini-Hochberg adjusted p-values. */
export function bh(ps) {
  const idx = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]), q = new Array(ps.length); let prev = 1;
  for (let r = idx.length - 1; r >= 0; r--) { prev = Math.min(prev, (idx[r][0] * idx.length) / (r + 1)); q[idx[r][1]] = prev; }
  return q;
}

/**
 * Summarise one run. up and down are gene names in the model's ranked order (most changed first).
 * Returns, per direction, how many genes sit in each part, the share expected by chance, and whether the part stands out.
 * A part "stands out" only when it holds MORE than expected, with q < 0.05 and at least 2.5 genes more than chance and at least 5 genes.
 */
export function analyzeRun(table, up, down, dataset) {
  // the background is the genes the model can answer about for this dataset (its own gene list), when we have it; the whole table otherwise
  const ds = table.bgBy?.[dataset], BG = ds ? ds.bg : table.bg, NN = ds ? ds.n : table.n;
  const out = { up: null, down: null, placed: 0, total: 0, unplaced: [], background: ds ? `the ${ds.genes.toLocaleString("en-US")} genes the model can predict for ${ds.cell_line}` : "all human genes with a known location" };
  for (const [dir, genes] of [["up", up || []], ["down", down || []]]) {
    const counts = new Array(8).fill(0), placed = [], unplaced = [];
    genes.forEach((g, rank) => { const l = locate(table, g); if (l) { counts[l.main]++; placed.push({ gene: g, rank, loc: l }); } else unplaced.push(g); });
    const n = placed.length, N = NN, rows = COMPARTMENTS.map((c, i) => {
      const K = BG[i], expected = n ? (n * K) / N : 0, p = n ? hyperUpper(counts[i], n, K, N) : 1;
      return { id: c.id, i, count: counts[i], expected, fold: expected ? counts[i] / expected : 0, p };
    });
    const q = bh(rows.map((r) => r.p));
    rows.forEach((r, k) => { r.q = q[k]; r.stands = r.q < 0.05 && r.count >= 5 && r.count - r.expected >= 2.5; });
    out[dir] = { n, rows, placed, unplaced };
    out.placed += n; out.total += genes.length; out.unplaced.push(...unplaced);
  }
  return out;
}

/** The parts to call out, strongest first: [{ id, dir, count, fold }]. A part that stands out in both directions keeps the stronger. */
export function standouts(a) {
  const best = new Map();
  for (const dir of ["up", "down"]) for (const r of a[dir].rows) if (r.stands) {
    const cur = best.get(r.id);
    if (!cur || r.fold > cur.fold) best.set(r.id, { id: r.id, dir, count: r.count, fold: r.fold, q: r.q });
  }
  return [...best.values()].sort((x, y) => y.fold - x.fold);
}

export const compName = (i) => COMPARTMENTS[i]?.name || "";
export const compShort = (i) => COMPARTMENTS[i]?.short || "";
