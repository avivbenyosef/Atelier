// Run a Go command over EVERY module in go.work. `./...` only covers one
// module, so this expands `go list -m` into one `<module>/...` pattern each.
// It first checks that every go.mod on disk is in the workspace (and that no
// root go.mod exists), so a forgotten `go work use` fails loudly.
// Usage: node scripts/go-modules.mjs <test|vet|build|list> [go flags...]
import { spawnSync } from "node:child_process"
import { readdirSync, existsSync } from "node:fs"
import { join, relative, resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")
const skip = new Set(["node_modules", "dist", ".git", ".delta", "test-results"])

function goModDirs(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory() && !skip.has(e.name)) goModDirs(join(dir, e.name), out)
    else if (e.isFile() && e.name === "go.mod") out.push(relative(root, dir) || ".")
  }
  return out
}

const sh = (args) => {
  const r = spawnSync("go", args, { cwd: root, encoding: "utf8" })
  if (r.status !== 0) { process.stderr.write(r.stderr); process.exit(r.status ?? 1) }
  return r.stdout.trim().split("\n").filter(Boolean)
}

const used = sh(["list", "-m", "-f", "{{.Dir}}"]).map((d) => relative(root, d) || ".").sort()
const onDisk = goModDirs(root).sort()
if (onDisk.includes(".")) { console.error("go-modules: a root go.mod is not allowed; use go.work"); process.exit(1) }
const missing = onDisk.filter((d) => !used.includes(d))
const dangling = used.filter((d) => !existsSync(join(root, d, "go.mod")))
if (missing.length || dangling.length) {
  console.error(`go-modules: go.work and go.mod files disagree. Missing from go.work: ${missing.join(", ") || "none"}. Dangling: ${dangling.join(", ") || "none"}. Run: go work use ./<dir>`)
  process.exit(1)
}

const [cmd, ...flags] = process.argv.slice(2)
const patterns = sh(["list", "-m"]).map((m) => `${m}/...`)
console.log(`go ${cmd} ${flags.join(" ")} over ${used.length} modules: ${used.join(" ")}`)
const r = spawnSync("go", [cmd, ...flags, ...patterns], { cwd: root, stdio: "inherit" })
process.exit(r.status ?? 1)
