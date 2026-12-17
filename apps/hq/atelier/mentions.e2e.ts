import { expect, test, type Page } from "@playwright/test"
import type { Mention } from "./mentions"
import type { Message } from "./workspace"

const agent = { id: "agt_qa", name: "QA", role: "Review", personal: false, instructions: "Review changes.", version: 1, template: "template" }
const threads = [{ id: "root", title: "Review work" }, { id: "session", title: "Regression run" }]
const choices: Mention[] = [
  { id: "root", label: "Review work", kind: "thread" },
  { id: "session", label: "Regression run", kind: "session" },
  { id: "child", label: "Child notes", kind: "subthread" },
  { id: "helper", label: "Child QA helper", kind: "subagent" },
  { id: "agt_qa", label: "QA", kind: "agent" },
]

async function fixture(page: Page, unavailable = false) {
  const sent: string[] = []
  await page.addInitScript(() => {
    // Replacing EventSource keeps the browser disconnected from any relay.
    window.EventSource = class {
      onmessage?: (event: MessageEvent) => void
      constructor() {
        window.addEventListener("fixture-stream", this.receive)
        queueMicrotask(() => this.receive(new CustomEvent("fixture-stream", { detail: [
          { id: "reply", kind: "agent_message", author: "Reviewer", text: "The build is ready.", open: false },
        ] })))
      }
      receive = (event: Event) => this.onmessage?.(new MessageEvent("message", {
        data: JSON.stringify({ messages: (event as CustomEvent).detail, running: false }),
      }))
      close() { window.removeEventListener("fixture-stream", this.receive) }
    } as unknown as typeof EventSource
  })
  await page.route("**/api/**", async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === "/api/threads" && request.method() === "GET") {
      return route.fulfill({ json: { scope: "test-scope", threads, agents: [agent], sessions: [
        { threadId: "session", agentId: agent.id, title: "Regression run", version: 1 },
      ], models: [] } })
    }
    if (path === "/api/mentions") {
      expect(request.headers()["x-atelier"]).toBe("test-scope")
      return unavailable ? route.fulfill({ status: 503 }) : route.fulfill({ json: { choices } })
    }
    if (path === "/api/projects" || path === "/api/agents/agt_qa/history") return route.fulfill({ json: [] })
    if (path === "/api/threads/root" && request.method() === "POST") {
      const text = request.postData() ?? ""
      sent.push(text)
      await route.fulfill({ status: 204 })
      return page.evaluate<void, Message>(message => {
        window.dispatchEvent(new CustomEvent("fixture-stream", { detail: [message] }))
      }, { id: "echo", author: "Atelier", kind: "cross_agent_message", open: false, text })
    }
    // Never let a new endpoint silently reach the server.
    return route.abort()
  })
  await page.goto("/")
  return sent
}

test("archives a session only after confirmation and restores the draft", async ({ page }) => {
  const sent = await fixture(page)
  const actions: boolean[] = []
  await page.route("**/api/threads/session/archive", route => {
    const request = route.request()
    expect(request.method()).toBe("POST")
    expect(request.headers()["x-atelier"]).toBe("test-scope")
    actions.push(request.postDataJSON().archived)
    return route.fulfill({ status: actions.length === 1 ? 502 : 204 })
  })
  const session = page.getByRole("button", { name: /^Regression run/ })
  const archive = page.getByRole("button", { name: "Archive Regression run" })
  await session.click()
  await page.getByLabel("Follow-up").fill("keep this draft")
  await archive.click()
  await expect(page.getByRole("alert")).toContainText("Change not confirmed")
  await expect(session).toBeVisible()
  await archive.click()
  await expect(session).toHaveCount(0)
  await expect(page.getByLabel("Follow-up")).toHaveCount(0)
  await page.getByText("Archived sessions · 1").click()
  await page.getByRole("button", { name: "Restore Regression run" }).click()
  await expect(session).toHaveAttribute("aria-current", "page")
  await expect(page.getByLabel("Follow-up")).toHaveValue("keep this draft")
  expect(actions).toEqual([true, true, false])
  expect(sent).toEqual([])
})

