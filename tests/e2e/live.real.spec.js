// Runs against the real CellGemma server on a GPU machine, through the page's /api proxy.
// Off by default: E2E_LIVE=1 npx playwright test live.real
import { test, expect } from "@playwright/test";
import { watchErrors, openApp } from "./helpers.js";

test.skip(!process.env.E2E_LIVE, "set E2E_LIVE=1 to run against the real model");
test.describe.configure({ timeout: 300000 });

test("the real model answers from the page", async ({ page }) => {
  const errs = watchErrors(page);
  await openApp(page, "&details=1");
  await expect(page.locator("#status")).toHaveAttribute("data-tone", "on");
  await expect(page.locator("#status")).toHaveText("Live model");
  await expect(page.locator("#lf select[name=dataset]")).toHaveValue("tahoe");
  await page.locator("#lf .run").click();
  await expect(page.locator("[data-testid=result]")).toBeVisible({ timeout: 240000 });
  const summary = await page.locator("[data-testid=summary]").innerText();
  const m = summary.match(/(\d+) genes turned up and (\d+) turned down, out of ([\d,]+)\./);
  expect(m, summary).toBeTruthy();
  expect(+m[1] + +m[2]).toBeGreaterThan(5);
  await expect(page.locator(".bars .up").first()).toBeVisible();
  await expect(page.locator("details pre")).toContainText("Examine how the single-cell sample");
  await page.evaluate(() => window.__app.step(0.05, 40));
  expect(await page.locator("#pins .pin").count()).toBeGreaterThan(0);
  await page.screenshot({ path: "test-results/live-real.png" });
  expect(errs).toEqual([]);
});

test("the real data panel loads real numbers", async ({ page }) => {
  await openApp(page);
  const s = page.locator("[data-testid=sources]");
  await expect(s).toContainText("human cells");
  await expect(s).toContainText("Tahoe-100M");
});
