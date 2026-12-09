// The Connect screen against real HTTP servers, so the browser's own cross-site rules (CORS, blocked ports) are what decide.
import { test, expect } from "@playwright/test";
import http from "node:http";
import { offlineApi, watchErrors, openApp, HEALTH, DATASETS, SOURCES } from "./helpers.js";

const servers = [];
function serve(handler) {
  return new Promise((resolve) => {
    const s = http.createServer(handler);
    s.listen(0, "127.0.0.1", () => { servers.push(s); resolve(`http://127.0.0.1:${s.address().port}`); });
  });
}
const json = (res, body, status = 200, extra = {}) => { res.writeHead(status, { "Content-Type": "application/json", ...extra }); res.end(JSON.stringify(body)); };
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization,content-type" };

// a stand-in for the CellGemma API: open, with a key, without CORS, or not CellGemma at all
const cellgemma = ({ cors = true, key = "", health = HEALTH } = {}) => (req, res) => {
  const h = cors ? CORS : {};
  if (req.method === "OPTIONS") { res.writeHead(204, h); return res.end(); }
  const path = req.url.split("?")[0];
  if (path === "/health") return json(res, { ...health, server: "cellgemma-api", auth_required: !!key, share: false }, 200, h);
  if (key && req.headers.authorization !== `Bearer ${key}`) return json(res, { detail: "This server needs an access key." }, 401, h);
  if (path === "/datasets") return json(res, DATASETS, 200, h);
  if (path === "/sources") return json(res, SOURCES, 200, h);
  return json(res, { detail: "not found" }, 404, h);
};

test.afterAll(async () => { await Promise.all(servers.map((s) => new Promise((r) => s.close(r)))); });

async function openConnect(page) {
  await offlineApi(page);
  await openApp(page);
  await expect(page.locator("[data-testid=connect]")).toBeVisible();
}
const connect = async (page, base, key = "") => {
  await page.locator("#cf input[name=base]").fill(base);
  if (key) await page.locator("#cf input[name=key]").fill(key);
  await page.locator("#cf button[type=submit]").click();
};
const verdict = (page) => page.locator("[data-testid=conn-result]");

