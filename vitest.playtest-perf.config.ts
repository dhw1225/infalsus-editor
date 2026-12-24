import { defineConfig } from "vitest/config";

// Run the long replays outside the jsdom unit suite. Wall time is diagnostic,
// algorithmic work and correctness are the repeatable regression checks.
export default defineConfig({
  test: {
    include: ["tests/playtest.perf.ts"],
    environment: "node",
    testTimeout: 60_000,
  },
});
