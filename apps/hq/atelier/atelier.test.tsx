import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { App } from "./App"
import { Markdown } from "./Markdown"
import { AtelierMemoryReply, SessionBriefing } from "./MemoryChat"
import { MemoryProfile } from "./MemoryProfile"
import { NewConversation } from "./NewConversation"
import { agentActivity, briefing, draftMessage, hasEcho, sessionMessage, type Message } from "./workspace"
import { inboxItems } from "./store"
import { roomId, dmId, seedState, type State } from "./data"
import { canRead, convById, draftOf, nextAction, reduce, replyOf, visibleConvs, type Action } from "./store"

const run = (s: State, ...as: Action[]) => as.reduce(reduce, s)
const at = "10:00"
const room = roomId("checkout")
const type = (s: State, convId: string, text: string) => reduce(s, { type: "draft", convId, text })

describe("live delivery", () => {
  it("quotes only the selected passage and keeps every line inside the quote", () => {
    const quote = { author: "Dex", text: "first line\r\n\r\nsecond line" }
    expect(draftMessage({ text: "Why?", quote })).toBe("> Dex:\n> first line\n> \n> second line\n\nWhy?")
    expect(draftMessage({ text: "Why?" })).toBe("Why?")
  })
  const message: Message = { id: "first", kind: "cross_agent_message", author: "Atelier", text: "Hello", open: false }
  it("replaces a pending row only when a fresh forwarded copy arrives", () => {
    const outgoing = { previous: new Set(["first"]), text: " Hello\n", accepted: false }
    expect(hasEcho([message, { ...message, id: "reply", kind: "agent_message" }], outgoing)).toBe(false)
    expect(hasEcho([{ ...message, id: "other", text: "Hello…" }], outgoing)).toBe(false)
    expect(hasEcho([{ ...message, id: "other", author: "Another agent" }], outgoing)).toBe(false)
    expect(hasEcho([message, { ...message, id: "second" }], outgoing)).toBe(true)
    const prefix = "a".repeat(16383)
    expect(hasEcho([{ ...message, id: "long", text: prefix + "…" }], { ...outgoing, text: prefix + "😀" })).toBe(true)
  })

  it("shows thinking only during a turn and writing while the reply streams", () => {
    const streaming: Message = { ...message, kind: "agent_message", open: true }
    expect(agentActivity({ running: null, messages: [] })).toBe("")
    expect(agentActivity({ running: true, messages: [message] })).toBe("Thinking…")
    expect(agentActivity({ running: true, messages: [streaming] })).toBe("Writing…")
    expect(agentActivity({ running: true, messages: [streaming, { ...message, kind: "tool_call" }] })).toBe("Thinking…")
    expect(agentActivity({ running: false, messages: [streaming] })).toBe("")
  })
})

describe("chat profiles", () => {
  it("starts an agent session in the chat composer without a title or dialog", () => {
    const specialist = { personal: true, id: "a", name: "Dex", role: "Engineer", version: 2, instructions: "Review", template: "root" }
    const html = renderToStaticMarkup(<NewConversation scope="fixture" specialist={specialist}
      setBusy={() => {}} replaced={() => {}} close={() => {}} created={() => { throw new Error("created before send") }} />)
    expect(html).toContain("Message Dex…")
    expect(html).toContain("No repository")
    expect(html).not.toContain("<dialog")
    expect(html).not.toContain("Title<input")
    expect(html).toContain(">Send</button>")
  })

  it("labels the approved version and keeps the original request verbatim", () => {
    const dex = { personal: true, id: "dex", name: "Dex", role: "Engineer", version: 3, instructions: "Review first.", template: "private-id" }
    const prompt = "Check this:\n  x = 1\n"
    expect(briefing(dex, prompt)).toBe(`Atelier · AGENT.md v3\nDex · Engineer\n\nReview first.\n\n---\nOriginal request:\n${prompt}`)
    const preview = renderToStaticMarkup(<SessionBriefing agent={dex} text={prompt} />)
    expect(preview).toContain(`<pre>${briefing(dex, prompt)}</pre>`)
    expect(preview).not.toContain(" open=")
    expect(sessionMessage(briefing(dex, prompt), 3)).toBe(prompt)
    expect(sessionMessage(briefing(dex, prompt), 2)).toBe(briefing(dex, prompt))
    expect(sessionMessage("Note\n\n---\nOriginal request:\nHello", 3)).toBe("Note\n\n---\nOriginal request:\nHello")
  })

  it("labels private recall separately from Delta and keeps it as plain text", () => {
    const html = renderToStaticMarkup(<AtelierMemoryReply request="What do you remember?"
      result={{ notice: "What this agent remembers for you", lessons: ["<script>memory</script>"] }} />)
    expect(html).toContain("Only you · not sent to Delta")
    expect(html).toContain("<li>&lt;script&gt;memory&lt;/script&gt;</li>")
    expect(renderToStaticMarkup(<MemoryProfile scope="workspace" agent="dex" />)).toContain("Memory settings and history")
  })

  it("offers a profile on agent avatars without opening a separate management screen", () => {
    const html = renderToStaticMarkup(<App />)
    expect(html).toContain('aria-label="View Dex profile"')
    expect(html).not.toContain('aria-label="View Angel profile"')
    expect(html).not.toContain("Try agent memory")
    expect(html).not.toContain('id="profile-name"')
  })
})