test("Escape closes the mobile drawer after focus leaves its controls", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await fixture(page)
  const menu = page.getByRole("button", { name: "Conversations", exact: true })
  await menu.click()
  const drawer = page.locator("#live-sidebar")
  await drawer.getByRole("heading", { name: "Agents", exact: true }).click()
  await page.keyboard.press("Escape")
  await expect(drawer).toHaveAttribute("inert", "")
  await expect(menu).toBeFocused()
})

test("review opens without approving on double-click, and Edit keeps the proposed identity", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await fixture(page)
  let writes = 0
  await page.route("**/api/agents", route => {
    writes++
    return route.fulfill({ status: 400, json: { error: "Unexpected approval" } })
  })
  await page.getByRole("button", { name: "Conversations", exact: true }).click()
  const drawer = page.locator("#live-sidebar")
  await expect.poll(async () => Math.abs((await drawer.boundingBox())?.x ?? Infinity)).toBeLessThan(.5)
  await page.getByRole("button", { name: "New agent", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "New agent", exact: true })
  const name = dialog.getByRole("textbox", { name: "Name", exact: true })
  await name.fill("Test agent")
  await dialog.getByRole("textbox", { name: "Role", exact: true }).fill("Review")
  await dialog.getByRole("textbox", { name: "AGENT.md", exact: true }).fill("Review changes.")
  await dialog.getByRole("button", { name: "Review identity" }).dblclick({ delay: 60 })
  await expect(dialog.getByRole("heading", { name: /^Approve personal identity/ })).toBeVisible()
  await dialog.getByRole("button", { name: "Edit", exact: true }).press("Enter")
  await expect(name).toHaveValue("Test agent")
  expect(writes).toBe(0)
})

test("inserts references at the caret in both new composers and restores drafts", async ({ page }) => {
  const sent = await fixture(page)
  await page.getByRole("button", { name: /New conversation/ }).click()
  const dialog = page.getByRole("dialog")
  const composer = dialog.getByRole("textbox", { name: "First message · optional" })
  await composer.fill("Check @child, later")
  await composer.press("Home")
  for (let i = 0; i < 12; i++) await composer.press("ArrowRight")
  await expect(dialog.getByRole("option")).toHaveCount(2)
  await composer.press("ArrowDown")
  await composer.press("Enter")
  await expect(composer).toHaveValue("Check [Child QA helper](delta://thread/helper), later")
  await expect(composer).toBeFocused()
  await composer.press("End")
  await dialog.getByRole("button", { name: "Insert @ reference" }).click()
  await composer.pressSequentially("regression")
  await dialog.getByRole("option", { name: /Regression run/ }).click()
  await expect(composer).toHaveValue(/later \[Regression run\]\(delta:\/\/thread\/session\) /)
  const saved = await composer.inputValue()
  await dialog.getByRole("button", { name: "Close", exact: true }).click()
  await page.getByRole("button", { name: /New conversation/ }).click()
  await expect(composer).toHaveValue(saved)
  await dialog.getByRole("button", { name: "Close", exact: true }).click()
  await page.getByRole("button", { name: "New session with QA" }).click()
  const first = page.getByRole("textbox", { name: "First message", exact: true })
  await first.fill("Reference @QA")
  await page.getByRole("option", { name: "QA Atelier agent profile" }).click()
  await expect(first).toHaveValue("Reference [QA](#atelier-agent/agt_qa) ")
  await page.getByRole("button", { name: "Cancel", exact: true }).click()
  await page.getByRole("button", { name: "New session with QA" }).click()
  await expect(first).toHaveValue("Reference [QA](#atelier-agent/agt_qa) ")
  expect(sent).toEqual([])
})

