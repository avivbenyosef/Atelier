import { expect, test } from "@playwright/test"
import { execFileSync, spawn } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join, resolve } from "node:path"

// The MVP release test, in normal mode: real SQLite file (temporary), the real
// Delta adapter driving the fixture CLI, the real binary restarted three times. No
// fixture stores, no real Delta, nothing sent anywhere.
//
// HQ restarts: (1) with the fixture CLI, (2) with NO delta on PATH (offline),
// (3) with the CLI again. Records must survive all of them.

const addr = "127.0.0.1:7394"
const url = `http://${addr}`
const root = resolve(import.meta.dirname, "../../..")
const hqDir = join(root, "apps", "hq")
const fixtureCLI = join(root, "packages", "testkit", "clifixture", "bin")
const CANARY = "FIXTURE-CANARY-DO-NOT-FORWARD"
const MANAGER = "fixture-thread-manager"
const ENGINEER = "fixture-thread-engineer"

let work, bin, db
let hq = null
let logs = ""

async function start(withCLI) {
  const startOffset = logs.length
  const emptyBin = join(work, "empty-path") // exists, holds no `delta`
  hq = spawn(bin, [], {
    cwd: hqDir,
    env: {
      ...process.env,
      HQ_MODE: "normal",
      HQ_ADDR: addr,
      HQ_DB: db,
      PATH: withCLI ? `${fixtureCLI}${delimiter}${process.env.PATH}` : emptyBin,
    },
  })
  hq.stdout?.on("data", d => (logs += d))
  hq.stderr?.on("data", d => (logs += d))
  for (let i = 0; i < 100; i++) {
    // Never drive another HQ instance that happens to own the test port.
    if (hq.exitCode !== null || hq.signalCode !== null) break
    if (logs.includes(`${url} (normal mode)`, startOffset) && (await fetch(url)).ok) return
    await new Promise(r => setTimeout(r, 100))
  }
  throw new Error(`HQ did not start:\n${logs}`)
}

async function stop() {
  const p = hq
  hq = null
  if (!p || p.exitCode !== null) return
  const exited = new Promise(r => p.once("exit", r))
  p.kill("SIGTERM")
  await exited
}

test.describe.configure({ mode: "serial" })

test.beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "hq-release-"))
  execFileSync("mkdir", [join(work, "empty-path")])
  bin = join(work, "hq")
  db = join(work, "data", "hq.sqlite")
  execFileSync("go", ["build", "-o", bin, "."], { cwd: hqDir, stdio: "inherit" })
})
test.afterAll(async () => {
  await stop()
  rmSync(work, { recursive: true, force: true })
})

async function createInline(page, kind, name, rowIndex = 0) {
  if (kind === "service") {
    await page.getByRole("button", { name: "Add a project" }).click()
    await page.getByRole("textbox", { name: "Project name" }).fill(name)
    await page.getByRole("button", { name: "Save project" }).click()
    await expect(page.getByRole("checkbox", { name: name })).toBeChecked()
  } else {
    await page.getByRole("button", { name: "Create an agent" }).nth(rowIndex).click()
    await page.getByRole("textbox", { name: "Agent name" }).fill(name)
    await page.getByRole("textbox", { name: "Agent name" }).press("Enter")
  }
}

