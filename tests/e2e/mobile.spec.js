import { test, expect } from "@playwright/test";
import { openApp, mockApi, watchErrors, open } from "./helpers.js";

test.describe("phone layout (390 px wide)", () => {
  test.beforeEach(async ({ page }) => { await mockApi(page); });

  test("nothing scrolls sideways", async ({ page }) => {
    await open(page);
    const w = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    expect(w[0]).toBeLessThanOrEqual(w[1] + 1);
  });

  test("the example rail becomes a row and every example can be reached", async ({ page }) => {
    await open(page);
    const dir = await page.locator("#rail").evaluate((e) => getComputedStyle(e).flexDirection);
    expect(dir).toBe("row");
    await page.locator("#rail .ex >> nth=1").scrollIntoViewIfNeeded();
    await page.locator("#rail .ex >> nth=1").click();
    await expect(page.locator("#badge")).toHaveText(/sister/);
  });

  test("the cell has room and the legend chips are tappable", async ({ page }) => {
    await open(page);
    const box = await page.locator("#gl").boundingBox();
    expect(box.height).toBeGreaterThan(250);
    await page.locator("#legend button[data-k=nucleus]").click();
    await expect(page.locator("#title")).toHaveText("The nucleus");
    await expect(page.locator("#back")).toBeVisible();
  });

  test("pin labels stay inside the screen", async ({ page }) => {
    await open(page);
    await page.locator("#legend button[data-k=nucleus]").click();
    await page.evaluate(() => window.__app.step(0.05, 60));
    const shown = await page.evaluate(() => [...document.querySelectorAll("#pins .pin.on span")].map((p) => { const r = p.getBoundingClientRect(); return { l: r.left, r: r.right, w: r.width }; }));
    expect(shown.length, "some labels are showing").toBeGreaterThan(0);
    const vw = await page.evaluate(() => window.innerWidth);
    const bad = shown.filter((r) => r.w > 0 && (r.l < -2 || r.r > vw + 2));
    expect(bad).toEqual([]);
  });

  test("the live panel fits and can run a prediction", async ({ page }) => {
    const errs = watchErrors(page);
    await openApp(page);
    await page.locator("#lf .run").scrollIntoViewIfNeeded();
    await page.locator("#lf .run").click();
    await expect(page.locator("[data-testid=result]")).toBeVisible();
    const w = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    expect(w[0]).toBeLessThanOrEqual(w[1] + 1);
    expect(errs).toEqual([]);
  });

  test("the four pokes, the knob switch and the gene card fit on a phone", async ({ page }) => {
    const errs = watchErrors(page);
    await openApp(page);
    await expect(page.locator(".poke")).toHaveCount(4);
    const boxes = await page.locator(".poke").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right]; }));
    const vw = await page.evaluate(() => window.innerWidth);
    expect(boxes.every(([l, r]) => l >= -1 && r <= vw + 1)).toBe(true);
    await page.locator("#lf .run").scrollIntoViewIfNeeded();
    await page.locator("#lf .run").click();
    await expect(page.locator("[data-testid=result]")).toBeVisible();
    await expect(page.locator("[data-phase=before]")).toBeVisible();
    await page.locator(".bars button.g").first().click();
    await expect(page.locator("[data-testid=gene-card]")).toBeVisible();
    const w = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    expect(w[0]).toBeLessThanOrEqual(w[1] + 1);
    expect(errs).toEqual([]);
  });
});

test.describe("phone layout of the site pages", () => {
  for (const path of ["/", "/privacy/", "/app/", "/simulations/", "/benchmarks/"]) {
    test(`${path} does not scroll sideways`, async ({ page }) => {
      await mockApi(page);
      await page.goto(path);
      await page.waitForTimeout(1200);
      const w = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      expect(w[0]).toBeLessThanOrEqual(w[1] + 1);
    });
  }

  test("the front door fits a phone and the three options stack", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app/");
    await expect(page.locator("[data-testid=gate-choose]")).toBeVisible();
    const boxes = await page.locator(".opt").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.top]; }));
    expect(boxes).toHaveLength(3);
    for (const [l, r] of boxes) { expect(l).toBeGreaterThanOrEqual(0); expect(r).toBeLessThanOrEqual(391); }
    expect(boxes[1][2]).toBeGreaterThan(boxes[0][2]);
  });
});
