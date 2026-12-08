import { test, expect } from "@playwright/test";
import { openApp, mockApi, watchErrors, open, RESULT, HEALTH } from "./helpers.js";

test.describe("Run it live (mocked server)", () => {
  test.beforeEach(async ({ page }) => { await mockApi(page); });

  test("the status pill turns green and does not name the hardware", async ({ page }) => {
    await openApp(page);
    await expect(page.locator("#status")).toHaveAttribute("data-tone", "on");
    await expect(page.locator("#status")).toHaveText("Live model");
  });

  test("entering live mode swaps the page into live mode", async ({ page }) => {
    const errs = watchErrors(page);
    await openApp(page);
    await expect(page.locator("#title")).toHaveText("A549 control cell");
    await expect(page.locator("#badge")).toHaveText("Live model");
    await expect(page.locator("#scrub")).toBeHidden();
    await expect(page.locator("#legend")).toBeHidden();
    await expect(page.locator("#side h2")).toHaveText("Run on the model");
    await expect(page.locator("#lf select[name=dataset]")).toHaveValue("tahoe");
    expect(errs).toEqual([]);
  });

  test("the app opens straight into live mode", async ({ page }) => {
    await openApp(page);
    await expect(page.locator("#title")).toHaveText("A549 control cell");
  });

  test("a run shows the result, lights genes in the cell and names the prediction", async ({ page }) => {
    const errs = watchErrors(page);
    await openApp(page);
    await page.locator("#lf .run").click();
    await expect(page.locator("[data-testid=result]")).toBeVisible();
    await expect(page.locator("[data-testid=summary]")).toHaveText("5 genes turned up and 1 turned down, out of 18,080.");
    await expect(page.locator("#title")).toHaveText("After Panobinostat at 0.5 uM");
    await expect(page.locator("#sub")).toHaveText("Human cancer cell lines grown in dishes");
    await expect(page.locator("#badge")).toHaveText("Live · not lab-checked");
    await page.evaluate(() => window.__app.step(0.05, 40));
    for (const g of ["GENE1", "GENE2", "GENE3", "GENE4"]) await expect(page.locator("#pins .pin.on span", { hasText: g })).toBeVisible();
    await expect(page.locator("#pins .pin", { hasText: "GENE5" })).toHaveCount(0); // only the first four are drawn
    await expect(page.locator("#pins .pin.down.on span", { hasText: "DOWN1" })).toBeVisible(); // genes that went down are drawn too
    expect(await page.evaluate(() => window.__app.scene.view)).toBe("dna");
    expect(errs).toEqual([]);
  });

  test("the request carries what the form says", async ({ page }) => {
    let sent;
    await mockApi(page, { "/predict": (route) => { sent = route.request().postDataJSON(); return route.fulfill({ contentType: "application/json", body: JSON.stringify(RESULT) }); } });
    await openApp(page);
    await page.locator("#lf input[name=concentration]").fill("2 uM");
    await page.locator("#lf input[name=cell]").fill("3");
    await page.locator("#lf .run").click();
    await expect(page.locator("[data-testid=result]")).toBeVisible();
    expect(sent).toMatchObject({ dataset: "tahoe", cell_idx: 2, include_prompt: false, perturbation: { kind: "drug", name: "Panobinostat", concentration: "2 uM" } });
  });

  test("the screen carries no prompt text or token counts", async ({ page }) => {
    await openApp(page);
    await page.locator("#lf .run").click();
    await expect(page.locator("[data-testid=result]")).toBeVisible();
    const text = await page.locator("body").innerText();
    expect(text).not.toMatch(/tokens|tok\/s|Examine how|Mean Global|Source:/);
  });

  test("?details=1 adds the technical lines for scientists", async ({ page }) => {
    await openApp(page, "&details=1");
    await page.locator("#lf .run").click();
    await expect(page.locator("[data-testid=technical]")).toContainText("8,200 tokens");
  });

  test("presets switch dataset and fields", async ({ page }) => {
    await openApp(page);
    await page.locator("[data-preset=myc]").click();
    await expect(page.locator("#lf select[name=dataset]")).toHaveValue("k562");
    await expect(page.locator("#lf input[name=genes]")).toHaveValue("MYC");
    await page.locator("[data-preset=vorinostat]").click();
    await expect(page.locator("#lf select[name=dataset]")).toHaveValue("tahoe");
    await expect(page.locator("#lf input[name=name]")).toHaveValue("Vorinostat");
  });

  test("only datasets with real control cells are offered", async ({ page }) => {
    await openApp(page);
    await expect(page.locator("#lf select[name=dataset] option")).toHaveCount(2);
    await expect(page.locator("#lf select[name=dataset]")).not.toContainText("L1000");
  });

  test("the result names the real control cell and says when the list was cut short", async ({ page }) => {
    await openApp(page);
    await page.locator("#lf .run").click();
    await expect(page.locator("[data-testid=control]")).toContainText("95_006_105-lib_1873");
    await expect(page.locator(".runsum .note", { hasText: "stopped early" })).toBeVisible();
  });

  test("the real-data panel shows live counts from the sources", async ({ page }) => {
    await openApp(page);
    await expect(page.locator("[data-testid=sources]")).toContainText("215.5 million human cells");
    await expect(page.locator("[data-testid=sources]")).toContainText("95.6 million cells");
  });

  test("an invalid form is stopped before it reaches the server", async ({ page }) => {
    let called = false;
    await mockApi(page, { "/predict": (route) => { called = true; return route.fulfill({ status: 500, body: "{}" }); } });
    await openApp(page);
    await page.locator("#lf input[name=name]").fill("");
    await page.locator("#lf .run").click();
    await expect(page.locator("#side [role=alert]")).toContainText("Give the drug a name");
    expect(called).toBe(false);
  });

  test("a 422 from the server is shown in plain words", async ({ page }) => {
    await mockApi(page, { "/predict": (route) => route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ detail: "no knowledge-graph sentence for NOTREAL" }) }) });
    await openApp(page);
    await page.locator("[data-preset=myc]").click();
    await page.locator("#lf .run").click();
    await expect(page.locator("[data-testid=error]")).toContainText("NOTREAL");
  });

  test("a server error does not break the page, and a retry works", async ({ page }) => {
    let n = 0;
    await mockApi(page, { "/predict": (route) => (n++ === 0
      ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "generation failed: cuda oom" }) })
      : route.fulfill({ contentType: "application/json", body: JSON.stringify(RESULT) })) });
    await openApp(page);
    await page.locator("#lf .run").click();
    await expect(page.locator("[data-testid=error]")).toContainText("cuda oom");
    await page.locator("#lf .run").click();
    await expect(page.locator("[data-testid=result]")).toBeVisible();
  });

  test("a slow answer shows progress and can be stopped", async ({ page }) => {
    await mockApi(page, { "/predict": () => new Promise(() => {}) });
    await openApp(page);
    await page.locator("#lf .run").click();
    await expect(page.locator(".run-card")).toContainText("writing its answer");
    await expect(page.locator("#lf .run")).toBeDisabled();
    await page.locator("[data-cancel]").click();
    await expect(page.locator(".run-card")).toHaveCount(0);
    await expect(page.locator("#lf .run")).toBeEnabled();
  });

  test("the model going offline mid-session flips the pill", async ({ page }) => {
    let up = true;
    await mockApi(page, { "/health": (route) => (up ? route.fulfill({ contentType: "application/json", body: JSON.stringify(HEALTH) }) : route.abort("connectionrefused")) });
    await openApp(page);
    await expect(page.locator("#status")).toHaveAttribute("data-tone", "on");
    up = false;
    await page.evaluate(() => window.__app.refreshStatus());
    await expect(page.locator("#status")).toHaveAttribute("data-tone", "off");
  });

  test("the model still loading is shown as such", async ({ page }) => {
    await mockApi(page, { "/health": (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ ...HEALTH, ok: false, loading: true }) }) });
    await openApp(page);
    await expect(page.locator("#status")).toHaveAttribute("data-tone", "wait");
    await expect(page.locator("#side [role=alert]")).toContainText(/loading/i);
  });

  test("all four kinds of poke are shown; the ones that cannot run say why", async ({ page }) => {
    await openApp(page);
    await expect(page.locator(".poke")).toHaveCount(4);
    await expect(page.locator(".poke[data-poke=drug]")).toBeEnabled();
    await expect(page.locator(".poke[data-poke=gene]")).toBeEnabled();
    await expect(page.locator(".poke[data-poke=cytokine]")).toBeDisabled();
    await expect(page.locator(".poke[data-poke=cytokine]")).toContainText("Needs control cells");
    await expect(page.locator(".poke[data-poke=clinical]")).toBeDisabled();
  });

  test("picking a poke plays its picture on the cell", async ({ page }) => {
    await openApp(page);
    await page.locator(".poke[data-poke=gene]").click();
    await expect(page.locator("#lf input[name=genes]")).toHaveValue("MYC");
    await page.locator(".poke[data-poke=drug]").click();
    expect(await page.evaluate(() => window.__app.scene.pk?.kind)).toBe("drug");
    await page.evaluate(() => window.__app.step(0.05, 30));
    expect(await page.evaluate(() => window.__app.scene.pokeMesh.visible)).toBe(true);
  });

  test("a gene switched off is drawn grey in the nucleus while the model works", async ({ page }) => {
    let release;
    await mockApi(page, { "/predict": async (route) => { await new Promise((r) => { release = r; }); return route.fulfill({ contentType: "application/json", body: JSON.stringify(RESULT) }); } });
    await openApp(page);
    await page.locator(".poke[data-poke=gene]").click();
    await page.locator("#lf .run").click();
    await expect(page.locator(".run-card")).toBeVisible();
    await page.evaluate(() => window.__app.step(0.05, 40));
    await expect(page.locator("#pins .pin.muted.on span", { hasText: "MYC off" })).toBeVisible();
    release();
    await expect(page.locator("[data-testid=result]")).toBeVisible();
    await expect(page.locator("#pins .pin.muted", { hasText: "MYC off" })).toHaveCount(1); // still there beside the effects
  });

  test("the knobs start level, then move: before and after", async ({ page }) => {
    await openApp(page);
    await page.locator("#lf .run").click();
    await expect(page.locator("[data-testid=result]")).toBeVisible();
    await page.locator("[data-phase=before]").click();
    await page.evaluate(() => window.__app.step(0.05, 60));
    expect(await page.evaluate(() => window.__app.scene.T.marker)).toBe(0);
    expect(await page.evaluate(() => Math.max(...window.__app.scene.strands.map((s) => s.v)))).toBeLessThan(0.1);
    await expect(page.locator(".bars .up b").first()).toHaveText("0.00");
    await page.locator("[data-phase=after]").click();
    await page.evaluate(() => window.__app.step(0.05, 80));
    expect(await page.evaluate(() => window.__app.scene.T.marker)).toBe(1);
    expect(await page.evaluate(() => Math.max(...window.__app.scene.strands.map((s) => s.v)))).toBeGreaterThan(0.9);
    await expect(page.locator(".bars .up b").first()).toHaveText("+1.20");
    // each labelled gene carries its own little knob, up for up and down for down
    const ks = await page.evaluate(() => [...document.querySelectorAll("#pins .pin.up, #pins .pin.down")].map((p) => [p.className.includes("up"), parseFloat(p.style.getPropertyValue("--k"))]));
    expect(ks.length).toBeGreaterThan(2);
    expect(ks.filter(([up]) => up).every(([, k]) => k > 0.8)).toBe(true);
    expect(ks.filter(([up]) => !up).every(([, k]) => k < -0.8)).toBe(true);
  });

  test("tapping a gene name opens what it is, with its source", async ({ page }) => {
    await openApp(page);
    await page.locator("#lf .run").click();
    await page.locator(".bars button.g", { hasText: "GENE1" }).click();
    const card = page.locator("[data-testid=gene-card]");
    await expect(card).toContainText("GENE1 test gene");
    await expect(card).toContainText("official scientific description");
    await expect(card.locator("a")).toHaveAttribute("href", "https://www.ncbi.nlm.nih.gov/gene/1");
    await page.locator(".gene-card [data-card-close]").click();
    await expect(card).toHaveCount(0);
  });

  test("the cell takes on the look of the chosen cell type and names it", async ({ page }) => {
    await openApp(page);
    const tint = () => page.evaluate(() => window.__app.scene.style.tint);
    const before = await tint();
    await page.locator("#lf select[name=dataset]").selectOption("k562");
    await expect(page.locator("[data-testid=celltype]")).toContainText("K562");
    expect(await tint()).not.toBe(before);
  });
});
