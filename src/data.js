// Three proven examples. Every number and name below comes from a published source, listed per example.
// Sources read on 7 Dec 2026:
//   report  - "Predicting Transcriptional Responses to Diverse Perturbations with CellGemma" (DeepMind + Penn)
//   card    - https://huggingface.co/google/cellgemma-e4b
//   post    - Google DeepMind launch post, 1 Dec 2026
//   c2s     - Google blog on C2S-Scale 27B, 15 Oct 2025
// Nothing here is a live model run. The model is not running in this page.

export const REPORT = "https://storage.googleapis.com/deepmind-media/gemma/cellgemma-report.pdf";
export const CARD = "https://huggingface.co/google/cellgemma-e4b";
export const POST = "https://blog.google/innovation-and-ai/models-and-research/google-deepmind/cellgemma/";
export const C2S = "https://blog.google/innovation-and-ai/products/google-gemma-ai-cancer-therapy-discovery/";


// Plain-language facts for the part card. Sizes are textbook ranges.
export const PARTS = {
  membrane: { name: "Cell membrane", line: "The skin of the cell. It carries the markers other cells look for.", size: "About 7 to 10 nm thick" },
  nucleus: { name: "Nucleus", line: "The control centre. It holds the DNA, and genes are read here.", size: "5 to 10 µm across" },
  mito: { name: "Mitochondrion", line: "The power plant. It turns food into energy.", size: "0.5 to 10 µm long" },
  er: { name: "Protein factory", line: "Folded tubes where proteins are built and sorted.", size: "" },
  golgi: { name: "Golgi stack", line: "The post office. It packs proteins and sends them on.", size: "" },
  lyso: { name: "Lysosome", line: "The recycling bin. It breaks down worn-out parts.", size: "" },
  dna: { name: "DNA and genes", line: "Each strand stands for a stretch of genes. Glowing ones are switched on.", size: "" },
};

// What you see when a part is opened. Sizes and counts are textbook values, not from the CellGemma report.
// "fit" says honestly whether CellGemma models that part.
export const INSIGHTS = {
  membrane: { name: "The cell surface", chip: "Surface", color: "#8FB0D8", line: "A double layer of fat molecules with proteins set into it like flags.",
    facts: ["The layer is only 7 to 10 nm thick", "Heads face the water, tails face each other", "Marker proteins stick out. CAR T cells and antibodies look for them"],
    fit: "The coral flags are what these examples change. CellGemma predicts which genes switch on; more activity in a marker's gene is expected to mean more of it on the surface, and the lab then measured the surface." },
  nucleus: { name: "The nucleus", chip: "Nucleus", color: "#9AA5DC", line: "The control centre. It keeps the DNA safe and decides which genes are read.",
    facts: ["5 to 10 µm across, wrapped in two membranes", "Pores about 100 nm wide let messages out; there are thousands", "The DNA inside is packed tight as chromatin"],
    fit: "This is where CellGemma's story happens. It predicts which genes in here switch up or down after a treatment." },
  dna: { name: "DNA and genes", chip: "DNA", color: "#7F8CC9", line: "Two strands joined by pairs of letters. A gene is one stretch of it.",
    facts: ["The helix is about 2 nm wide", "About 3 billion letter pairs in one set of chromosomes", "Roughly 20,000 genes make proteins"],
    fit: "CellGemma has one token for each human gene. Its answer is a ranked list: +GENE turns up, -GENE turns down. The coral stretch stands for one gene turning up." },
  mito: { name: "Mitochondrion", chip: "Mitochondria", color: "#9BB496", line: "The power plant. It turns food into the energy the cell spends.",
    facts: ["0.5 to 10 µm long, with its own small piece of DNA", "The inner folds (cristae) hold the machinery that makes ATP", "Two membranes: smooth outside, folded inside"],
    fit: "CellGemma does not model this part directly. It is shown for orientation." },
  er: { name: "Protein factory", chip: "Protein factory", color: "#97A6DA", line: "Folded sheets where new proteins are built, folded and sorted.",
    facts: ["The rough kind is dotted with ribosomes, about 25 nm each", "Ribosomes read a message and string amino acids together", "Finished proteins move on to the Golgi"],
    fit: "CellGemma does not model this part directly. It is shown for orientation." },
  golgi: { name: "Golgi stack", chip: "Golgi", color: "#A9BE9E", line: "The post office. It packs proteins and sends them to where they belong.",
    facts: ["A stack of usually 4 to 8 flat sacs", "Adds tags that say where each protein goes", "Ships them out in small bubbles called vesicles"],
    fit: "CellGemma does not model this part directly. It is shown for orientation." },
  lyso: { name: "Lysosome", chip: "Lysosome", color: "#A9C4E8", line: "The recycling bin. Enzymes inside break worn-out parts into reusable pieces.",
    facts: ["About 0.1 to 1.2 µm across", "Acid inside, around pH 4.5 to 5", "The membrane keeps the enzymes from digesting the cell itself"],
    fit: "CellGemma does not model this part directly. It is shown for orientation." },
};
export const CHIP_ORDER = ["membrane", "nucleus", "dna", "mito", "er", "golgi", "lyso"];

