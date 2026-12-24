import { defineConfig } from "@playwright/test";

// Run independently of development E2E. Use Playwright's ephemeral profiles
// and the browser-selected adapter for hardware candidates. Read the active
// WebGL renderer in each run since an enabled GPU flag guarantees no adapter.
export default defineConfig({
  testDir: ".",
  testMatch: "playtest-production.spec.ts",
  globalSetup: "./preview.ts",
  outputDir: "../playwright-report/playtest-production",
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: "http://127.0.0.1:14575",
    viewport: { width: 1440, height: 900 },
    browserName: "chromium",
    headless: true,
  },
  projects: [
    { name: "chromium", use: { channel: "chromium", launchOptions: { args: ["--enable-gpu"] } } },
    ...(process.platform === "win32"
      ? [{ name: "edge", use: { channel: "msedge", launchOptions: { args: ["--enable-gpu"] } } }]
      : []),
    { name: "swiftshader", use: {
      launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
    } },
  ],
});