test("keeps quote, draft and reference navigation through the follow-up relay echo", async ({ page }) => {
  const sent = await fixture(page)
  await page.getByRole("button", { name: /Review work/ }).click()
  const thread = page.getByRole("region", { name: "Messages" })
  const passage = thread.getByText("The build is ready.")
  await passage.click()
  await passage.evaluate(el => window.getSelection()?.selectAllChildren(el))
  await page.keyboard.type("@QA")
  const followUp = page.getByRole("textbox", { name: "Follow-up" })
  await expect(page.getByRole("group", { name: "Replying to" })).toContainText("The build is ready.")
  await expect(page.getByRole("option", { name: "QA Atelier agent profile" })).toBeVisible()
  await followUp.press("Escape")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await expect(page.getByRole("group", { name: "Replying to" })).toBeVisible()
  await followUp.press("Backspace")
  await page.getByRole("option", { name: "QA Atelier agent profile" }).click()
  await followUp.pressSequentially("and @child")
  await page.getByRole("option", { name: "Child notes Delta subthread" }).click()
  await page.reload()
  await expect(followUp).toHaveValue("[QA](#atelier-agent/agt_qa) and [Child notes](delta://thread/child) ")
  expect(sent).toEqual([])
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect(thread.getByRole("link", { name: "Child notes" })).toHaveAttribute("href", "delta://thread/child")
  await thread.getByRole("button", { name: "QA", exact: true }).press("Enter")
  await expect(page.getByRole("dialog")).toBeVisible()
  expect(sent).toEqual(["> Reviewer:\n> The build is ready.\n\n[QA](#atelier-agent/agt_qa) and [Child notes](delta://thread/child) "])
})

test("keeps unsupported lookups and literal at-signs editable", async ({ page }) => {
  const sent = await fixture(page, true)
  await page.getByRole("button", { name: /Review work/ }).click()
  const followUp = page.getByRole("textbox", { name: "Follow-up" })
  await followUp.fill("person@example.test")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await followUp.pressSequentially(" @unknown")
  await expect(page.getByText("References unavailable. You can still send text.")).toBeVisible()
  await followUp.press("Enter")
  await expect(followUp).toHaveValue("person@example.test @unknown\n")
  expect(sent).toEqual([])
})

test("keeps the selected suggestion inside the visible composer on narrow screens", async ({ page }) => {
  await fixture(page)
  await page.getByRole("button", { name: /Review work/ }).click()
  await page.setViewportSize({ width: 390, height: 740 })
  const field = page.getByRole("textbox", { name: "Follow-up" })
  await field.fill("@")
  const first = page.getByRole("option").first()
  await expect(first).toBeInViewport({ ratio: 0.95 })
  await first.click({ timeout: 2000 })
  await expect(field).toHaveValue("[Review work](delta://thread/root) ")
})

test("distinguishes a delivered message without a turn from a rejection", async ({ page }) => {
  await page.clock.install()
  const sent = await fixture(page)
  await page.getByRole("button", { name: /^Regression run/ }).click()
  await expect(page.getByText("The build is ready.")).toBeVisible()
  const emit = (awaitingTurn: boolean) => page.evaluate(waiting => {
    window.dispatchEvent(new CustomEvent("fixture-stream", { detail: [
      { id: "echo", kind: "cross_agent_message", author: "Atelier", text: "Hello", open: false, awaitingTurn: waiting },
    ] }))
  }, awaitingTurn)
  await emit(true)
  await expect(page.getByText(/Delivered · Waiting/)).toBeVisible()
  await page.clock.fastForward(11000)
  await expect(page.getByText(/QA hasn’t started a turn/)).toBeVisible()
  await expect(page.getByText("Open this session in Delta ↗")).toHaveAttribute("href", "delta://thread/session")
  await emit(false)
  await expect(page.getByText(/hasn’t started a turn/)).toHaveCount(0)
  expect(sent).toEqual([])
})

