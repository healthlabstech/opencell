import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { COMPARTMENTS, CID, mapHpaTerm, mapUniprotTerm, encodeLoc, decodeLoc, locate, hyperUpper, bh, analyzeRun, standouts, genomePos, genomeSummary, encodeChrom, CHROMS, MT } from "../../src/locations.js";

const table = JSON.parse(readFileSync(new URL("../../public/data/locations.json", import.meta.url)));
const runs = JSON.parse(readFileSync(new URL("../fixtures/real-runs.json", import.meta.url)));
const name = (id) => COMPARTMENTS[CID[id]].name;
const stand = (r) => standouts(analyzeRun(table, r.up, r.down, r.dataset)).map((s) => `${s.id}:${s.dir}`);

describe("mapping location words onto the eight parts", () => {
  it("Human Protein Atlas terms", () => {
    expect(mapHpaTerm("Nucleoplasm")).toBe(CID.nucleus); expect(mapHpaTerm("Mitochondria")).toBe(CID.mito);
    expect(mapHpaTerm("Endoplasmic reticulum")).toBe(CID.er); expect(mapHpaTerm("Lysosomes")).toBe(CID.vesicles);
    expect(mapHpaTerm("Actin filaments")).toBe(CID.cytoskeleton); expect(mapHpaTerm("Cytosol")).toBe(CID.cytosol);
    expect(mapHpaTerm("Something new")).toBeUndefined();
  });
  it("UniProt phrases", () => {
    expect(mapUniprotTerm("Endoplasmic reticulum membrane")).toBe(CID.er); expect(mapUniprotTerm("Cytoplasm, cytoskeleton")).toBe(CID.cytoskeleton);
    expect(mapUniprotTerm("Secreted")).toBe(CID.surface); expect(mapUniprotTerm("Nucleus, nucleolus")).toBe(CID.nucleus);
    expect(mapUniprotTerm("Membrane")).toBeUndefined(); // too vague to place
  });
  it("packs and unpacks one gene's location", () => {
    const n = encodeLoc(CID.er, (1 << CID.nucleus) | (1 << CID.er), 2, 1), d = decodeLoc(n);
    expect(d).toEqual({ main: CID.er, others: [CID.nucleus], reliability: "Supported", source: "UniProt" });
  });
});

describe("the location table", () => {
  it("knows where real genes work", () => {
    expect(locate(table, "HSP90B1").main).toBe(CID.er);
    expect(locate(table, "hsp90b1").main).toBe(CID.er);
    expect(locate(table, "HSP90AA1").main).not.toBe(CID.nucleus); // the design mock said nucleus; the Atlas says cytosol
    expect(locate(table, "NOT_A_GENE")).toBeNull();
  });
  it("cites its sources and has all eight parts in its background", () => {
    expect(table.v).toMatch(/Human Protein Atlas/); expect(table.v).toMatch(/UniProt/);
    expect(table.bg).toHaveLength(8); expect(table.bg.every((x) => x > 100)).toBe(true);
  });
});

describe("statistics", () => {
  it("hypergeometric tail", () => {
    expect(hyperUpper(0, 10, 50, 100)).toBe(1);
    expect(hyperUpper(10, 10, 50, 100)).toBeLessThan(0.001);
    expect(hyperUpper(5, 10, 50, 100)).toBeGreaterThan(0.4);
  });
  it("Benjamini-Hochberg keeps order and never exceeds 1", () => {
    const q = bh([0.001, 0.04, 0.5, 0.03]);
    expect(q.every((x) => x <= 1 && x >= 0)).toBe(true); expect(q[0]).toBeLessThan(q[2]);
  });
});

describe("the three real model runs", () => {
  it("places nearly every predicted gene on the cell", () => {
    for (const r of Object.values(runs)) { const a = analyzeRun(table, r.up, r.down, r.dataset); expect(a.placed / a.total).toBeGreaterThan(0.95); }
  });
  it("MYC knockdown: protein-making and energy parts stand out among the genes that went down", () => {
    const s = stand(runs.myc_k562);
    expect(s).toContain("er:down"); expect(s).toContain("mito:down");
  });
  it("Vorinostat: the endoplasmic reticulum stands out among the genes that went up", () => expect(stand(runs.vorinostat_tahoe)).toContain("er:up"));
  it("Panobinostat: nothing stands out, and the app says so rather than invent a part", () => expect(stand(runs.panobinostat_tahoe)).toEqual([]));
  it("never calls a part affected unless it holds more than chance and passes the corrected test", () => {
    for (const r of Object.values(runs)) {
      const a = analyzeRun(table, r.up, r.down, r.dataset);
      for (const dir of ["up", "down"]) for (const row of a[dir].rows) if (row.stands) { expect(row.q).toBeLessThan(0.05); expect(row.count).toBeGreaterThan(row.expected); expect(row.count).toBeGreaterThanOrEqual(5); }
    }
  });
  it("reports genes it could not place, so nothing is hidden", () => {
    const a = analyzeRun(table, ["HSP90B1", "NOT_A_GENE"], []);
    expect(a.total).toBe(2); expect(a.placed).toBe(1); expect(a.unplaced).toEqual(["NOT_A_GENE"]);
  });
  it("names", () => expect(name("er")).toBe("Endoplasmic reticulum"));
});

describe("where the genes themselves sit: the genome", () => {
  it("every nuclear gene is on a numbered chromosome, in order along it", () => {
    expect(genomePos(table, "HSP90AA1")).toMatchObject({ chrom: "14", mt: false }); // 14q32.31, near the end of the long arm
    expect(genomePos(table, "HSP90AA1").t).toBeGreaterThan(0.9);
    expect(genomePos(table, "MYC")).toMatchObject({ chrom: "8", mt: false }); // 8q24
    expect(genomePos(table, "MYH9")).toMatchObject({ chrom: "22", mt: false }); // 22q12
  });
  it("the genes on mitochondrial DNA are in the mitochondria, not the nucleus", () => {
    for (const g of ["MT-CO3", "MT-ND4", "MT-CYB", "MT-ATP6"]) expect(genomePos(table, g)).toMatchObject({ chrom: "MT", mt: true });
  });
  it("encodes and reads back a position", () => {
    const n = encodeChrom("1", 124478211); expect(n >> 10).toBe(0); expect((n & 1023) / 1023).toBeCloseTo(0.5, 1);
    expect(encodeChrom("MT", 5000) >> 10).toBe(MT); expect(encodeChrom("GL000220.1", 1)).toBeNull(); expect(CHROMS).toHaveLength(24);
  });
  it("counts where a run's genes sit, naming the mitochondrial ones and the unplaced", () => {
    const s = genomeSummary(table, ["HSP90AA1", "MT-CO3"], ["NOT_A_GENE"]);
    expect(s.nuclear).toBe(1); expect(s.mt).toBe(1); expect(s.mtGenes).toEqual(["MT-CO3"]); expect(s.none).toBe(1);
  });
  it("the real runs put a few genes in the mitochondria and the rest in the nucleus", () => {
    const s = genomeSummary(table, runs.vorinostat_tahoe.up, runs.vorinostat_tahoe.down);
    expect(s.mt).toBeGreaterThan(0); expect(s.nuclear).toBeGreaterThan(450);
  });
  it("the background for a run is the model's own gene list for that dataset", () => {
    const a = analyzeRun(table, runs.myc_k562.up, runs.myc_k562.down, "k562"); expect(a.background).toMatch(/18,238 genes the model can predict for K562/);
    expect(analyzeRun(table, ["MYC"], [], "unknown").background).toMatch(/all human genes/);
  });
});