test.describe("Connect your CellGemma", () => {
  test("shows the Connect screen with setup steps when nothing answers", async ({ page }) => {
    const errs = watchErrors(page);
    await openConnect(page);
    await expect(page.locator("[data-testid=connect] h3").first()).toHaveText("Connect your CellGemma");
    await expect(page.locator("#side [role=alert]").first()).toContainText("not reachable");
    await expect(page.locator("[data-path]")).toHaveCount(3);
    await expect(page.locator("[data-testid=setup] pre").first()).toContainText("start.sh");
    expect(errs).toEqual([]);
  });

  test("connects to a real server, remembers it, and the form appears", async ({ page }) => {
    const url = await serve(cellgemma());
    await openConnect(page);
    await connect(page, url);
    await expect(page.locator("#lf select[name=dataset]")).toHaveValue("tahoe");
    await expect(page.locator("[data-testid=connbar]")).toContainText(url);
    await expect(page.locator("#status")).toContainText("Live model");
    expect(await page.evaluate(() => localStorage.getItem("cellgemma.api"))).toBe(url);
  });

  test("after a reload the saved server is used without asking again", async ({ page }) => {
    const url = await serve(cellgemma());
    await openConnect(page);
    await connect(page, url);
    await expect(page.locator("#lf")).toBeVisible();
    await page.unroute("**/api/**");
    await offlineApi(page);                       // the built-in connection stays dead; only the saved address works
    await page.reload();
    await page.waitForSelector("#side h2");
    await expect(page.locator("#status")).toContainText("Live model");
    await expect(page.locator("#lf")).toBeVisible();
    await expect(page.locator("[data-testid=connbar]")).toContainText(url);
  });

  test("a server that forbids this site is told apart from one that is off (CORS)", async ({ page }) => {
    const url = await serve(cellgemma({ cors: false }));
    await openConnect(page);
    await connect(page, url);
    await expect(verdict(page)).toHaveAttribute("data-code", "cors");
    await expect(verdict(page)).toContainText("CELLGEMMA_CORS");
    await expect(page.locator("#lf")).toHaveCount(0);
  });

  test("an address with nothing behind it says nobody answered", async ({ page }) => {
    const dead = await serve(cellgemma());
    const port = new URL(dead).port;
    await servers.pop().close();                   // free the port, so nothing listens there
    await openConnect(page);
    await connect(page, `http://127.0.0.1:${port}`);
    await expect(verdict(page)).toHaveAttribute("data-code", "offline");
    await expect(verdict(page)).toContainText("Nothing answered");
  });

  test("a web server that is not CellGemma is recognised", async ({ page }) => {
    const url = await serve((req, res) => { res.writeHead(200, { "Content-Type": "text/html", ...CORS }); res.end("<html>hello</html>"); });
    await openConnect(page);
    await connect(page, url);
    await expect(verdict(page)).toHaveAttribute("data-code", "wrong");
  });

  test("a server that needs a key: first asks for it, then refuses a wrong one, then accepts the right one", async ({ page }) => {
    const url = await serve(cellgemma({ key: "good-key" }));
    await openConnect(page);
    await connect(page, url);
    await expect(verdict(page)).toHaveAttribute("data-code", "needkey");
    await connect(page, url, "wrong");
    await expect(verdict(page)).toHaveAttribute("data-code", "wrongkey");
    await connect(page, url, "good-key");
    await expect(page.locator("#lf")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("cellgemma.key"))).toBe("good-key");
  });

  test("a model that is still loading is said to be loading, not broken", async ({ page }) => {
    const url = await serve(cellgemma({ health: { ...HEALTH, ok: false, loading: true } }));
    await openConnect(page);
    await connect(page, url);
    await expect(verdict(page)).toHaveAttribute("data-code", "loading");
  });

  test("a model that failed to load shows the server's reason", async ({ page }) => {
    const url = await serve(cellgemma({ health: { ...HEALTH, ok: false, error: "OutOfMemoryError: CUDA out of memory" } }));
    await openConnect(page);
    await connect(page, url);
    await expect(verdict(page)).toHaveAttribute("data-code", "failed");
    await expect(verdict(page)).toContainText("CUDA out of memory");
  });

  test("typing nothing, or nonsense, gets a clear message and no request", async ({ page }) => {
    await openConnect(page);
    await page.locator("#cf button[type=submit]").click();
    await expect(verdict(page)).toHaveAttribute("data-code", "empty");
    await connect(page, "ftp://nope");
    await expect(verdict(page)).toHaveAttribute("data-code", "bad");
  });

  test("Make a key fills the box and the cloud commands", async ({ page }) => {
    await openConnect(page);
    await page.locator("[data-path=cloud]").click();
    await page.locator("[data-makekey]").click();
    const key = await page.locator("#cf input[name=key]").inputValue();
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    await expect(page.locator("[data-testid=setup]")).toContainText(`CELLGEMMA_API_KEY=${key}`);
    await expect(page.locator("[data-testid=setup]")).toContainText(`CELLGEMMA_CORS=${new URL(page.url()).origin}`);
  });

  test("Forget removes the saved server", async ({ page }) => {
    const url = await serve(cellgemma());
    await openConnect(page);
    await connect(page, url);
    await expect(page.locator("#lf")).toBeVisible();
    await page.locator("[data-change-server]").click();
    await page.locator("[data-forget]").click();
    expect(await page.evaluate(() => localStorage.getItem("cellgemma.api"))).toBeNull();
    await expect(page.locator("#cf input[name=base]")).toHaveValue("");
  });

  test("?api= still points the page at a server", async ({ page }) => {
    const url = await serve(cellgemma());
    await openApp(page, `&api=${encodeURIComponent(url)}`);
    await expect(page.locator("#lf select[name=dataset]")).toHaveValue("tahoe");
    await expect(page.locator("[data-testid=connbar]")).toContainText(url);
  });
});
