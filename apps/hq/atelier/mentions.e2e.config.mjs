import { defineConfig } from "@playwright/test"
import { fileURLToPath } from "node:url"

// Frontend only: all API/stream traffic is mocked by the spec. This never
// connects to Atelier's live port, database, relay or Delta CLI.
export default defineConfig({
  testDir: ".",
  testMatch: "mentions.e2e.ts",
  workers: 1,
  use: { baseURL: "http://127.0.0.1:7422" },
  webServer: {
    command: "npm run atelier -- --mode live --port 7422",
    cwd: fileURLToPath(new URL("../../..", import.meta.url)),
    url: "http://127.0.0.1:7422",
    reuseExistingServer: false,
  },
})
