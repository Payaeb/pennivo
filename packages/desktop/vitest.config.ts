import { defineConfig } from "vitest/config";

// Unit tests for main-process code that does not import Electron. The
// renderer and Electron wiring are covered by the Playwright specs in e2e/.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
