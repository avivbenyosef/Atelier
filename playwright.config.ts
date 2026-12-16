import { defineConfig } from "@playwright/test"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join, resolve } from "node:path"

// Offline browser suite (`npm test`). No real Delta is reachable: the fixture
// CLI is first on PATH and every database is a temporary file.
//   demo             demo fixtures, port 7391   (demo-journey, shell)
//   demo-delta-down  demo, Delta down, 7393     (demo-delta-down)
//   release          normal mode, real SQLite + fixture CLI, 7394 (release.spec.mjs
//                    starts, restarts and stops its own HQ process)
// The Go binary runs from apps/hq, where it finds dist/ (built by `npm run build`).
const fixtureCLI = resolve("packages/testkit/clifixture/bin")
const demoServer = (addr: string, extra: Record<string, string> = {}) => ({
  command: "go run .",
  cwd: "apps/hq",
  url: `http://${addr}`,
  reuseExistingServer: false,
  env: {
    HQ_MODE: "demo",
    HQ_ADDR: addr,
    HQ_DB: join(mkdtempSync(join(tmpdir(), "hq-e2e-")), "hq.sqlite"), // demo ignores it
    PATH: `${fixtureCLI}${delimiter}${process.env.PATH}`,
    ...extra,
  },
})

export default defineConfig({
  testDir: "apps/hq/e2e",
  testMatch: ["*.spec.ts", "*.spec.mjs"], // *.test.tsx belongs to vitest
  workers: 1,
  projects: [
    { name: "demo", testMatch: ["demo-journey.spec.ts", "shell.spec.ts"], use: { baseURL: "http://127.0.0.1:7391" } },
    { name: "demo-delta-down", testMatch: "demo-delta-down.spec.ts", use: { baseURL: "http://127.0.0.1:7393" } },
    { name: "release", testMatch: "release.spec.mjs", timeout: 120_000, use: { baseURL: "http://127.0.0.1:7394" } },
  ],
  webServer: [demoServer("127.0.0.1:7391"), demoServer("127.0.0.1:7393", { HQ_DEMO_DELTA: "down" })],
})
