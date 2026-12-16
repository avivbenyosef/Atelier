import { expect, test, type Page } from "@playwright/test"

// Offline demo project (port 7391): keyboard-first walk through the release test on demo fixtures. Demo stores
// are read-only, so writes answer "This is read-only demo data." and these
// checks prove the drafts survive; the inline-create success path is driven
// with a mocked Inertia response (see the last test).

const active = (page: Page) => page.evaluate(() => {
  const e = document.activeElement as HTMLElement | null
  return { id: e?.id ?? "", tag: e?.tagName ?? "", name: e?.getAttribute("aria-label") ?? e?.textContent?.trim().slice(0, 40) ?? "" }
})

async function tabUntil(page: Page, match: (a: Awaited<ReturnType<typeof active>>) => boolean, max = 30) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab")
    if (match(await active(page))) return i + 1
  }
  throw new Error("target never received focus by Tab")
}

test("Home: the primary action is the first stop and leads to the decision", async ({ page }) => {
  await page.goto("/")
  const stops = await tabUntil(page, a => a.name === "Review decision")
  expect(stops).toBeLessThanOrEqual(3) // skip link, brand, primary
  const ring = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)
  expect(ring).toBe("solid") // visible focus
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/initiatives\/init-subscriptions#dec-billing-start$/)
  await expect.poll(async () => (await active(page)).id).toBe("dec-billing-start")
  await expect(page.getByRole("heading", { name: "When does billing begin?" })).toBeVisible()
  await expect(page.getByText("Last checkpoint")).toBeVisible()
  await expect(page.getByText("Seat model drafted.")).toBeVisible()
  await expect(page.getByText("Saving here does not message Delta.")).toBeVisible()
})

test("Focus: an outcome that fails to save keeps the draft; Delta handoff is one link", async ({ page }) => {
  await page.goto("/initiatives/init-subscriptions#dec-billing-start")
  await expect.poll(async () => (await active(page)).id).toBe("dec-billing-start")
  await page.keyboard.press("Tab")
  expect((await active(page)).tag).toBe("TEXTAREA")
  await page.keyboard.type("Bill when the first invite is accepted.")
  await tabUntil(page, a => a.name === "Record outcome")
  await page.keyboard.press("Enter")
  await expect(page.getByText("This is read-only demo data.")).toBeVisible()
  await expect(page.getByRole("textbox", { name: "Outcome" })).toHaveValue("Bill when the first invite is accepted.")
  await expect(page.getByRole("link", { name: "Open manager in Delta" })).toHaveAttribute("href", "delta://thread/thread-manager-1")
  await expect(page.getByRole("link", { name: "Open manager in Delta" })).toHaveCount(1)
  await expect(page.getByText("Not linked to a Delta thread")).toHaveCount(1)
})

test("Focus: stream updates text in place and never moves focus; scoped to this page", async ({ page }) => {
  const streams: string[] = []
  page.on("request", r => { if (r.url().includes("/events")) streams.push(new URL(r.url()).pathname) })
  await page.goto("/")
  await page.waitForTimeout(300)
  expect(streams).toEqual([]) // Home opens no stream
  await page.goto("/initiatives/init-subscriptions")
  await page.getByRole("textbox", { name: "Outcome" }).focus()
  await page.keyboard.type("draft")
  await expect(page.getByTestId("stream-asg-sub-mgr")).toHaveText("Connected · activity seen")
  await expect(page.getByTestId("stream-asg-sub-eng")).toHaveText("Connected · activity seen")
  expect(await page.getByTestId(/^stream-/).count()).toBe(2) // the unlinked architect has none
  await expect(page.getByRole("textbox", { name: "Outcome" })).toBeFocused()
  await expect(page.getByRole("textbox", { name: "Outcome" })).toHaveValue("draft")
  expect(streams).toEqual(["/initiatives/init-subscriptions/events"])
  await expect(page.locator("body")).not.toContainText(/\d+%|online|idle|working/i)
})

test("Focus: offline shows a quiet note and keeps the records", async ({ page, context }) => {
  await page.goto("/initiatives/init-subscriptions")
  await context.setOffline(true)
  await page.evaluate(() => window.dispatchEvent(new Event("offline")))
  await expect(page.getByText(/You are offline/)).toBeVisible()
  await expect(page.getByText("Seat model drafted.")).toBeVisible()
  await context.setOffline(false)
  await page.evaluate(() => window.dispatchEvent(new Event("online")))
  await expect(page.getByText(/You are offline/)).toHaveCount(0)
})

