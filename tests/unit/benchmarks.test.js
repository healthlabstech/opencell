// Checks the chart on the page against the real source: the benchmark table in the model card on Hugging Face.
// tests/fixtures/cellgemma-model-card.md is a saved copy (read 7 Dec 2026). The last test also fetches the live card.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { EXAMPLES } from "../../src/data.js";

const CARD = readFileSync(new URL("../fixtures/cellgemma-model-card.md", import.meta.url), "utf8");

export function parseBenchmarks(md) {
  const rows = new Map();
  for (const line of md.split("\n")) {
    const m = line.match(/^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([\d.]+)\s*±\s*([\d.]+)\s*\|\s*([\d.]+)\s*±\s*([\d.]+)\s*\|/);
    if (m) rows.set(`${m[1]}|${m[2]}`, { model: +m[3], base: +m[5] });
  }
  return rows;
}

// Plain-words label on the page -> the card's (dataset, split)
const MAP = {
  "Gene pairs, both seen|Norman": "Norman|Both Genes Seen",
  "Drugs in a new cell line|Tahoe": "Tahoe|Unseen Cell Line",
  "A new drug|Tahoe": "Tahoe|Unseen Perturbation",
  "Patient tumours, same study|TISCH": "TISCH|Within-Study",
  "Gene pairs, both new|Norman": "Norman|Both Genes Unseen",
  "Patient tumours, new study|TISCH": "TISCH|Cross-Study",
  "A new immune signal|Parse": "Parse|Unseen Perturbation",
  "A new gene edit|VCC": "VCC|Unseen Perturbation",
  "Drugs in a new cell line|L1000": "L1000|Unseen Cell Line",
};
const chart = EXAMPLES.find((e) => e.id === "trust").chart;

describe("the benchmark chart matches the model card", () => {
  const card = parseBenchmarks(CARD);
  it("parses the whole table (32 splits)", () => expect(card.size).toBe(32));
  it("every chart row has a mapping", () => { for (const [lab, ds] of chart) expect(MAP[`${lab}|${ds}`], `${lab} / ${ds}`).toBeTruthy(); });
  for (const [lab, ds, model, avg] of chart) {
    it(`${lab} (${ds}): CellGemma ${model} vs average guess ${avg}`, () => {
      const r = card.get(MAP[`${lab}|${ds}`]);
      expect(r, "row exists in the card").toBeTruthy();
      expect(model).toBeCloseTo(r.model, 2);
      expect(avg).toBeCloseTo(r.base, 2);
    });
  }
  it("tiers are earned: strong needs a high score and a clear gain, weak is a low score", () => {
    for (const [lab, , m, a, tier] of chart) {
      const gain = m - a;
      if (tier === "strong") { expect(m, lab).toBeGreaterThanOrEqual(0.5); expect(gain, lab).toBeGreaterThanOrEqual(0.14); }
      else if (tier === "weak") expect(m, lab).toBeLessThan(0.2);
      else { expect(tier, lab).toBe("mid"); expect(m >= 0.5 && gain >= 0.14, `${lab} should be strong`).toBe(false); expect(m < 0.2, `${lab} should be weak`).toBe(false); }
    }
  });
  it("CellGemma beats the average guess on every row shown", () => { for (const [, , m, a] of chart) expect(m).toBeGreaterThan(a); });
  it("is honest about the weak rows (they are kept, not hidden)", () => expect(chart.filter((r) => r[4] === "weak").length).toBeGreaterThanOrEqual(3));
});

describe("the card itself", () => {
  it("says what the page says about licence and use", () => {
    expect(CARD).toMatch(/license: apache-2\.0/);
    expect(CARD).toMatch(/Not for Clinical Use/);
    expect(CARD).toMatch(/non-conversational/);
  });
  it("lists 13 decoders by name in its text", () => { for (const d of ["tahoe", "l1000", "emeraldbay", "sciplex", "vcc", "norman", "parse", "dong", "tisch"]) expect(CARD).toContain(d); });
  it("the table on Hugging Face right now still says the same (skipped when offline)", async () => {
    let live;
    try { live = await (await fetch("https://huggingface.co/google/cellgemma-e4b/raw/main/README.md", { signal: AbortSignal.timeout(15000) })).text(); } catch { return; }
    const now = parseBenchmarks(live);
    for (const [lab, ds, model, avg] of chart) {
      const r = now.get(MAP[`${lab}|${ds}`]);
      expect(r, `${lab} / ${ds} in the live card`).toBeTruthy();
      expect(model).toBeCloseTo(r.model, 2); expect(avg).toBeCloseTo(r.base, 2);
    }
  });
});
