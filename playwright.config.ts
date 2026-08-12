import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  globalSetup: "./e2e/global-setup.ts",
  // SwiftShader cold starts can exceed Playwright's 5 s default after a long
  // single-worker suite even though the renderer initializes successfully.
  expect: { timeout: 15_000 },
  use: {
    baseURL: "http://127.0.0.1:1420",
    trace: "on-first-retry",
    viewport: { width: 1440, height: 900 },
  },
  projects: [{
    name: "chromium",
    use: {
      ...devices["Desktop Chrome"],
      // Keep the visual contract at the documented desktop reference size.
      // The device preset contains its own 1280x720 viewport, so this must
      // intentionally come after the spread.
      viewport: { width: 1440, height: 900 },
    },
  }],
});
