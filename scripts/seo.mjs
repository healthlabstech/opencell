// One place for what search engines and link previews are told about each page.
// build-pages.mjs writes it into the generated pages; the home page and the CellGemma guide are written by hand
// and kept in step by tests/unit/seo.test.js.
export const SITE = "https://opencell.healthlabs.tech";

export const PAGES = {
  home: {
    path: "/",
    title: "OpenCell: try CellGemma in 3D, free and open source",
    description: "Try CellGemma, Google DeepMind's cell model, in your browser: choose a drug or gene knockdown and see predicted gene changes on a 3D cell. Open source.",
    card: { head: "Ask a cell a question.", accent: "Watch it answer.", sub: "CellGemma, Google DeepMind's cell model, in 3D in your browser. Open source and free to try." },
  },
  cellgemma: {
    path: "/cellgemma/",
    title: "CellGemma: what it is and how to try it online · OpenCell",
    description: "What CellGemma (google/cellgemma-e4b) is and how to use it online or on your own GPU: inputs, outputs, the 13 datasets, hardware, benchmarks and limits.",
    card: { head: "CellGemma, explained", accent: "and ready to try", sub: "What google/cellgemma-e4b does, and how to run it online or on your own GPU." },
  },
  app: {
    path: "/app/",
    title: "Run CellGemma online: predict gene changes · OpenCell",
    description: "Run CellGemma online. Pick a real control cell and a drug or CRISPR gene knockdown, then see which genes are predicted to move, on a 3D cell.",
    card: { head: "Run CellGemma", accent: "in your browser", sub: "Pick a cell and a treatment. See which genes are predicted to move, on a 3D cell." },
  },
  simulations: {
    path: "/simulations/",
    title: "CellGemma examples in 3D, lab-checked · OpenCell",
    description: "Two published, lab-checked examples of what CellGemma can do, shown on a 3D cell you can cut open, with their sources.",
    card: { head: "Two CellGemma examples", accent: "checked in the lab", sub: "Published results, shown on a 3D cell you can cut open, with their sources." },
  },
  benchmarks: {
    path: "/benchmarks/",
    title: "CellGemma benchmarks and limits · OpenCell",
    description: "Where CellGemma is strong and where it is weak across held-out tests, as reported by Google in a preprint that has not been peer reviewed.",
    card: { head: "CellGemma benchmarks,", accent: "weak spots included", sub: "As reported by Google. The report is a preprint and has not been peer reviewed." },
  },
  models: {
    path: "/models/",
    title: "CellGemma inputs, outputs and your own model · OpenCell",
    description: "What CellGemma takes in (assay, control cell, treatment), what it gives back (ranked genes and changes), and how to connect your own model server.",
    card: { head: "What CellGemma takes in", accent: "and gives back", sub: "And how to connect a model server of your own." },
  },
  privacy: {
    path: "/privacy/",
    title: "Privacy: what the hosted service keeps · OpenCell",
    description: "What the hosted OpenCell service keeps when you run CellGemma, what it does not keep, and what happens when you use your own server.",
    card: { head: "Privacy at OpenCell,", accent: "in plain words", sub: "What the hosted service keeps, and what it does not." },
  },
};

const attr = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** The <head> lines that differ from page to page. */
export function metaTags(key) {
  const p = PAGES[key], url = SITE + p.path, img = `${SITE}/brand/og/${key}.jpg`, alt = `${p.card.head} ${p.card.accent}. OpenCell.`;
  return [
    `<title>${attr(p.title)}</title>`,
    `<meta name="description" content="${attr(p.description)}" />`,
    `<link rel="canonical" href="${url}" />`,
    `<meta name="robots" content="index, follow, max-image-preview:large" />`,
    `<meta property="og:type" content="website" /><meta property="og:site_name" content="OpenCell" /><meta property="og:locale" content="en_US" /><meta property="og:url" content="${url}" />`,
    `<meta property="og:title" content="${attr(p.title)}" />`,
    `<meta property="og:description" content="${attr(p.description)}" />`,
    `<meta property="og:image" content="${img}" /><meta property="og:image:type" content="image/jpeg" /><meta property="og:image:width" content="1200" /><meta property="og:image:height" content="630" /><meta property="og:image:alt" content="${attr(alt)}" />`,
    `<meta name="twitter:card" content="summary_large_image" /><meta name="twitter:title" content="${attr(p.title)}" /><meta name="twitter:description" content="${attr(p.description)}" /><meta name="twitter:image" content="${img}" /><meta name="twitter:image:alt" content="${attr(alt)}" />`,
  ].join("\n  ");
}

/** Where a page sits in the site, for search results. */
export function breadcrumb(key, name) {
  const p = PAGES[key];
  return `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": [
    { "@type": "WebPage", name: p.title, url: SITE + p.path, description: p.description, inLanguage: "en", isPartOf: { "@type": "WebSite", name: "OpenCell", url: SITE + "/" } },
    { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "OpenCell", item: SITE + "/" }, { "@type": "ListItem", position: 2, name, item: SITE + p.path }] },
  ] })}</script>`;
}