const PEACH = { tint: "#A9C3EA", deep: "#5C84C6", cyto: "#E4EAF8", nucleus: 0.42, size: 1 }; // periwinkle: the coral accent has to pop on it
const TEAL = { tint: "#9DD2C5", deep: "#4A9A89", cyto: "#E3E0F6", nucleus: 0.42, size: 1 };

export const EXAMPLES = [
  {
    id: "cart",
    n: 1,
    short: "Make a hidden tumour visible to CAR T cells",
    title: "Making a hidden tumour cell visible to CAR T cells",
    sub: "CellGemma · Google DeepMind with the University of Pennsylvania",
    badge: { text: "Lab-verified", tone: "good" },
    kind: "cell",
    style: TEAL,
    marker: "GPNMB markers",
    markerPart: { name: "GPNMB", line: "The surface marker this CAR T therapy is built to grab. These thyroid cancer lines show little or none.", size: "" },
    genes: ["GPNMB"],
    tcells: true,
    field: { count: 15000, caption: "Each dot is one compound. Dot positions are illustrative; the five labelled ones are the real compounds that were tested.",
      picks: [["NVP-BHG712", "#1"], ["Tesaglitazar", "#2"], ["TGX-221", "#3"], ["Marimastat", "#7"], ["DMH-1", "#8"]] },
    beats: [
      { h: "A tumour cell the CAR T cells cannot grab",
        text: "Three thyroid cancer lines (B-CPAP, IHH-4, TPC-1) show little or no GPNMB, the marker this CAR T therapy looks for. On its own, the therapy did little against them.",
        stage: "cell", view: "whole", p: { marker: 0.1, attach: 0, health: 1 } },
      { h: "Screen 34,880 options without a lab",
        text: "CellGemma simulated switching off 19,880 genes, one at a time, and testing 15,000 compounds. That is over a million predicted cell profiles. Only compounds whose target gene also scored well were kept.",
        stage: "field", p: { marker: 0.1, attach: 0, health: 1 } },
      { h: "Test five in the lab",
        text: "Five compounds from the top ten were tested for 48 hours. Three raised GPNMB on the cell surface. Two did nothing.",
        stage: "cell", view: "cut", p: { marker: 0.85, attach: 0, health: 1 } },
      { h: "CAR T cells kill more of the primed cells",
        text: "After pre-treatment, GPNMB CAR T cells killed more tumour cells: with NVP-BHG712 in two lines, and with marimastat and DMH-1 in one. It depends on the drug and the cell line. This was in dishes, not patients.",
        stage: "cell", view: "dna", p: { marker: 0.9, attach: 1, health: 0.18 } },
    ],
    receipt(b) {
      const dot = (on) => `<i class="dot ${on ? "on" : ""}"></i>`;
      const row = (name, target, rank, a, b2, c, kill) => `<tr><th>${name}<small>${target} · rank #${rank}</small></th><td>${dot(a)}</td><td>${dot(b2)}</td><td>${dot(c)}</td><td class="k">${kill}</td></tr>`;
      const facts = `<ul class="facts"><li><b>19,880</b> genes and <b>15,000</b> compounds simulated</li><li><b>1 million+</b> predicted profiles</li><li><b>5</b> compounds tested, <b>3</b> worked</li></ul>`;
      const table = `<div class="label">Raised GPNMB on the surface after 48 h</div>
        <table class="mx"><thead><tr><th></th><th>B-CPAP</th><th>IHH-4</th><th>TPC-1</th><th>CAR T killing</th></tr></thead><tbody>
        ${row("NVP-BHG712", "EPHA2", 1, 1, 1, 1, "2 lines")}${row("Marimastat", "MMP2", 7, 1, 0, 0, "1 line")}${row("DMH-1", "BMPR1B", 8, 1, 0, 0, "1 line")}
        ${row("Tesaglitazar", "PPARA", 2, 0, 0, 0, "none")}${row("TGX-221", "PIK3CB", 3, 0, 0, 0, "none")}</tbody></table>
        <p class="cap"><i class="dot on"></i> raised · <i class="dot"></i> no clear effect. Rank is the screen's agreement score. The two that failed are shown on purpose.</p>`;
      if (b === 0) return `<div class="label">Before the screen</div><p class="muted">The CAR T target (GPNMB) is low or absent on these lines, so the therapy has little to grab.</p>`;
      if (b === 1) return `<div class="label">What the screen did</div>${facts}`;
      return table + `<p class="cap warn">Established cell lines in a dish. Not yet tested in animals or patients.</p>`;
    },
    sources: [["CellGemma report, section 3", REPORT], ["Google DeepMind launch post", POST]],
  },
  {
    id: "cold",
    n: 2,
    short: "Turn a cold tumour hot",
    title: "Turning a cold tumour hot",
    sub: "C2S-Scale 27B, CellGemma's older sister · Google and Yale",
    badge: { text: "Lab-verified · sister model", tone: "good" },
    kind: "cell",
    style: PEACH,
    marker: "Antigen flags",
    markerPart: { name: "Antigen flags (MHC-I)", line: "How a cell shows immune cells what is inside it. Cold tumours show too few.", size: "" },
    genes: ["Antigen-display genes"],
    tcells: true,
    field: { count: 4000, caption: "Each dot is one drug. Dot positions are illustrative; the labelled one is the real top pick.", picks: [["Silmitasertib", "top pick"]] },
    beats: [
      { h: "A cold tumour hides from the immune system",
        text: "Many tumours show too few antigen flags, so immune cells pass them by. Making them show more would make them easier for immunotherapy to reach.",
        stage: "cell", view: "whole", p: { marker: 0.14, attach: 0, health: 1 } },
      { h: "Ask for a drug that helps only in the right setting",
        text: "The model simulated more than 4,000 drugs in two settings: patient samples with a little interferon, and plain cell lines with none. It looked for a drug that helps only in the first.",
        stage: "field", p: { marker: 0.14, attach: 0, health: 1 } },
      { h: "Either one alone does little",
        text: "In the lab, the top pick (silmitasertib) alone changed nothing. A low dose of interferon alone gave a modest rise.",
        stage: "cell", view: "cut", p: { marker: 0.3, attach: 0, health: 1 } },
      { h: "Together: about 50% more antigen display",
        text: "Combined, the two gave a marked, synergistic rise of about 50%. The cell type had never been seen by the model in training, and the result held up when repeated.",
        stage: "cell", view: "dna", p: { marker: 0.85, attach: 0.55, health: 1 } },
    ],
    receipt(b) {
      const lvl = (n) => `<span class="lv">${[1, 2, 3].map((i) => `<i class="dot ${i <= n ? "on" : ""}"></i>`).join("")}</span>`;
      const facts = `<ul class="facts"><li><b>4,000+</b> drugs simulated in two settings</li><li>Cell type <b>unseen</b> in training</li><li>Confirmed <b>more than once</b> in the lab</li><li><b>10 to 30%</b> of drug hits were already known; the rest were new</li></ul>`;
      const table = `<div class="label">Antigen presentation in lab cells</div>
        <table class="mx lvls"><tbody><tr><th>Silmitasertib alone</th><td>${lvl(0)}</td><td class="k">no effect</td></tr><tr><th>Low interferon alone</th><td>${lvl(1)}</td><td class="k">modest</td></tr><tr><th>Both together</th><td>${lvl(3)}</td><td class="k">about +50%</td></tr></tbody></table>`;
      if (b === 0) return `<div class="label">The problem</div><p class="muted">Cold tumours are invisible to the immune system. A drug that makes them show more flags is the goal.</p>`;
      if (b === 1) return `<div class="label">What the screen did</div>${facts}`;
      return table + facts + `<p class="cap warn">An early lead in lab cells, not a therapy. This is the earlier sister model, not CellGemma.</p>`;
    },
    sources: [["Google blog on C2S-Scale 27B", C2S]],
  },
  {
    id: "trust",
    n: 3,
    short: "Where to trust it, and where not",
    title: "Where to trust it, and where not",
    sub: "CellGemma model card and report · scores reported by Google",
    badge: { text: "Reported benchmark", tone: "warn" },
    kind: "chart",
    chart: [
      // [plain label, dataset, model score, average-guess score, tier]
      ["Gene pairs, both seen", "Norman", 0.74, 0.53, "strong"],
      ["Drugs in a new cell line", "Tahoe", 0.73, 0.59, "strong"],
      ["A new drug", "Tahoe", 0.56, 0.26, "strong"],
      ["Patient tumours, same study", "TISCH", 0.53, 0.22, "strong"],
      ["Gene pairs, both new", "Norman", 0.55, 0.48, "mid"],
      ["Patient tumours, new study", "TISCH", 0.28, 0.05, "mid"],
      ["A new immune signal", "Parse", 0.16, 0.06, "weak"],
      ["A new gene edit", "VCC", 0.16, 0.11, "weak"],
      ["Drugs in a new cell line", "L1000", 0.15, 0.13, "weak"],
    ],
    beats: [
      { h: "Better than the average guess everywhere", text: "In all 32 held-out tests, CellGemma beat the plain average response. It was the only broad model in Google's comparison to do so. But how far it beats it varies a lot.", hi: "all", stage: "chart" },
      { h: "Strong where it has seen the territory", text: "Gene pairs it knows, drugs in new cell lines, new drugs, and patient tumours from the same study: scores clearly above the average guess.", hi: "strong", stage: "chart" },
      { h: "Weaker in new territory", text: "A new immune signal, a new gene edit, or a new cell line in one drug set: scores are low in absolute terms and close to the average guess.", hi: "weak", stage: "chart" },
      { h: "Read it as a way to pick what to test", text: "Across all 32 tests it recovered 49% of the achievable signal, against 33% for the average guess. Training data is mostly cancer cell lines and immune cells. Predictions need lab checks.", hi: "all", stage: "chart" },
    ],
    receipt() {
      const facts = `<ul class="facts"><li><b>49%</b> of achievable signal recovered</li><li><b>33%</b> for the average guess</li><li><b>31%</b> for the best broad published model</li><li><b>32</b> held-out tests, <b>10</b> datasets</li></ul>`;
      return `<div class="label">Across all 32 tests</div>${facts}<p class="cap warn">Scores are self-reported by Google. The report is a preprint and has not been peer reviewed. The model is for research, not medical decisions.</p>`;
    },
    sources: [["Model card", CARD], ["CellGemma report", REPORT]],
  },
];