test("1 · create Team subscriptions inline on an empty database, with a manager thread", async ({ page }) => {
  await start(true)
  await page.goto("/")
  await expect(page.getByTestId("mode-banner")).toHaveCount(0) // normal mode: no demo banner
  await expect(page.getByRole("link", { name: "Create initiative" }).first()).toBeVisible()

  await page.goto("/initiatives/new")
  await page.getByRole("textbox", { name: "Title" }).fill("Team subscriptions")
  await page.getByRole("textbox", { name: "Objective" }).fill("Teams buy and manage shared seats.")
  const search = page.getByRole("searchbox", { name: "Search projects" })
  await search.fill("bill")
  await page.getByRole("checkbox", { name: "Billing" }).click()
  await expect(page.getByRole("combobox", { name: "Manager Delta thread (optional)" }).locator("option").nth(1)).toHaveAttribute("value", MANAGER)
  await search.clear()
  await createInline(page, "service", "Web")
  await createInline(page, "agent", "Maya", 0)
  await expect(page.getByRole("radio", { name: "Maya (manager)" })).toBeChecked()
  await createInline(page, "agent", "Ari", 1)
  await expect(page.getByRole("radio", { name: "Ari (architect)" })).toBeChecked()
  await createInline(page, "agent", "Eli", 2)
  await expect(page.getByRole("radio", { name: "Eli (engineer)" })).toBeChecked()
  // the draft survived every inline creation
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Team subscriptions")
  await expect(page.getByRole("checkbox", { name: "Billing" })).toBeChecked()

  // discovered threads come from the (fixture) CLI through the real adapter
  await page.getByRole("combobox", { name: "Manager Delta thread (optional)" }).selectOption(MANAGER)
  await page.getByRole("button", { name: "Create initiative" }).click()

  await expect(page).toHaveURL(/\/initiatives\/[^/]+$/)
  await expect(page.getByRole("heading", { name: "Team subscriptions", level: 1 })).toBeVisible()
  await expect(page.getByRole("link", { name: "Open manager in Delta" })).toHaveAttribute("href", `delta://thread/${MANAGER}`)
  await expect(page.getByText("Not linked to a Delta thread")).toHaveCount(2) // architect, engineer
})

test("2 · link a specialist; activity shows under its own assignment; no transcript leaves", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("link", { name: "Team subscriptions" }).first().click()
  await page.getByRole("button", { name: "Link a thread to engineer" }).click()
  await expect(page.locator('optgroup[label="Billing"] option')).toBeDisabled()
  await page.getByRole("combobox", { name: "Delta thread" }).selectOption(ENGINEER)
  await page.getByRole("button", { name: "Link", exact: true }).click()
  await expect(page.getByText("Not linked to a Delta thread")).toHaveCount(1)

  const streams = page.getByTestId(/^stream-/)
  await expect(streams).toHaveCount(2) // manager + engineer, not the unlinked architect
  for (const s of await streams.all()) await expect(s).toHaveText("Connected · includes history")

  // The raw SSE bytes: only assignmentId/connection/activity, never the canary.
  const sse = await page.evaluate(async () => {
    const ctl = new AbortController()
    const res = await fetch(location.pathname + "/events", { signal: ctl.signal })
    const reader = res.body.getReader()
    let text = ""
    const until = Date.now() + 1500
    while (Date.now() < until) {
      const r = await Promise.race([reader.read(), new Promise(r => setTimeout(() => r(null), 400))])
      if (r === null || r.done) break
      text += new TextDecoder().decode(r.value)
    }
    ctl.abort()
    return text
  })
  const events = [...sse.matchAll(/^data: (.*)$/gm)].map(m => JSON.parse(m[1]))
  expect(events.length).toBeGreaterThan(0)
  for (const e of events) expect(Object.keys(e).sort()).toEqual(["activity", "assignmentId", "connection"])
  expect(sse).not.toContain(CANARY)
  expect(await page.content()).not.toContain(CANARY)

  // Browsers cannot choose a target: the events URL takes no thread input, and
  // a cross-site style request is refused.
  const refused = await page.request.get(page.url() + "/events", { headers: { "Sec-Fetch-Site": "cross-site" } })
  expect(refused.status()).toBe(403)

  // Replacing a thread on an assignment reconnects: the stream is keyed by
  // assignment AND thread, so the old watcher is closed and a new one opened.
  const opened = []
  page.on("request", r => { if (r.url().endsWith("/events")) opened.push(r.url()) })
  await page.getByRole("button", { name: "Unlink engineer thread" }).click()
  await expect(page.getByTestId(/^stream-/)).toHaveCount(1)
  await page.getByRole("button", { name: "Link a thread to engineer" }).click()
  await page.getByRole("combobox", { name: "Delta thread" }).selectOption(ENGINEER)
  await page.getByRole("button", { name: "Link", exact: true }).click()
  await expect(page.getByTestId(/^stream-/)).toHaveCount(2)
  expect(opened.length).toBeGreaterThanOrEqual(2) // one reconnect per change of link
  for (const s of await page.getByTestId(/^stream-/).all()) await expect(s).toHaveText("Connected · includes history")
})

