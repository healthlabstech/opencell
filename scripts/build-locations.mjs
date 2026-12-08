// Builds public/data/locations.json: for each human gene, the part of the cell where its protein works.
//   node scripts/build-locations.mjs
// Sources (public, read-only):
//   Human Protein Atlas, subcellular location from imaging   https://www.proteinatlas.org/   (CC BY 4.0)
//   UniProt, curated subcellular location, for genes HPA lacks https://www.uniprot.org/        (CC BY 4.0)
// The output is committed, so the app and the tests never need the network. Re-run it to refresh, and the version line changes.
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { COMPARTMENTS, CID, mapHpaTerm, mapUniprotTerm, encodeLoc, CHROMS, encodeChrom } from "../src/locations.js";

const UA = { "User-Agent": "opencell-build/0.1 (open source research tool)" };
const get = async (url) => { const r = await fetch(url, { headers: UA }); if (!r.ok) throw new Error(`${r.status} ${url}`); return r; };

console.log("Human Protein Atlas…");
const hpa = await (await get("https://www.proteinatlas.org/api/search_download.php?search=&format=json&columns=g,scml,scal,relce&compress=no")).json();
console.log("UniProt…");
const tsv = await (await get("https://rest.uniprot.org/uniprotkb/stream?query=" + encodeURIComponent("reviewed:true AND organism_id:9606") + "&fields=gene_primary,cc_subcellular_location&format=tsv")).text();

const REL = { Uncertain: 0, Approved: 1, Supported: 2, Enhanced: 3 };
const g = {}, bg = new Array(8).fill(0);
let fromHpa = 0, fromUni = 0;
for (const r of hpa) {
  const main = (r["Subcellular main location"] || []).map(mapHpaTerm).filter((x) => x !== undefined);
  if (!main.length || !r.Gene) continue;
  const add = (r["Subcellular additional location"] || []).map(mapHpaTerm).filter((x) => x !== undefined);
  let mask = 0; for (const x of [...main.slice(1), ...add]) mask |= 1 << x;
  g[r.Gene.toUpperCase()] = encodeLoc(main[0], mask, REL[r["Reliability (IF)"]] ?? 0, 0); bg[main[0]]++; fromHpa++;
}
for (const line of tsv.split("\n").slice(1)) {
  const [gene, loc] = line.split("\t");
  const sym = (gene || "").split(" ")[0].toUpperCase();
  if (!sym || g[sym] != null || !loc) continue;
  // "SUBCELLULAR LOCATION: Nucleus. Cytoplasm, cytosol {ECO:...}. Note=..." : keep the location phrases, drop evidence tags and notes
  const body = loc.replace(/^SUBCELLULAR LOCATION:\s*/, "").replace(/\{[^}]*\}/g, "").split(/Note=/)[0];
  const phrases = body.split(/\.\s+|\.$/).flatMap((p) => p.split(/;\s*/)).map((p) => p.replace(/^\[[^\]]*\]:\s*/, "").trim()).filter(Boolean);
  const parts = phrases.map(mapUniprotTerm).filter((x) => x !== undefined);
  if (!parts.length) continue;
  let mask = 0; for (const x of parts.slice(1)) mask |= 1 << x;
  g[sym] = encodeLoc(parts[0], mask, 1, 1); bg[parts[0]]++; fromUni++;
}
// Where each gene sits on the genome: Ensembl BioMart (GRCh38). Standard chromosomes only; the 13 protein-coding genes on mitochondrial DNA are marked MT.
console.log("Ensembl BioMart…");
const bm = '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE Query><Query virtualSchemaName="default" formatter="TSV" header="1" uniqueRows="1" count="" datasetConfigVersion="0.6"><Dataset name="hsapiens_gene_ensembl" interface="default"><Attribute name="hgnc_symbol"/><Attribute name="chromosome_name"/><Attribute name="start_position"/><Attribute name="gene_biotype"/></Dataset></Query>';
const pos = await (await get("https://www.ensembl.org/biomart/martservice?query=" + encodeURIComponent(bm))).text();
const c = {}; let onGenome = 0;
for (const line of pos.split("\n").slice(1)) {
  const [sym, chr, start, type] = line.split("\t");
  if (!sym || !chr || type !== "protein_coding") continue;
  const code = encodeChrom(chr, Number(start)); if (code == null) continue;
  const key = sym.toUpperCase(); if (c[key] == null) { c[key] = code; onGenome++; }
}
// the background for each dataset is the genes the model can answer about (its own gene list), not the whole genome
const universe = JSON.parse(readFileSync(new URL("./data/gene-universe.json", import.meta.url)));
const bgBy = {};
for (const [name, u] of Object.entries(universe)) {
  const counts = new Array(8).fill(0); let N = 0;
  for (const sym of u.genes) { const n = g[sym.toUpperCase()]; if (n != null) { counts[n & 7]++; N++; } }
  bgBy[name] = { bg: counts, n: N, genes: u.genes.length, cell_line: u.cell_line };
}
const n = bg.reduce((a, b) => a + b, 0);
const out = { v: `Human Protein Atlas (subcellular, ${new Date().toISOString().slice(0, 10)}) plus UniProt reviewed human entries; Ensembl GRCh38 gene positions`, compartments: COMPARTMENTS.map((c) => c.id), n, bg, bgBy, g, c };
mkdirSync(new URL("../public/data/", import.meta.url), { recursive: true });
writeFileSync(new URL("../public/data/locations.json", import.meta.url), JSON.stringify(out));
console.log(`genes ${Object.keys(g).length} (HPA ${fromHpa}, UniProt ${fromUni}); on the genome ${onGenome}; datasets`, Object.fromEntries(Object.entries(bgBy).map(([k, v]) => [k, `${v.n} of ${v.genes} with a location`])), "; background", Object.fromEntries(COMPARTMENTS.map((c, i) => [c.id, `${((100 * bg[i]) / n).toFixed(0)}%`])));
