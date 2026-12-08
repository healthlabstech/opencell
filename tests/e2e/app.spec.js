import { test, expect } from "@playwright/test";
import { mockApi, offlineApi, watchErrors, open, openBench, openApp } from "./helpers.js";

test.describe("the published examples", () => {
  test.beforeEach(async ({ page }) => { await mockApi(page); });

  test("the Simulations page loads without errors and lists the two examples", async ({ page }) => {
    const errs = watchErrors(page);
    await open(page);
    await expect(page.locator("#rail .ex")).toHaveCount(2);
    await expect(page.locator("#rail .ex.live")).toHaveCount(0);
    await expect(page.locator("#title")).toContainText("hidden tumour");
    await expect(page.locator("header .brand")).toContainText("CellGemma");
    expect(errs).toEqual([]);
  });

  test("the 3D cell actually draws something", async ({ page }) => {
    await open(page);
    await page.evaluate(() => window.__app.step(0.05, 40));
    const box = await page.locator("#gl").boundingBox();
    expect(box.width).toBeGreaterThan(300); expect(box.height).toBeGreaterThan(300);
    const png = await page.locator("#gl").screenshot();
    expect(png.length).toBeGreaterThan(15000); // a blank canvas compresses to a few hundred bytes
  });

  test("each example sets its title and badge", async ({ page }) => {
    await open(page);
    const cases = [["#rail .ex >> nth=1", /cold|tumour/i, /sister/], ["#rail .ex >> nth=0", /hidden tumour/, /Lab-verified/]];
    for (const [sel, title, badge] of cases) {
      await page.locator(sel).click();
      await expect(page.locator("#title")).toHaveText(title);
      await expect(page.locator("#badge")).toHaveText(badge);
    }
  });

  test("the step dots work from the keyboard", async ({ page }) => {
    await open(page);
    const ticks = page.locator("#ticks button");
    const n = await ticks.count(); expect(n).toBeGreaterThanOrEqual(2);
    await ticks.nth(n - 1).focus(); await page.keyboard.press("Enter");
    await expect(page.locator("#side .step")).toContainText(`Step ${n} of ${n}`);
    await ticks.nth(0).focus(); await page.keyboard.press("Enter");
    await expect(page.locator("#side .step")).toContainText(`Step 1 of ${n}`);
  });

  test("the slider moves through the steps and snaps to a step when let go near it", async ({ page }) => {
    await open(page);
    const n = await page.locator("#ticks button").count();
    await page.locator("#range").evaluate((e) => { e.value = 1000; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); });
    await expect(page.locator("#side .step")).toContainText(`Step ${n} of ${n}`);
    // let go a little short of step 2: it settles exactly on step 2
    const near = Math.round(1000 / (n - 1) - 20);
    await page.locator("#range").evaluate((e, v) => { e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); }, near);
    await page.evaluate(() => window.__app.step(0.1, 60));
    expect(await page.evaluate(() => window.__app.st.sT)).toBeCloseTo(1 / (n - 1), 5);
  });

  test("the auto tour advances and a click hands control to the visitor", async ({ page }) => {
    await open(page);
    await expect(page.locator("#auto")).toHaveText("Auto tour");
    await page.evaluate(() => window.__app.step(1, 9));
    await expect(page.locator("#side .step")).toContainText("Step 2");
    await page.locator("#stage").dispatchEvent("pointerdown");
    await expect(page.locator("#auto")).toHaveText("You are driving");
  });

  test("the benchmark chart shows nine rows with scores", async ({ page }) => {
    await openBench(page);
    await expect(page.locator("#rail")).toBeHidden();
    await expect(page.locator("#title")).toHaveText("Where to trust it, and where not");
    await expect(page.locator("#chart .row")).toHaveCount(9);
    await expect(page.locator("#chart .row").first().locator("b")).toHaveText("0.74");
    await expect(page.locator("#chart .row.weak")).toHaveCount(3);
  });

  test("the field view (example 1, step 2) shows the dot field and its caption", async ({ page }) => {
    await open(page);
    await page.evaluate(() => window.__app.go(1));
    await expect(page.locator("#field")).toBeVisible();
    await expect(page.locator("#fieldcap")).toContainText("illustrative");
  });

  test("the three view buttons switch the cell view", async ({ page }) => {
    await open(page);
    await page.locator("#stage").dispatchEvent("pointerdown"); // hand over from the tour without clicking a part of the cell
    for (const [label, view] of [["Outside", "whole"], ["Cut open", "cut"], ["Genes", "dna"]]) {
      await page.locator("#modes button", { hasText: label }).click();
      await expect(page.locator("#modes button.on")).toHaveText(label);
      expect(await page.evaluate(() => window.__app.scene.view)).toBe(view);
    }
  });

  test("About opens and says predictions are not lab results", async ({ page }) => {
    await open(page);
    await page.locator("#aboutBtn").click();
    await expect(page.locator("#about")).toBeVisible();
    await expect(page.locator("#about")).toContainText("Predictions are not lab results");
    await expect(page.locator("#about")).toContainText("Research only");
    await page.keyboard.press("Escape");
    await expect(page.locator("#about")).not.toBeVisible();
  });
});

