// The line under the cell that says what the dots are, what stands out, and what could not be placed.
import { COMPARTMENTS, standouts, compName } from "./locations.js";

let table = null, pending = null;
/** Loads the location table once (about 85 kB gzipped), after the first result, not with the page. */
export function loadLocations() {
  if (table) return Promise.resolve(table);
  pending ||= fetch(`${import.meta.env?.BASE_URL || "/"}data/locations.json`).then((r) => { if (!r.ok) throw new Error(`locations ${r.status}`); return r.json(); }).then((t) => (table = t)).finally(() => { pending = null; });
  return pending;
}
export const locationsNow = () => table;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function noteHtml(state) {
  if (state.loading) return `<div class="ln-chips delayed" role="status"><span class="spinner" aria-hidden="true"></span><span>Placing the genes on the cell…</span></div>`;
  if (state.error) return `<div class="ln-chips" role="status"><span class="ln-un">The gene position data could not be loaded, so the genes are not placed on the cell. The lists on the right are unaffected.</span></div>`;
  const a = state.analysis; if (!a) return "";
  const mode = state.mode || "genes";
  const seg = `<div class="ln-seg" role="group" aria-label="What the dots show"><button type="button" data-dotmode="genes" aria-pressed="${mode === "genes"}">Genes</button><button type="button" data-dotmode="proteins" aria-pressed="${mode === "proteins"}">Their proteins</button></div>`;
  if (mode === "genes") {
    const g = a.genome, up = state.counts?.up ?? 0, down = state.counts?.down ?? 0;
    return `<div class="ln-chips" data-testid="loc-chips">${seg}<span class="ln-h">Genes in the nucleus</span>
      <span class="ln-chip"><i class="ln-dot up"></i><b>${up}</b> turned up</span><span class="ln-chip"><i class="ln-dot down"></i><b>${down}</b> turned down</span>
      ${g.mt ? `<span class="ln-un" title="${esc(g.mtGenes.join(", "))}">${plural(g.mt, "gene")} on mitochondrial DNA, shown in the mitochondria</span>` : ""}
      ${g.none ? `<span class="ln-un" title="${esc(g.noneGenes.slice(0, 40).join(", "))}">${plural(g.none, "gene")} with no known position</span>` : ""}</div>
      <p class="ln-hint">Switch to Cut open to see inside the nucleus.</p>
      <p class="ln-disc">Each dot is one gene the model predicts to change, on its chromosome in the nucleus and in its order along the DNA (Ensembl). Genes on mitochondrial DNA sit in the mitochondria. The model predicts how much of each gene is copied into RNA, not protein. Bigger means higher in the model's ranking. Schematic, not to scale. Predictions, not lab results.</p>`;
  }
  const out = standouts(a), unplaced = a.total - a.placed;
  const chips = out.length
    ? out.slice(0, 3).map((s) => `<span class="ln-chip"><i class="ln-dot ${s.dir}"></i><b>${esc(compName(COMPARTMENTS.findIndex((c) => c.id === s.id)))}</b> ${s.count} ${s.dir} · ${s.fold.toFixed(1)}× chance</span>`).join("")
    : `<span class="ln-none">No single part of the cell stands out for this treatment.</span>`;
  return `<div class="ln-chips" data-testid="loc-chips">${seg}<span class="ln-h">Where the proteins they make work</span>${chips}${unplaced ? `<span class="ln-un" title="${esc(a.unplaced.slice(0, 40).join(", "))}">${plural(unplaced, "gene")} with no known protein location</span>` : ""}</div>
    <p class="ln-disc">Each dot is the protein one predicted gene makes, placed where that protein works (Human Protein Atlas, UniProt). The genes themselves are in the nucleus. A part is named only if it holds clearly more of the changed genes than chance, compared with ${esc(a.background)}. Schematic, not to scale. Predictions, not lab results.</p>`;
}
