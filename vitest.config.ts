import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "jsdom",
    globals: true,
    coverage: {
      reporter: ["text", "html"],
    },
  },
});
