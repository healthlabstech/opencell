import { test, expect } from "@playwright/test";
import { watchErrors, mockApi } from "./helpers.js";

const PAGES = [["/", "landing"], ["/app/", "app"], ["/simulations/", "simulations"], ["/benchmarks/", "benchmarks"], ["/privacy/", "privacy"]];

test.describe("the landing page", () => {
  test("shows the two calls to action and the sample video", async ({ page }) => {
    const errs = watchErrors(page);
    await page.goto("/");
    await expect(page.locator("h1")).toContainText("See what a treatment does to a");
    await expect(page.locator("[data-testid=cta-try]")).toHaveAttribute("href", "/app/");
    await expect(page.locator("[data-testid=cta-github]")).toHaveAttribute("href", /github\.com\/healthlabstech\/opencell/);
    await expect(page.locator("#demo source")).toHaveAttribute("src", "/media/demo.mp4");
    expect((await page.request.get("/media/demo.mp4")).status()).toBe(200);
    expect((await page.request.get("/media/demo-poster.jpg")).status()).toBe(200);
    expect(errs).toEqual([]);
  });

  test("shows every capability, the benchmark section, the three ways to run it and the FAQ", async ({ page }) => {
    await page.goto("/");
    for (const t of ["A 3D cell that responds", "Four kinds of treatment", "Gene cards", "Results you can take with you", "What the answer means", "Fair queue, no setup"]) {
      await expect(page.getByRole("heading", { name: t })).toBeAttached();
    }
    await expect(page.locator("#benchChart .brow")).toHaveCount(9);
    await expect(page.locator(".way")).toHaveCount(3);
    await expect(page.locator(".faq details")).toHaveCount(7);
    await page.locator(".faq summary").first().click();
    await expect(page.locator(".faq details").first()).toHaveAttribute("open", "");
  });

  test("keeps its promises small: no invented numbers, no learning notes, no 3D code", async ({ page }) => {
    const reqs = []; page.on("request", (r) => reqs.push(r.url()));
    await page.goto("/");
    const text = await page.locator("body").innerText();
    expect(text).not.toMatch(/from zero/i);
    expect(text).not.toMatch(/testimonial|trusted by/i);
    expect(await page.locator("canvas").count()).toBe(0);
    expect(reqs.some((u) => /\/main-[\w-]+\.js/.test(u) || /three/i.test(u))).toBe(false);
  });

  test("the Try it now button opens the app and the sign-in gate", async ({ page }) => {
    await page.goto("/");
    await page.locator("[data-testid=cta-try]").click();
    await expect(page).toHaveURL(/\/app\/$/);
    await expect(page.locator("#gate")).toBeVisible();
  });
});

test.describe("every page", () => {
  for (const [path, name] of PAGES) {
    test(`${name} has a footer or site footer with the four links and a research-use note`, async ({ page }) => {
      const errs = watchErrors(page);
      await mockApi(page);
      await page.goto(path);
      const foot = page.locator(".foot, .site-foot").last();
      for (const t of ["Simulations", "Reported benchmarks", "Privacy", "GitHub"]) await expect(foot.getByRole("link", { name: t })).toBeAttached();
      await expect(page.locator("body")).toContainText(/Research use only|Not for diagnosis/);
      expect(await page.locator("body").innerText()).not.toMatch(/from zero/i);
      expect(errs).toEqual([]);
    });
  }

  test("the footer links go to the pages that were moved out of the app", async ({ page }) => {
    await page.goto("/privacy/");
    await page.locator(".foot a", { hasText: "Simulations" }).click();
    await expect(page).toHaveURL(/\/simulations\/$/);
    await page.locator(".foot a", { hasText: "Reported benchmarks" }).click();
    await expect(page).toHaveURL(/\/benchmarks\/$/);
    await page.locator(".foot a", { hasText: "Privacy" }).click();
    await expect(page).toHaveURL(/\/privacy\/$/);
  });

  test("the privacy page says what is kept and what is not", async ({ page }) => {
    await page.goto("/privacy/");
    const t = await page.locator("main").innerText();
    expect(t).toMatch(/do not store your results/i);
    expect(t).toMatch(/never keep your name, your email/i);
    expect(t).toMatch(/no link to you/i);
    expect(t).toMatch(/research/i);
  });
});