test("3 · raise the billing decision; Home leads with Review decision; checkpoint saved", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("link", { name: "Team subscriptions" }).first().click()
  await page.getByRole("button", { name: "Raise a decision" }).click()
  await page.getByRole("textbox", { name: "Question" }).fill("When does billing begin?")
  await page.getByRole("textbox", { name: "Your recommendation" }).fill("Bill when the first invite is accepted.")
  await page.getByRole("combobox", { name: "Affected project (optional)" }).selectOption({ label: "Billing" })
  await page.getByRole("button", { name: "Record decision" }).click()
  await expect(page.getByRole("heading", { name: "When does billing begin?" })).toBeVisible()

  await page.getByRole("button", { name: "Update checkpoint and next action" }).click()
  await page.getByRole("textbox", { name: "Last checkpoint" }).fill("Seat model drafted.")
  await page.getByRole("textbox", { name: "Next action" }).fill("Settle when billing begins.")
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect(page.getByText("Seat model drafted.")).toBeVisible()

  await page.goto("/initiatives/new") // navigate away
  await page.goto("/")
  await expect(page.getByRole("link", { name: "Review decision" })).toBeVisible()
})

test("4 · restart HQ: same decision and checkpoint; record the outcome; next action changes", async ({ page }) => {
  await stop()
  await start(true)
  await page.goto("/")
  const review = page.getByRole("link", { name: "Review decision" })
  await expect(review).toBeVisible()
  await review.click()
  await expect(page.getByRole("heading", { name: "When does billing begin?" })).toBeVisible()
  await expect(page.getByText("Seat model drafted.")).toBeVisible()
  await expect(page.getByText("Affects Billing")).toBeVisible()
  await expect(page.getByRole("link", { name: "Open manager in Delta" })).toHaveAttribute("href", `delta://thread/${MANAGER}`)
  await expect(page.getByText("Saving here does not message Delta.")).toBeVisible()

  const requests = []
  page.on("request", r => { if (r.url().startsWith(url)) requests.push(r.method() + " " + new URL(r.url()).pathname) })
  await page.getByRole("textbox", { name: "Outcome" }).fill("Bill when the first invite is accepted.")
  await page.getByRole("button", { name: "Record outcome" }).click()
  await expect(page.getByText("Outcome: Bill when the first invite is accepted.")).toBeVisible()
  await expect(page.getByRole("heading", { name: "When does billing begin?", level: 2 })).toHaveCount(0) // no longer waiting

  await page.getByRole("button", { name: "Update checkpoint and next action" }).click()
  await page.getByRole("textbox", { name: "Next action" }).fill("Build invite-based seat billing.")
  await page.getByRole("button", { name: "Save", exact: true }).click()

  await page.goto("/")
  await expect(page.getByRole("link", { name: "Review decision" })).toHaveCount(0)
  await expect(page.getByRole("link", { name: /Resume/ }).first()).toBeVisible()
  await expect(page.getByRole("region", { name: "Next action" }).getByText("Build invite-based seat billing.")).toBeVisible()
})

