import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { watchErrors, mockApi, offlineApi } from "./helpers.js";
import { mockGateway, GW } from "./gateway.js";

const goApp = async (page, qs = "") => { await page.goto("/app/?q=lo&px=0.35" + qs); };

test.describe("the front door with no gateway set up", () => {
  test.beforeEach(async ({ page }) => { await mockApi(page); });

  test("offers the three ways in, with live switched off and no server-setup talk", async ({ page }) => {
    const errs = watchErrors(page);
    await goApp(page);
    await expect(page.locator("[data-testid=gate-choose]")).toBeVisible();
    await expect(page.locator("[data-testid=opt-live]")).toBeDisabled();
    await expect(page.locator("[data-testid=opt-own]")).toBeEnabled();
    await expect(page.locator("[data-testid=opt-self]")).toBeEnabled();
    expect(errs).toEqual([]);
  });

  test("Self host shows the steps and the GitHub link, and Back returns", async ({ page }) => {
    await goApp(page);
    await page.locator("[data-testid=opt-self]").click();
    const g = page.locator("[data-testid=gate-self]");
    await expect(g).toContainText("git clone");
    await expect(g.getByRole("link", { name: "Get it on GitHub" })).toHaveAttribute("href", /github\.com/);
    await expect(g.locator("[data-copy]")).toHaveCount(3);
    await g.locator("[data-gate-back]").click();
    await expect(page.locator("[data-testid=gate-choose]")).toBeVisible();
  });

  test("Bring your key opens the app on the Connect screen and remembers the choice for the tab", async ({ page }) => {
    await offlineApi(page);
    await goApp(page);
    await page.locator("[data-testid=opt-own]").click();
    await expect(page.locator("#gate")).toBeHidden();
    await expect(page.locator("[data-testid=connect]")).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("cellgemma.mode"))).toBe("own");
    await page.reload();
    await expect(page.locator("#gate")).toBeHidden();
  });

  test("the plain-words privacy note is on the front door and links to the page", async ({ page }) => {
    await goApp(page);
    const n = page.locator("[data-testid=privacy-short]");
    await expect(n).toContainText("never your name or email");
    await expect(n).toContainText("not saved");
    await expect(n.getByRole("link", { name: "Read more" })).toHaveAttribute("href", "/privacy/");
  });
});

