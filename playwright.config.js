import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";
import { homedir } from "node:os";

// Playwright wants its own Chromium build. If that one is not installed, use any Chromium already in the cache.
const cached = [1255, 1243, 1234].map((r) => `${homedir()}/Library/Caches/ms-playwright/chromium-${r}/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`).find(existsSync);
const executablePath = process.env.PW_CHROMIUM || cached;
const launchOptions = {
  ...(executablePath ? { executablePath } : {}),
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
};

const PORT = Number(process.env.E2E_PORT || 4331);   // set it if something else already uses the port

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90000,
  expect: { timeout: 30000 },
  fullyParallel: false,
  workers: 2,
  retries: 0,
  reporter: [["list"]],
  outputDir: "test-results",
  use: { baseURL: `http://localhost:${PORT}`, trace: "off", screenshot: "off" },
  webServer: {
    command: `npx vite build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`, reuseExistingServer: !process.env.CI, timeout: 120000,
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, launchOptions }, testIgnore: /mobile\.spec\.js/ },
    { name: "mobile", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 }, launchOptions }, testMatch: /mobile\.spec\.js/ },
  ],
});
