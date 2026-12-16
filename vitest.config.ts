import { defineConfig } from "vitest/config"

// Unit tests for every module's UI and the shell. Browser tests stay in
// Playwright (apps/hq/e2e/*.spec.ts).
export default defineConfig({
  test: {
    include: ["{apps,modules,packages}/**/*.test.{ts,tsx}"],
    exclude: ["**/node_modules/**"],
    environment: "node",
  },
})
