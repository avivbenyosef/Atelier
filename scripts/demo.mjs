// One command: build assets + the apps/hq binary, run explicit demo mode with a
// throwaway SQLite path. Usage: npm run demo   (HQ_ADDR overrides 127.0.0.1:7390)
// Demo shows deterministic fixtures, read-only and fully offline. HQ_DB is a
// throwaway path (demo ignores it, and it can never be your real database).
import { spawn, spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const addr = process.env.HQ_ADDR || "127.0.0.1:7390"
const dir = mkdtempSync(join(tmpdir(), "hq-demo-"))
const cleanup = () => rmSync(dir, { recursive: true, force: true })
const root = resolve(import.meta.dirname, "..")
const hq = join(root, "apps", "hq") // the binary serves ./dist from here
const run = (cmd, args, cwd = root) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", cwd })
  if (r.status !== 0) { cleanup(); process.exit(r.status ?? 1) }
}

run("npm", ["run", "build"])
const bin = join(dir, "hq")
run("go", ["build", "-o", bin, "."], hq)

const child = spawn(bin, [], {
  cwd: hq,
  stdio: "inherit",
  env: { ...process.env, HQ_MODE: "demo", HQ_ADDR: addr, HQ_DB: join(dir, "hq.sqlite") },
})
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig))
child.on("exit", code => { cleanup(); process.exit(code ?? 0) })
