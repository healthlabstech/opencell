// Draws the 1200x630 link-preview picture for every page into public/brand/og/.
// Run `node scripts/build-og.mjs` after changing a card in scripts/seo.mjs. Needs the Playwright browser (npx playwright install chromium).
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { PAGES } from "./seo.mjs";

const data = (file, type) => `data:${type};base64,${readFileSync(file).toString("base64")}`;
const cell = data("public/media/hero-cell-1120.webp", "image/webp");
const mark = data("public/brand/opencell-mark.webp", "image/webp");
const font = data("node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2", "font/woff2");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

const html = ({ head, accent, sub }) => `<!doctype html><meta charset="utf-8"><style>
  @font-face { font-family: Inter; src: url(${font}) format("woff2"); font-weight: 100 900; }
  * { margin: 0; box-sizing: border-box; }
  body { width: 1200px; height: 630px; overflow: hidden; background: #F3F3F3; color: #151823; font-family: Inter, sans-serif; position: relative; }
  .cell { position: absolute; right: 8px; top: 12px; width: 606px; height: 606px; }
  .col { position: absolute; left: 72px; top: 68px; bottom: 44px; width: 540px; display: flex; flex-direction: column; }
  .brand { display: flex; align-items: center; gap: 18px; font-size: 30px; font-weight: 700; letter-spacing: -.01em; }
  .brand img { width: 52px; height: 52px; }
  h1 { margin-top: auto; font-size: 58px; line-height: 1.08; letter-spacing: -.03em; font-weight: 700; text-wrap: balance; }
  h1 span { display: block; color: #1A73E8; }
  p { margin-top: 24px; font-size: 24px; line-height: 1.45; color: #5B6270; text-wrap: pretty; }
  small { margin-top: auto; font-size: 16px; color: #8A909C; }
</style>
<img class="cell" src="${cell}" alt="">
<div class="col">
  <div class="brand"><img src="${mark}" alt="">OpenCell</div>
  <h1>${esc(head)}<span>${esc(accent)}</span></h1>
  <p>${esc(sub)}</p>
  <small>Independent project. CellGemma is a model by Google DeepMind.</small>
</div>`;

mkdirSync("public/brand/og", { recursive: true });
// the Playwright browser if it is installed, otherwise an installed Chrome
const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
for (const [key, p] of Object.entries(PAGES)) {
  await page.setContent(html(p.card), { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `public/brand/og/${key}.jpg`, type: "jpeg", quality: 88 });
  console.log("wrote", `public/brand/og/${key}.jpg`);
}
await browser.close();
