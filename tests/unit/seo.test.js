import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, statSync } from "node:fs";
import { PAGES, SITE, metaTags } from "../../scripts/seo.mjs";

const file = (key) => (key === "home" ? "index.html" : `${key}/index.html`);
const read = (p) => readFileSync(p, "utf8");

describe("search and link previews", () => {
  for (const [key, p] of Object.entries(PAGES)) {
    it(`${key}: the page carries the tags from scripts/seo.mjs`, () => {
      const head = read(file(key)).split("</head>")[0];
      for (const line of metaTags(key).split("\n")) expect(head).toContain(line.trim());
      expect(head.match(/<title>/g)).toHaveLength(1);
      expect(head.match(/rel="canonical"/g)).toHaveLength(1);
    });

    it(`${key}: the title and description fit in a search result`, () => {
      expect(p.title.length).toBeLessThanOrEqual(60);
      expect(p.description.length).toBeGreaterThanOrEqual(110);
      expect(p.description.length).toBeLessThanOrEqual(160);
      expect(`${p.title} ${p.description}`).toContain("OpenCell");
    });

    it(`${key}: has its own preview picture and is in the sitemap`, () => {
      const img = `public/brand/og/${key}.jpg`;
      expect(existsSync(img)).toBe(true);
      expect(statSync(img).size).toBeLessThan(300_000);
      expect(read("public/sitemap.xml")).toContain(`<loc>${SITE}${p.path}</loc>`);
    });
  }

  it("no two pages share a title or a description", () => {
    const all = Object.values(PAGES);
    expect(new Set(all.map((p) => p.title)).size).toBe(all.length);
    expect(new Set(all.map((p) => p.description)).size).toBe(all.length);
  });

  it("every page's structured data is valid JSON", () => {
    for (const key of Object.keys(PAGES)) {
      const blocks = [...read(file(key)).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
      expect(blocks.length).toBeGreaterThan(0);
      for (const [, json] of blocks) expect(() => JSON.parse(json)).not.toThrow();
    }
  });

  it("crawlers can find the sitemap, and unknown addresses get a page that is not indexed", () => {
    expect(read("public/robots.txt")).toContain(`Sitemap: ${SITE}/sitemap.xml`);
    expect(read("public/404.html")).toContain('content="noindex"');
    expect(read("deploy/docker/nginx.conf")).toContain("error_page 404 /404.html;");
  });
});
