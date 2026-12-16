import { expect, test } from "@playwright/test"

// Demo with Delta unavailable (port 7393, HQ_DEMO_DELTA=down).

test("records stay usable and no Delta link or stream is offered", async ({ page }) => {
  const streams: string[] = []
  page.on("request", r => { if (r.url().includes("/events")) streams.push(r.url()) })
  await page.goto("/")
  await expect(page.getByText("Delta is unavailable. Records still work; links are hidden.")).toBeVisible()
  await page.getByRole("link", { name: "Review decision" }).click()
  await expect(page.getByText("Linked · Delta unavailable").first()).toBeVisible()
  await expect(page.getByRole("link", { name: /Open (manager )?in Delta/ })).toHaveCount(0)
  await expect(page.getByText("Seat model drafted.")).toBeVisible()
  expect(streams).toEqual([])
  await page.goto("/initiatives/new")
  await expect(page.getByRole("textbox", { name: "Manager Delta thread (optional)" })).toBeVisible() // typed ID fallback
})