describe("privacy", () => {
  it("keeps direct messages private to the sender and recipient", () => {
    const dm = reduce(seedState(), {type:"direct",to:"sam"})
    const convId = dm.selected.you
    const sent = reduce(type(dm, convId, "Private **review**"), {type:"send",convId,at})
    expect(inboxItems(reduce(sent, {type:"viewAs",viewer:"sam"}))[0]).toMatchObject({unread:true,msg:{text:"Private **review**"}})
    expect(inboxItems(reduce(sent, {type:"viewAs",viewer:"angel"})).some(i=>i.conv.id===convId)).toBe(false)
  })
  it("hides the other human's private agent conversations and never lists them", () => {
    const s = seedState()
    const angelDex = dmId("checkout", "angel", "dex")
    expect(visibleConvs(s, "you").some(c => c.id === angelDex)).toBe(false)
    expect(visibleConvs(s, "angel").some(c => c.id === angelDex)).toBe(true)
    // selecting a conversation you cannot read is a no-op
    expect(reduce(s, { type: "select", convId: angelDex })).toBe(s)
    expect(renderToStaticMarkup(<App initial={s} />)).not.toContain("Is the saved-card index used")
  })

  it("reveals a private chat only after explicit sharing", () => {
    let s = seedState()
    const angelDex = dmId("checkout", "angel", "dex")
    s = reduce(s, { type: "viewAs", viewer: "angel" })
    expect(canRead(convById(s, angelDex)!, "you")).toBe(false)
    s = reduce(s, { type: "shareChat", convId: angelDex, to: "you", at })
    expect(canRead(convById(s, angelDex)!, "you")).toBe(true)
    expect(reduce(s, { type: "shareChat", convId: angelDex, to: "you", at })).toBe(s)
    s = run(s, { type: "decideSuggestion", suggestionId: "sg1", dismiss: true }) // suggestion outranks invite
    expect(nextAction(s, "you").kind).toBe("invite")
    expect(reduce(s, { type: "viewAs", viewer: "you" }).selected.you).toBe(angelDex)
  })
})

describe("drafts", () => {
  it("keeps one draft per person and conversation", () => {
    let s = seedState()
    s = type(s, room, "you draft")
    s = type(s, dmId("checkout", "you", "echo"), "echo draft")
    s = reduce(s, { type: "viewAs", viewer: "angel" })
    s = type(s, room, "angel draft")
    expect(draftOf(s, room)).toBe("angel draft")
    s = reduce(s, { type: "viewAs", viewer: "you" })
    expect(draftOf(s, room)).toBe("you draft")
    expect(draftOf(s, dmId("checkout", "you", "echo"))).toBe("echo draft")
  })

  it("sending clears only that draft; agent DMs get a scripted, labelled reply", () => {
    let s = type(seedState(), dmId("checkout", "you", "dex"), "What index?")
    s = reduce(s, { type: "send", convId: dmId("checkout", "you", "dex"), at })
    const last = s.messages.at(-1)!
    expect(last.authorId).toBe("dex")
    expect(last.scripted).toBe(true)
    expect(draftOf(s, dmId("checkout", "you", "dex"))).toBe("")
  })
})