test.describe("hosted: sign in, queue, results, downloads", () => {
  test("a signed-out visitor is asked to sign in with Google first", async ({ page }) => {
    await mockGateway(page, { signedIn: false });
    await goApp(page);
    await expect(page.locator("[data-testid=gate-signin]")).toBeVisible();
    await expect(page.locator("[data-testid=gate-signin]")).toContainText("Sign in to start");
    await expect(page.locator("[data-testid=privacy-short]")).toBeVisible();
  });

  test("signed in: three options, a heavy-traffic note on the live one, and a run goes through the queue to a result", async ({ page }) => {
    const errs = watchErrors(page);
    const gw = await mockGateway(page, { queueSteps: 2 });
    await goApp(page);
    await expect(page.locator("[data-testid=gate-choose]")).toBeVisible();
    await expect(page.locator("[data-testid=opt-live]")).toContainText("5 of 5 free runs left");
    await expect(page.locator("[data-testid=opt-live]")).toContainText("Heavy traffic");
    await expect(page.locator(".opt")).toHaveCount(3);
    await page.locator("[data-testid=opt-live]").click();
    await expect(page.locator("#gate")).toBeHidden();
    // nothing about servers to set up
    await expect(page.locator("[data-testid=connect]")).toHaveCount(0);
    await expect(page.locator("[data-testid=connbar]")).toContainText("Hosted");
    await expect(page.locator("#usage")).toContainText("5 free runs left");
    await page.locator("#lf .run").click();
    await expect(page.locator("[data-testid=phase]")).toBeVisible({ timeout: 30000 });
    await expect(page.locator("[data-testid=result]")).toBeVisible();
    await expect(page.locator("#usage")).toContainText("4 free runs left");
    // what was sent: no prompt, no personal details
    expect(gw.bodies).toHaveLength(1);
    expect(gw.bodies[0].include_prompt).toBeUndefined();
    expect(Object.keys(gw.bodies[0]).sort()).toEqual(expect.arrayContaining(["dataset", "perturbation"]));
    expect(errs).toEqual([]);
  });

  test("the queue position is shown while waiting", async ({ page }) => {
    await mockGateway(page, { queueSteps: 6 });
    await goApp(page);
    await page.locator("[data-testid=opt-live]").click();
    await page.locator("#lf .run").click();
    await expect(page.locator("#side")).toContainText(/in line|Waiting for a free model server/, { timeout: 20000 });
    await expect(page.locator("[data-queue]")).toContainText(/You are (next|number \d+) in line/, { timeout: 20000 });
  });

  test("after a run: a plain-language guide and downloads (CSV, JSON, copy)", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
    await mockGateway(page, { queueSteps: 0 });
    await goApp(page);
    await page.locator("[data-testid=opt-live]").click();
    await page.locator("#lf .run").click();
    await expect(page.locator("[data-testid=result]")).toBeVisible({ timeout: 30000 });
    await page.locator("summary", { hasText: "What this means" }).click();
    await expect(page.locator("[data-testid=meaning]")).toBeVisible();
    await expect(page.locator("[data-testid=meaning]")).toContainText(/prediction, not a measurement/i);
    await expect(page.locator("[data-testid=result]")).toContainText("not saved on our side");
    const [csv] = await Promise.all([page.waitForEvent("download"), page.locator("[data-dl=csv]").click()]);
    expect(csv.suggestedFilename()).toMatch(/^cellgemma-panobinostat.*\.csv$/);
    const text = fs.readFileSync(await csv.path(), "utf8");
    expect(text.split("\n")[0]).toMatch(/gene/i);
    expect(text).toContain("CDKN1A");
    const [json] = await Promise.all([page.waitForEvent("download"), page.locator("[data-dl=json]").click()]);
    expect(json.suggestedFilename()).toMatch(/\.json$/);
    const j = JSON.parse(fs.readFileSync(await json.path(), "utf8"));
    expect(JSON.stringify(j)).toContain("CDKN1A");
    expect(JSON.stringify(j)).not.toContain("test-token");
  });

  test("when the free runs are used up the person is told, and can switch way", async ({ page }) => {
    await mockGateway(page, { runsLeft: 0 });
    await goApp(page);
    await page.locator("[data-testid=opt-live]").click();
    await page.locator("#lf .run").click();
    await expect(page.locator("[data-testid=error]")).toBeVisible();
    await expect(page.locator("[data-testid=error]")).toContainText(/free runs/i);
    await expect(page.locator("#title")).not.toContainText("Asking the model");
    await page.locator("[data-testid=error] [data-change-mode]").click();
    await expect(page.locator("[data-testid=gate-choose]")).toBeVisible();
  });

  test("Sign out forgets the session and asks the person to sign in again", async ({ page }) => {
    await mockGateway(page);
    await goApp(page);
    await page.locator("[data-testid=opt-live]").click();
    await page.locator("#signout").click();
    await expect(page.locator("[data-testid=gate-signin]")).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("cellgemma.session"))).toBeNull();
  });

  test("nothing about the person is kept in the browser beyond the session token and a random device id", async ({ page }) => {
    await mockGateway(page);
    await goApp(page);
    await page.locator("[data-testid=opt-live]").click();
    const keys = await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)]);
    expect(keys[0].sort()).toEqual(["cellgemma.device"]);
    expect(keys[1].sort()).toEqual(["__seeded", "cellgemma.mode", "cellgemma.session"]);
  });

  test("when every model server is offline the person sees a calm message, not a setup guide", async ({ page }) => {
    await mockGateway(page, { online: 0 });
    await goApp(page);
    await page.locator("[data-testid=opt-live]").click();
    await expect(page.locator("#side")).toContainText(/offline|try again/i);
    await expect(page.locator("[data-testid=connect]")).toHaveCount(0);
  });

  test("only the gateway is contacted for runs", async ({ page }) => {
    const hosts = new Set(); page.on("request", (r) => { try { hosts.add(new URL(r.url()).host); } catch {} });
    await mockGateway(page, { queueSteps: 0 });
    await goApp(page);
    await page.locator("[data-testid=opt-live]").click();
    await page.locator("#lf .run").click();
    await expect(page.locator("[data-testid=result]")).toBeVisible({ timeout: 30000 });
    const outside = [...hosts].filter((h) => !/^(localhost:\d+|gw\.test)$/.test(h));
    expect(outside).toEqual([]);
  });
});