test("retries a rejected first message only on explicit request in the same session", async ({ page }) => {
  await fixture(page)
  let forks = 0
  const requests: unknown[] = []
  await page.route("**/api/agents/agt_qa/sessions", route => {
    forks++
    return route.fulfill({ status: 201, json: {
      id: "fresh", title: "Demo", session: { threadId: "fresh", agentId: agent.id, version: 1, title: "Demo" },
    } })
  })
  await page.route("**/api/threads/fresh", route => {
    requests.push(route.request().postDataJSON())
    return requests.length === 1
      ? route.fulfill({ status: 409, body: "Delta rejected the message (recipient_unavailable)." })
      : route.fulfill({ status: 204 })
  })
  await page.getByRole("button", { name: "New session with QA" }).click()
  await page.getByLabel("First message", { exact: true }).fill("Hello QA")
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect(page.getByText(/recipient_unavailable/)).toBeVisible()
  await expect(page.getByLabel("Follow-up")).toHaveValue("Hello QA")
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled()
  await expect(page.getByText("Check in Delta ↗")).toHaveAttribute("href", "delta://thread/fresh")
  const body = { text: "Hello QA", briefingVersion: 1 }
  expect(requests).toEqual([body])
  await page.getByRole("button", { name: "I checked · Retry here" }).click()
  await expect(page.getByText("Did this message arrive?")).toHaveCount(0)
  await expect.poll(() => requests).toEqual([body, body])
  expect(forks).toBe(1)
})

test("rechecks a partial session and sends the saved message to that child exactly once", async ({ page }) => {
  await fixture(page)
  await page.evaluate(() => localStorage.setItem("atelier.test-scope.new.agt_qa",
    JSON.stringify({ project: "", title: "", model: "", prompt: "Saved question", pending: true, partial: "existing" })))
  const calls: string[] = []
  await page.route("**/api/agents/agt_qa/sessions", route => {
    const body = route.request().postDataJSON()
    expect(body.template).toBe("template")
    expect(body.resume).toBe("existing")
    calls.push("resume")
    return route.fulfill({ status: 201, json: {
      id: "existing", title: "Recovered", session: { threadId: "existing", agentId: agent.id, version: 1, title: "Recovered" },
    } })
  })
  await page.route("**/api/threads/existing", route => {
    expect(route.request().postDataJSON()).toEqual({ text: "Saved question", briefingVersion: 1 })
    calls.push("send")
    return route.fulfill({ status: 204 })
  })
  await page.getByRole("button", { name: "New session with QA" }).click()
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled()
  expect(calls).toEqual([])
  await page.getByRole("button", { name: "Use existing session and send" }).click()
  await expect(page.getByRole("heading", { name: "Recovered" })).toBeVisible()
  await expect.poll(() => calls).toEqual(["resume", "send"])
})

test("offers recovery on the pending draft saved by the previous build", async ({ page }) => {
  await fixture(page)
  await page.evaluate(() => localStorage.setItem("atelier.test-scope.new.agt_qa",
    JSON.stringify({ project: "", title: "", model: "", prompt: "Existing draft", pending: true, partial: "" })))
  await page.getByRole("button", { name: "New session with QA" }).click()
  await expect(page.getByLabel("First message", { exact: true })).toHaveValue("Existing draft")
  await expect(page.getByText("Replace template", { exact: true })).toBeVisible()
})

test("recovers a blocked template without sending or losing the first draft", async ({ page }) => {
  const sent = await fixture(page)
  const roots: string[] = []
  await page.route("**/api/agents/agt_qa/sessions", route => {
    roots.push(route.request().postDataJSON().template)
    return route.fulfill({ status: 409, json: { code: "template_history", error: "Unreconciled history" } })
  })
  await page.route("**/api/agents/agt_qa/replace-template", route => {
    expect(route.request().postDataJSON()).toEqual({ approved: true, template: "template", version: 1 })
    return route.fulfill({ json: { ...agent, template: "replacement" } })
  })
  await page.getByRole("button", { name: "New session with QA" }).click()
  const input = page.getByLabel("First message", { exact: true })
  const send = page.getByRole("button", { name: "Send", exact: true })
  await input.fill("Keep my draft")
  await send.click()
  await page.getByText("Replace template", { exact: true }).click()
  await page.getByRole("button", { name: "Create and link blank template" }).click()
  await expect(page.getByText("Open new template ↗")).toHaveAttribute("href", "delta://thread/replacement")
  await expect(input).toHaveValue("Keep my draft")
  await expect(send).toBeDisabled()
  await page.getByRole("button", { name: "I’ve configured it" }).click()
  expect(roots).toEqual(["template"])
  await send.click()
  await expect.poll(() => roots).toEqual(["template", "replacement"])
  expect(sent).toEqual([])
})