describe("replies", () => {
  const passage = { messageId: "m4", start: 0, end: "Returning customers".length }
  it("quotes the selected passage and lets its agent respond without a mention", () => {
    const s = run(type(seedState(), room, "Why twice?"),
      { type: "reply", convId: room, reply: passage }, { type: "send", convId: room, at })
    expect(s.messages.slice(-2)).toMatchObject([
      { authorId: "you", text: "Why twice?", reply: passage }, { authorId: "echo", scripted: true },
    ])
    expect(replyOf(s, room)).toBeUndefined()
    const html = renderToStaticMarkup(<App initial={s} />)
    expect(html).toContain("↩ Echo")
    expect(html).toContain(">Returning customers</span>")
  })

  it("keeps whole-message reply drafts private and cancellation preserves typed text", () => {
    const reply = { messageId: "m1", start: 0, end: seedState().messages.find(m => m.id === "m1")!.text.length }
    let s = reduce(type(seedState(), room, "Checking"), { type: "reply", convId: room, reply })
    expect(replyOf(s, roomId("onboarding"))).toBeUndefined()
    s = reduce(s, { type: "viewAs", viewer: "angel" })
    expect(replyOf(s, room)).toBeUndefined()
    s = reduce(s, { type: "viewAs", viewer: "you" })
    expect(replyOf(s, room)).toEqual(reply)
    s = reduce(s, { type: "reply", convId: room })
    expect(draftOf(s, room)).toBe("Checking")
    expect(replyOf(s, room)).toBeUndefined()
  })

  it("rejects quotes outside the current conversation or text bounds", () => {
    const s = seedState()
    for (const reply of [{ ...passage, messageId: "m6" }, { ...passage, start: -1 }, { ...passage, end: 9999 }, { ...passage, end: 0 }]) {
      expect(reduce(s, { type: "reply", convId: room, reply })).toBe(s)
    }
  })
})

describe("shared conversations", () => {
  it("keeps every conversation in a squad and falls back to an agent chat after the last room", () => {
    const state = run(seedState(), { type: "viewAs", viewer: "angel" }, { type: "leaveRoom", convId: room, at })
    const remaining = visibleConvs(state, "angel")
    expect(remaining.every(c => c.kind === "direct" || (c.kind === "agent-dm" && c.squadId === "checkout"))).toBe(true)
    expect(remaining.some(c => c.id === state.selected.angel)).toBe(true)
    expect(renderToStaticMarkup(<App initial={state} />)).not.toContain(">Direct<")
  })

  it("lets Angel pick up the same room with a reply and no extra steps", () => {
    const convId = room
    const s = run(seedState(), { type: "select", convId },
      { type: "draft", convId, text: "Can you check the first screen?" }, { type: "send", convId, at },
      { type: "viewAs", viewer: "angel" })
    expect(s.selected.angel).toBe(convId)
    const result = reduce(type(s, convId, "On it"), { type: "send", convId, at })
    expect(result.messages.slice(-2)).toMatchObject([
      { convId, authorId: "you", text: "Can you check the first screen?" },
      { convId, authorId: "angel", text: "On it" },
    ])
    expect(result.invites).toHaveLength(0)
    expect(renderToStaticMarkup(<App initial={result} />)).not.toMatch(/Hand off|Work together|Share chat/)
  })

  it("does not follow a private chat when switching perspective", () => {
    const convId = dmId("checkout", "you", "echo")
    const s = reduce(seedState(), { type: "select", convId })
    expect(renderToStaticMarkup(<App initial={s} />)).toContain("Share chat")
    expect(reduce(s, { type: "viewAs", viewer: "angel" }).selected.angel).toBe(room)
    const shared = run(s, { type: "shareChat", convId, to: "angel", at }, { type: "viewAs", viewer: "angel" })
    expect(shared.selected.angel).toBe(convId)
  })
})

describe("manager suggestion and manual patterns", () => {
  it("is pending, is the next action, and starts nothing by itself", () => {
    const s = seedState()
    expect(s.suggestions[0].status).toBe("pending")
    expect(s.patternRuns).toHaveLength(0)
    expect(nextAction(s, "you").kind).toBe("suggestion")
  })

  it("dismiss records the decision and starts nothing", () => {
    const s = run(seedState(), { type: "decideSuggestion", suggestionId: "sg1", dismiss: true })
    expect(s.suggestions[0]).toMatchObject({ status: "dismissed", decidedBy: "you" })
    expect(s.patternRuns).toHaveLength(0)
  })

  it("accept and customize create a planned pattern, keeping the original words verbatim", () => {
    const base = { type: "startPattern", convId: room, sourceMessageId: "m1", suggestionId: "sg1", guidance: "", at } as const
    const a = run(seedState(), { ...base, patternId: "best-of-n", agentIds: ["echo", "dex"] })
    expect(a.suggestions[0].status).toBe("accepted")
    expect(a.patternRuns[0].quote).toBe("Why is checkout slow only for returning customers?")
    const c = run(seedState(), { ...base, patternId: "council", agentIds: ["echo"], guidance: "Keep it small", customized: true })
    expect(c.suggestions[0].status).toBe("customized")
    expect(c.patternRuns[0].guidance).toBe("Keep it small")
  })

  it("either human can start a pattern with no suggestion", () => {
    const s = run(seedState(), { type: "viewAs", viewer: "angel" },
      { type: "startPattern", convId: room, sourceMessageId: "m4", patternId: "builder-verifier", agentIds: ["echo", "vera"], guidance: "", at })
    expect(s.patternRuns[0]).toMatchObject({ by: "angel", patternId: "builder-verifier" })
    expect(s.suggestions[0].status).toBe("pending")
  })
})