test.describe("dissecting the cell", () => {
  test.beforeEach(async ({ page }) => { await mockApi(page); await open(page); });
  const PARTS = [["membrane", "The cell surface"], ["nucleus", "The nucleus"], ["dna", "DNA and genes"], ["mito", "Mitochondrion"], ["er", "Protein factory"], ["golgi", "Golgi stack"], ["lyso", "Lysosome"]];

  test("there are seven chips", async ({ page }) => { await expect(page.locator("#legend button")).toHaveCount(7); });

  for (const [key, name] of PARTS) {
    test(`opening ${key} shows its card, three facts and a way back`, async ({ page }) => {
      const errs = watchErrors(page);
      await page.locator(`#legend button[data-k=${key}]`).click();
      await expect(page.locator("#title")).toHaveText(name);
      await expect(page.locator("#badge")).toHaveText("Textbook values");
      await expect(page.locator("#side .facts li")).toHaveCount(3);
      await expect(page.locator("#side .fit")).toContainText("CellGemma");
      await expect(page.locator("#back")).toBeVisible();
      await page.evaluate(() => window.__app.step(0.05, 30));
      expect(errs).toEqual([]);
      await page.locator("#back").click();
      await expect(page.locator("#back")).toBeHidden();
      await expect(page.locator("#title")).toContainText("hidden tumour");
    });
  }

  test("Escape closes the dissection", async ({ page }) => {
    await page.locator("#legend button[data-k=nucleus]").click();
    await expect(page.locator("#back")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#back")).toBeHidden();
  });

  test("clicking a part of the cell itself opens it", async ({ page }) => {
    await page.locator("#stage").dispatchEvent("pointerdown");
    await page.evaluate(() => window.__app.step(0.05, 30));
    const box = await page.locator("#gl").boundingBox();
    let opened = false;
    // probe a grid of points over the cell until one hits a part
    for (const fx of [0.5, 0.42, 0.58, 0.35, 0.65]) for (const fy of [0.5, 0.42, 0.58, 0.35, 0.65]) {
      if (opened) break;
      await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
      opened = await page.locator("#back").isVisible();
    }
    expect(opened).toBe(true);
    await expect(page.locator("#side .facts li")).toHaveCount(3);
  });

  test("parts that can be cut get Closed / Cut open, the others do not", async ({ page }) => {
    await page.locator("#legend button[data-k=mito]").click();
    await expect(page.locator("#modes button")).toHaveText(["Closed", "Cut open"]);
    await page.locator("#back").click();
    await page.locator("#legend button[data-k=golgi]").click();
    await expect(page.locator("#modes")).toBeHidden();
  });

  test("switching chip while dissecting moves straight to the other part", async ({ page }) => {
    await page.locator("#legend button[data-k=mito]").click();
    await page.locator("#legend button[data-k=lyso]").click();
    await expect(page.locator("#title")).toHaveText("Lysosome");
    await expect(page.locator("#legend button.on")).toHaveCount(1);
  });

  test("changing example while dissecting leaves dissection", async ({ page }) => {
    await page.locator("#legend button[data-k=er]").click();
    await page.locator("#rail .ex >> nth=1").click();
    await expect(page.locator("#back")).toBeHidden();
  });
});

test.describe("when the model server is off", () => {
  test("the app says the model is offline and shows how to connect", async ({ page }) => {
    await offlineApi(page);
    const errs = watchErrors(page);
    await openApp(page);
    await expect(page.locator("#status")).toHaveAttribute("data-tone", "off");
    await expect(page.locator("#status")).toContainText("offline");
    await expect(page.locator("[data-testid=connect]")).toBeVisible();
    expect(errs).toEqual([]);
  });

  test("the published pages keep working", async ({ page }) => {
    await offlineApi(page);
    const errs = watchErrors(page);
    await open(page);
    await expect(page.locator("#title")).toContainText("hidden tumour");
    await expect(page.locator("#status")).toBeHidden();
    await page.goto("/benchmarks/");
    await expect(page.locator("#chart .row")).toHaveCount(9);
    await expect(page.locator("#scrub")).toBeVisible();
    expect(errs).toEqual([]);
  });
});
