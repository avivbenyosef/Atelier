import { expect, it } from "vitest"
import { atelierAgentID, insertMention, isDeltaThreadHref, matchingMentions, mentionAt, mentionMarkdown, type Mention } from "./mentions"
import { draftMessage, hasEcho } from "./workspace"

const thread: Mention = { id: "checkout", label: "Réview checkout [tests] *today*", kind: "thread" }
const agent: Mention = { id: "agt_QA", label: "Review & QA", kind: "agent" }
const subagent: Mention = { id: "sub", label: "Check Windows", kind: "subagent" }

it("finds by title, ID, category and multiple case/diacritic-insensitive terms", () => {
  const all = [agent, thread, subagent]
  expect(matchingMentions(all, "review CHECKOUT")).toEqual([thread])
  expect(matchingMentions(all, "windows subagent")).toEqual([subagent])
  expect(matchingMentions(all, "agt_qa")).toEqual([agent])
  expect(matchingMentions(all, "no match")).toEqual([])
  expect(matchingMentions(all, "", 2)).toEqual([agent, thread])
})

it("replaces the token at the caret without losing following text or other mentions", () => {
  const original = `${mentionMarkdown(agent)}\nCheck (@checkout), then verify.`
  const caret = original.indexOf("@checkout") + 4
  const range = mentionAt(original, caret)!
  expect(range.query).toBe("che")
  const next = insertMention(original, range, thread)
  expect(next.text).toBe(`${mentionMarkdown(agent)}\nCheck (${mentionMarkdown(thread)}), then verify.`)
  expect(next.text.slice(next.caret)).toBe("), then verify.")
  const beforeSpace = insertMention("@check later", mentionAt("@check later", 6)!, thread)
  expect(beforeSpace.text.slice(beforeSpace.caret)).toBe("later")
  for (const unsupported of ["a@example.org", "https://host/@text", "\\@text", "`some @example"]) {
    expect(mentionAt(unsupported, unsupported.length)).toBeUndefined()
  }
  expect(mentionAt("@check", 3, 6)).toBeUndefined()
})

it("serializes real Delta links and app-local profile links, preserving escaped labels", () => {
  expect(mentionMarkdown(thread)).toBe("[Réview checkout \\[tests\\] \\*today\\*](delta://thread/checkout)")
  expect(mentionMarkdown(agent)).toBe("[Review \\& QA](#atelier-agent/agt_QA)")
  expect(atelierAgentID("#atelier-agent/agt_QA")).toBe("agt_QA")
  expect(isDeltaThreadHref("delta-dev://thread/abc#m=10-15")).toBe(true)
  for (const unsupported of ["delta://join/thread_a", "delta://send/a", "delta://thread/a?send=1", "delta://thread/-a", "delta://user/a", "javascript:alert(1)"]) {
    expect(isDeltaThreadHref(unsupported)).toBe(false)
  }
})

it("preserves references in a serialized quote reply and its relay echo", () => {
  const draft = JSON.parse(JSON.stringify({ quote: { author: "Tester", text: "Check this\nnext" }, text: mentionMarkdown(thread) }))
  const text = draftMessage(draft)
  expect(text).toBe(`> Tester:\n> Check this\n> next\n\n${mentionMarkdown(thread)}`)
  expect(hasEcho([{ id: "new", kind: "cross_agent_message", author: "Atelier", open: false, text }],
    { text, previous: new Set(), accepted: true })).toBe(true)
})