describe("squads", () => {
  it("starts with the creator and agents; inviting Angel shares the task but not private chats", () => {
    const s = run(seedState(), { type: "createSquad", objective: "Cut signup time", templateId: "build", at })
    const q = s.squads.at(-1)!
    const convId = roomId(q.id)
    expect(s.selected.you).toBe(convId)
    expect(visibleConvs(s, "angel").some(c => c.squadId === q.id)).toBe(false)
    expect(reduce(s, { type: "leaveRoom", convId, at })).toBe(s)
    const shared = reduce(s, { type: "shareChat", convId, to: "angel", at })
    expect(convById(shared, convId)?.participants).toEqual(expect.arrayContaining(["you", "angel", "bram", "echo", "vera", "atlas"]))
    expect(canRead(convById(shared, dmId(q.id, "you", "echo"))!, "angel")).toBe(false)
    expect(shared.convs.filter(c => c.squadId === q.id && c.kind === "agent-dm")).toHaveLength(8)
    expect(s.patternRuns).toHaveLength(0)
  })

  it("leaves the room and history with Angel until invited back", () => {
    const left = reduce(seedState(), { type: "leaveRoom", convId: room, at })
    expect(left.selected.you).not.toBe(room)
    expect(nextAction(left, "you").kind).toBe("none")
    expect(reduce(left, { type: "select", convId: room })).toBe(left)
    expect(type(left, room, "still here")).toBe(left)
    expect(reduce(left, { type: "decideSuggestion", suggestionId: "sg1", dismiss: true })).toBe(left)
    const angel = reduce(left, { type: "viewAs", viewer: "angel" })
    expect(angel.selected.angel).toBe(room)
    expect(nextAction(angel, "angel").kind).toBe("suggestion")
    expect(reduce(angel, { type: "leaveRoom", convId: room, at })).toBe(angel)
    const continued = reduce(type(angel, room, "@Dex next?"), { type: "send", convId: room, at })
    expect(continued.messages.at(-1)?.authorId).toBe("dex")
    const back = reduce(continued, { type: "shareChat", convId: room, to: "you", at })
    expect(back.convs).toHaveLength(left.convs.length)
    expect(canRead(convById(back, room)!, "you")).toBe(true)
    expect(back.messages[0]).toEqual(left.messages[0])
  })

  it("creates a squad from chosen specialists and rejects an empty one", () => {
    const s = run(seedState(), { type: "createSquad", objective: "Review auth", agentIds: ["sable"], at })
    expect(convById(s, s.selected.you)?.participants).toEqual(["you", "sable"])
    expect(reduce(seedState(), { type: "createSquad", objective: "x", agentIds: [], at })).toEqual(seedState())
  })
})

describe("render", () => {
  it("renders Markdown without active HTML, remote images or javascript links", () => {
    const text = "**Result**\n\n- `ok`\n\n<script>alert(1)</script>\n\n![pixel](https://example.com) [test](javascript:bad)"
    const html = renderToStaticMarkup(<Markdown text={text} />)
    expect(html).toContain("<strong>Result</strong>")
    expect(html).toContain("<code>ok</code>")
    expect(html).not.toMatch(/<script|<img|javascript:/)
  })
  it("offers planning once in the room header and keeps replies in both chat types", () => {
    const s = seedState()
    const html = renderToStaticMarkup(<App initial={s} />)
    expect(html.match(/Plan agent work/g)).toHaveLength(1)
    expect(html.indexOf("Plan agent work")).toBeLessThan(html.indexOf("</header>"))
    expect(html).toContain(">Reply</button>")
    const dm = reduce(s, { type: "select", convId: dmId("checkout", "you", "echo") })
    const direct = renderToStaticMarkup(<App initial={dm} />)
    expect(direct).not.toContain("Plan agent work")
    expect(direct).toContain(">Reply</button>")
  })

  it("labels the prototype, shows one next action and the privacy boundary", () => {
    const html = renderToStaticMarkup(<App initial={seedState()} />)
    expect(html).toContain("Fictional data, in memory only")
    expect(html).toContain("Nothing running")
    expect(html).toContain("suggests a pattern")
    expect(html.match(/aria-label="Next action"/g)).toHaveLength(1)
    expect(html).toContain("Accept")
    expect(html).toContain("Customize")
    expect(html).toContain("Dismiss")
    expect(html).toContain("private conversations with specialists are not listed")
  })
})