test("Create: keyboard-only fill, inline panels, and a failed save keeps the whole draft", async ({ page }) => {
  await page.goto("/initiatives/new")
  await tabUntil(page, a => a.name === "Title" || a.tag === "INPUT")
  await page.keyboard.type("Team subscriptions")
  await page.keyboard.press("Tab")
  await page.keyboard.type("Teams buy and manage shared seats.")
  await page.keyboard.press("Tab") // Search projects
  await page.keyboard.press("Tab") // Billing
  await page.keyboard.press("Space")
  await page.keyboard.press("Tab") // Web
  await page.keyboard.press("Space")
  await expect(page.getByRole("checkbox", { name: "Billing" })).toBeChecked()
  await expect(page.getByRole("checkbox", { name: "Web" })).toBeChecked()

  // The Feature template is prefilled and editable.
  await expect(page.getByRole("radio", { name: "Maya (manager)" })).toBeChecked()
  await expect(page.getByRole("radio", { name: "Ari (architect)" })).toBeChecked()
  await expect(page.getByRole("radio", { name: "Eli (engineer)" })).toBeChecked()
  await page.getByRole("button", { name: "Remove architect role" }).focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("radio", { name: "Ari (architect)" })).toHaveCount(0)

  // Inline service: Enter saves the panel, never the parent form. Draft stays.
  await page.getByRole("button", { name: "Add a project" }).focus()
  await page.keyboard.press("Enter")
  await page.keyboard.press("Tab")
  await page.keyboard.type("Payments")
  await page.keyboard.press("Enter")
  await expect(page.getByText("This is read-only demo data.")).toBeVisible()
  await expect(page).toHaveURL(/\/initiatives\/new$/)
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Team subscriptions")
  await expect(page.getByRole("textbox", { name: "Project name" })).toHaveValue("Payments")
  await page.keyboard.press("Escape") // closes the panel
  await expect(page.getByRole("textbox", { name: "Project name" })).toHaveCount(0)

  // Optional thread link on the manager row.
  const manager = page.getByRole("combobox", { name: "Manager Delta thread (optional)" })
  await expect(manager.locator('optgroup[label="Billing"] option')).toHaveAttribute("value", "thread-manager-1")
  await manager.selectOption("thread-manager-1")
  await expect(page.getByRole("combobox", { name: "Engineer Delta thread (optional)" }).locator('option[value="thread-manager-1"]')).toBeDisabled()

  // Save fails (read-only demo); every part of the draft is still there.
  await page.getByRole("textbox", { name: "Title" }).focus()
  await page.keyboard.press("Enter")
  await expect(page.getByText("This is read-only demo data.").first()).toBeVisible()
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Team subscriptions")
  await expect(page.getByRole("textbox", { name: "Objective" })).toHaveValue("Teams buy and manage shared seats.")
  await expect(page.getByRole("checkbox", { name: "Billing" })).toBeChecked()
  await expect(page.getByRole("combobox", { name: "Manager Delta thread (optional)" })).toHaveValue("thread-manager-1")
  await expect(page.getByRole("radio", { name: "Ari (architect)" })).toHaveCount(0)
})

test("Create: a created agent or service is selected, focused and the draft is untouched", async ({ page }) => {
  await page.goto("/initiatives/new")
  await page.getByRole("textbox", { name: "Title" }).fill("Draft survives")
  const current = await page.evaluate(() => JSON.parse(document.querySelector('script[data-page="app"]')!.textContent!))
  const respond = (props: object, created: object) => (route: import("@playwright/test").Route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "X-Inertia": "true", Vary: "X-Inertia" },
      body: JSON.stringify({ ...current, props: { ...current.props, ...props }, flash: { created } }),
    })
  const nia = { id: "agent-nia", name: "Nia", role: "architect", instructions: "" }
  await page.route("**/agents", respond({ agents: [...current.props.agents, nia] }, { kind: "agent", id: "agent-nia" }))
  await page.route("**/services", respond({ services: [...current.props.services, { id: "svc-pay", name: "Payments", repository: null }] }, { kind: "service", id: "svc-pay" }))

  await page.getByRole("button", { name: "Create an agent" }).nth(1).click() // architect row
  await page.getByRole("textbox", { name: "Agent name" }).fill("Nia")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("radio", { name: "Nia (architect)" })).toBeChecked()
  await expect(page.getByRole("radio", { name: "Nia (architect)" })).toBeFocused()
  await expect(page.getByRole("textbox", { name: "Agent name" })).toHaveCount(0)

  await page.getByRole("button", { name: "Add a project" }).click()
  await page.getByRole("textbox", { name: "Project name" }).fill("Payments")
  await page.getByRole("button", { name: "Save project" }).click()
  await expect(page.getByRole("checkbox", { name: "Payments" })).toBeChecked()
  await expect(page.getByRole("checkbox", { name: "Payments" })).toBeFocused()
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Draft survives")
})

test("Reduced motion: no transitions run", async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce", baseURL })
  const page = await ctx.newPage()
  await page.goto("/")
  const dur = await page.getByRole("link", { name: "Review decision" }).evaluate(el => getComputedStyle(el).transitionDuration)
  expect(["0s", "0s, 0s"]).toContain(dur)
  await ctx.close()
})
