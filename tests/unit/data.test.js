// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { EXAMPLES, INSIGHTS, CHIP_ORDER, REPORT, CARD, POST, C2S } from "../../src/data.js";
import { P } from "../../src/palette.js";

const STAGES = new Set(["cell", "field", "chart"]);
const VIEWS = new Set(["whole", "cut", "dna", undefined]);
const TONES = new Set(["good", "warn", "plain"]);
const HEX = /^#[0-9A-Fa-f]{6}$/;

describe("source links", () => {
  it.each([["REPORT", REPORT], ["CARD", CARD], ["POST", POST], ["C2S", C2S]])("%s is an https URL", (_, u) => expect(u).toMatch(/^https:\/\/[^\s]+$/));
  it("the card link is the real model repo", () => expect(CARD).toBe("https://huggingface.co/google/cellgemma-e4b"));
});

describe("examples", () => {
  it("there are three, numbered 1 to 3, with unique ids", () => {
    expect(EXAMPLES.map((e) => e.n)).toEqual([1, 2, 3]);
    expect(new Set(EXAMPLES.map((e) => e.id)).size).toBe(3);
  });
  for (const e of EXAMPLES) {
    describe(e.id, () => {
      it("has the page fields", () => { for (const k of ["short", "title", "sub", "badge", "kind", "beats", "receipt", "sources"]) expect(e[k], k).toBeTruthy(); });
      it("has a valid badge", () => { expect(TONES.has(e.badge.tone)).toBe(true); expect(e.badge.text.length).toBeGreaterThan(3); });
      it("has at least two beats (the scrubber divides by beats - 1)", () => expect(e.beats.length).toBeGreaterThanOrEqual(2));
      it("every beat has a heading, text, a known stage and a known view", () => {
        for (const b of e.beats) { expect(b.h).toBeTruthy(); expect(b.text.length).toBeGreaterThan(20); expect(STAGES.has(b.stage)).toBe(true); expect(VIEWS.has(b.view)).toBe(true); }
      });
      it("cell stages carry marker, attach and health between 0 and 1", () => {
        for (const b of e.beats.filter((x) => x.stage === "cell")) for (const k of ["marker", "attach", "health"]) { expect(b.p[k]).toBeGreaterThanOrEqual(0); expect(b.p[k]).toBeLessThanOrEqual(1); }
      });
      it("the first beat names a view, so the scene never starts blank", () => expect(e.beats[0].view || e.beats[0].stage !== "cell").toBeTruthy());
      it("receipt() renders clean HTML for every beat", () => {
        for (let k = 0; k < e.beats.length; k++) { const h = e.receipt(k); expect(typeof h).toBe("string"); expect(h).not.toMatch(/undefined|NaN|\[object/); }
      });
      it("lists sources with https links", () => { for (const [label, url] of e.sources) { expect(label).toBeTruthy(); expect(url).toMatch(/^https:\/\//); } });
      it("is labelled as published, not live", () => expect(JSON.stringify(e)).not.toMatch(/live prediction/i));
    });
  }
  it("cell examples set up the scene", () => {
    for (const e of EXAMPLES.filter((x) => x.kind === "cell")) {
      expect(e.style.tint).toMatch(HEX); expect(e.style.deep).toMatch(HEX); expect(e.style.cyto).toMatch(HEX);
      expect(e.genes.length).toBeGreaterThan(0); expect(e.marker).toBeTruthy(); expect(e.field.count).toBeGreaterThan(0);
      for (const [name, rank] of e.field.picks) { expect(name).toBeTruthy(); expect(typeof rank).toBe("string"); expect(rank.length).toBeGreaterThan(1); }
    }
  });
  it("the field picks are on the screens that need them", () => { for (const e of EXAMPLES.filter((x) => x.kind === "cell")) expect(e.beats.some((b) => b.stage === "field")).toBe(true); });
  it("the chart example is all chart", () => expect(new Set(EXAMPLES[2].beats.map((b) => b.stage))).toEqual(new Set(["chart"])));
  it("the chart has nine rows with scores in range", () => {
    expect(EXAMPLES[2].chart).toHaveLength(9);
    for (const [, , m, a] of EXAMPLES[2].chart) { expect(m).toBeGreaterThan(0); expect(m).toBeLessThanOrEqual(0.8); expect(a).toBeGreaterThanOrEqual(0); }
  });
});

describe("part insights", () => {
  it("every chip has an insight", () => { for (const k of CHIP_ORDER) expect(INSIGHTS[k], k).toBeTruthy(); });
  it("there are seven parts, and chips match insights one to one", () => { expect(CHIP_ORDER).toHaveLength(7); expect(Object.keys(INSIGHTS).sort()).toEqual([...CHIP_ORDER].sort()); });
  for (const k of CHIP_ORDER) {
    it(`${k}: name, line, three facts, a fit note and a hex colour`, () => {
      const i = INSIGHTS[k];
      expect(i.name && i.chip && i.line).toBeTruthy(); expect(i.facts).toHaveLength(3); expect(i.fit.length).toBeGreaterThan(20); expect(i.color).toMatch(HEX);
    });
  }
  it("says plainly which parts CellGemma does not model", () => { for (const k of ["mito", "er", "golgi", "lyso"]) expect(INSIGHTS[k].fit).toMatch(/does not model/); });
  it("part colours are distinct, so chips can be told apart", () => expect(new Set(CHIP_ORDER.map((k) => INSIGHTS[k].color.toLowerCase())).size).toBe(7));
  it("part colours come from the shared palette", () => {
    expect(INSIGHTS.mito.color.toLowerCase()).toBe(P.mito.toLowerCase()); expect(INSIGHTS.er.color.toLowerCase()).toBe(P.er.toLowerCase());
    expect(INSIGHTS.golgi.color.toLowerCase()).toBe(P.golgi.toLowerCase()); expect(INSIGHTS.lyso.color.toLowerCase()).toBe(P.lyso.toLowerCase());
    expect(INSIGHTS.nucleus.color.toLowerCase()).toBe(P.nucleus.toLowerCase());
  });
});

describe("palette", () => {
  it("every colour is a hex value", () => {
    const flat = Object.values(P).flat();
    for (const c of flat) expect(c).toMatch(HEX);
  });
  it("the four DNA bases are four different colours", () => expect(new Set(P.bases).size).toBe(4));
  it("the accent is coral and used for nothing else", () => { expect(P.accent).toBe("#D4574E"); expect(Object.entries(P).filter(([k, v]) => v === P.accent).map(([k]) => k)).toEqual(["accent"]); });
});