test("shows only the user request before and after the first relay echo", async ({ page }) => {
  await fixture(page)
  await page.route("**/api/agents/agt_qa/sessions", route => route.fulfill({ status: 201, json: {
    id: "fresh", title: "Demo", session: { threadId: "fresh", agentId: agent.id, version: 1, title: "Demo" },
  } }))
  let accept!: () => void
  const receipt = new Promise<void>(resolve => { accept = resolve })
  await page.route("**/api/threads/fresh", async route => {
    expect(route.request().postDataJSON()).toEqual({ text: "Hello QA", briefingVersion: 1 })
    await receipt
    await route.fulfill({ status: 204 })
  })
  await page.getByRole("button", { name: "New session with QA" }).click()
  await page.getByLabel("First message", { exact: true }).fill("Hello QA")
  await expect(page.getByText("View instructions · v1")).toBeVisible()
  await expect(page.locator(".agent-brief pre")).toBeHidden()
  await page.getByRole("button", { name: "Send", exact: true }).click()
  const chat = page.getByRole("region", { name: "Messages" })
  await expect(chat.locator(".outgoing .markdown")).toHaveText("Hello QA")
  accept()
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("fixture-stream", { detail: [{
    id: "echo", kind: "cross_agent_message", author: "Atelier", open: false,
    text: "Atelier · AGENT.md v1\nQA · Review\n\nReview changes.\n\n---\nOriginal request:\nHello QA",
  }] })))
  await expect(chat.locator(".outgoing")).toHaveCount(0)
  await expect(chat.locator(".markdown")).toHaveText("Hello QA")
  await expect(chat.locator(".msg-meta")).toContainText("Youvia Atelier")
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("fixture-stream", { detail: [
    { id: "echo", kind: "cross_agent_message", author: "Atelier", text: "Hello QA", open: false },
    { id: "reply", kind: "agent_message", author: "QA", text: "Hi!", open: false },
    { id: "another", kind: "cross_agent_message", author: "Atelier", text: "Hello QA", open: false },
  ] })))
  await expect(chat.locator(".msg-meta").first()).toContainText("Youvia Atelier")
  await expect(chat.locator(".msg-meta").last()).toContainText("Forwarded by agent")
  await expect(chat.locator(".markdown").first()).toHaveText("Hello QA")
})

test("keeps recalled lessons out of a subsequent mention and the first Delta briefing", async ({ page }) => {
  await fixture(page)
  const lesson = "I prefer diagrams"
  const requests: unknown[] = []
  await page.route("**/api/agents/agt_qa/sessions", route => {
    const data = route.request().postDataJSON()
    expect(data.title).not.toContain("remember")
    return route.fulfill({ status: 201, json: {
      id: "fresh", title: data.title,
      session: { threadId: "fresh", agentId: agent.id, version: 1, title: data.title },
    } })
  })
  await page.route("**/api/threads/fresh", route => {
    const body = route.request().postDataJSON()
    requests.push(body)
    return body.text === "What do you remember?"
      ? route.fulfill({ json: { notice: "Your lessons", lessons: [lesson] } })
      : route.fulfill({ status: 204 })
  })
  await page.getByRole("button", { name: "New session with QA" }).click()
  await page.getByLabel("First message", { exact: true }).fill("What do you remember?")
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect(page.getByText(lesson, { exact: true })).toBeVisible()
  const followUp = page.getByLabel("Follow-up")
  await followUp.fill("Review @child")
  await page.getByRole("option", { name: "Child notes Delta subthread" }).click()
  await expect(page.locator(".agent-brief pre")).toBeHidden()
  await page.getByText("View instructions · v1").click()
  await expect(page.locator(".agent-brief pre")).toContainText("Review [Child notes](delta://thread/child)")
  await expect(page.locator(".agent-brief pre")).not.toContainText(lesson)
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect(followUp).toHaveValue("")
  await expect.poll(() => requests).toEqual([
    { text: "What do you remember?", briefingVersion: 1 },
    { text: "Review [Child notes](delta://thread/child) ", briefingVersion: 1 },
  ])
})
