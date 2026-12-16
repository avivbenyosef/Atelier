import { expect, test } from "@playwright/test"

// Offline: demo fixtures only. Both pages render through Go + Inertia + React.

test("home leads with the open decision and opens the initiative", async ({ page }) => {
  await page.goto("/")
  await expect(page.getByTestId("mode-banner")).toHaveText("Demo data · read-only")
  const primary = page.getByRole("link", { name: "Review decision" })
  await expect(primary).toBeVisible()
  await primary.click()
  await expect(page).toHaveURL(/\/initiatives\/init-subscriptions#dec-billing-start$/)
  await expect(page.getByRole("heading", { name: "Team subscriptions" })).toBeVisible()
  await expect(page.getByText("Not linked to a Delta thread")).toBeVisible()
  await expect(page.getByRole("link", { name: "Open in Delta" }).first()).toBeVisible()
})

test("create page carries agent and service choices", async ({ page }) => {
  await page.goto("/initiatives/new")
  await expect(page.getByText("Maya (manager)")).toBeVisible()
  await expect(page.getByText("Billing")).toBeVisible()
})

test("the spike monitor is gone", async ({ page }) => {
  expect((await page.goto("/spike"))?.status()).toBe(404)
})