test("5 · HQ with Delta missing: records stay usable, manual thread IDs are validated, delivery works", async ({ page }) => {
  await stop()
  await start(false) // no `delta` on PATH at all
  await page.goto("/")
  await expect(page.getByText("Delta is unavailable. Records still work; links are hidden.")).toBeVisible()
  await page.getByRole("link", { name: /Resume/ }).first().click()
  await expect(page.getByText("Seat model drafted.")).toBeVisible()
  await expect(page.getByText("Linked · Delta unavailable")).toHaveCount(2)
  await expect(page.getByRole("link", { name: /Open (manager )?in Delta/ })).toHaveCount(0)
  await expect(page.getByTestId(/^stream-/)).toHaveCount(0)

  // Manual selection with validation: a flag-shaped ID is refused, a good one is kept.
  await page.getByRole("button", { name: "Link a thread to architect" }).click()
  const box = page.getByRole("textbox", { name: "Delta thread" })
  await box.fill("--help")
  await page.getByRole("button", { name: "Link", exact: true }).click()
  await expect(page.getByText(/Thread ID must be/)).toBeVisible()
  await expect(page.getByText("Not linked to a Delta thread")).toHaveCount(1)
  await box.fill("manual-architect-1")
  await page.getByRole("button", { name: "Link", exact: true }).click()
  await expect(page.getByText("Not linked to a Delta thread")).toHaveCount(0)

  await page.getByRole("button", { name: "Mark delivered" }).click()
  await page.getByRole("button", { name: "Confirm delivery" }).click()
  await expect(page.getByText(/^Delivered /).first()).toBeVisible()
  await page.goto("/")
  await expect(page.getByRole("link", { name: "Create initiative" }).first()).toBeVisible() // nothing left to resume
  await expect(page.getByRole("heading", { name: "Delivered" })).toBeVisible()
})

test("6 · back online: delivered history is intact; a second initiative reuses the engineer and service", async ({ page }) => {
  await stop()
  await start(true)
  await page.goto("/")
  await page.getByRole("link", { name: "Team subscriptions" }).first().click()
  await expect(page.getByText("Outcome: Bill when the first invite is accepted.")).toBeVisible()
  await expect(page.getByText("Recorded in HQ")).toBeVisible()
  await expect(page.getByRole("button", { name: "Mark delivered" })).toHaveCount(0)

  await page.goto("/initiatives/new")
  // existing agents and services are offered, nothing is re-created
  await expect(page.getByRole("radio", { name: "Eli (engineer)" })).toBeChecked()
  await expect(page.getByRole("radio", { name: "Maya (manager)" })).toBeChecked()
  await page.getByRole("textbox", { name: "Title" }).fill("Seat invoices")
  await page.getByRole("textbox", { name: "Objective" }).fill("Invoices list each seat.")
  await page.getByRole("checkbox", { name: "Billing" }).check()
  // thread links are not copied: every picker starts empty
  for (const role of ["Manager", "Architect", "Engineer"]) {
    await expect(page.getByRole("combobox", { name: `${role} Delta thread (optional)` })).toHaveValue("")
  }
  await page.getByRole("button", { name: "Create initiative" }).click()
  await expect(page.getByRole("heading", { name: "Seat invoices", level: 1 })).toBeVisible()
  await expect(page.getByText("Not linked to a Delta thread")).toHaveCount(3)
  await expect(page.getByText("Eli", { exact: true })).toBeVisible()
  await expect(page.getByText("Billing", { exact: true })).toBeVisible()

  // the earlier initiative still has its own links
  await page.goto("/")
  await page.getByRole("link", { name: "Team subscriptions" }).first().click()
  await expect(page.getByTestId(/^stream-/)).toHaveCount(3) // manager, engineer, manual architect link
})

test("7 · cancel then delete a delivered initiative without losing the other", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("link", { name: "Team subscriptions" }).first().click()
  const remove = page.getByRole("button", { name: "Delete initiative" })
  await remove.click()
  const dialog = page.getByRole("dialog", { name: /Team subscriptions/ })
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(dialog).not.toBeVisible()
  await remove.click()
  await dialog.getByRole("button", { name: "Delete permanently" }).click()
  await expect(page).toHaveURL(url + "/")
  await page.reload()
  await expect(page.getByText("Team subscriptions")).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Seat invoices" }).first()).toBeVisible()
})

test("8 · logs hold no conversation content", async () => {
  expect(logs).not.toContain(CANARY)
  await stop()
  expect(logs).not.toContain(CANARY)
})
