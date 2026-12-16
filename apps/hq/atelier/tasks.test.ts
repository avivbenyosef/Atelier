import { describe, expect, it } from "vitest"
import { dmId, roomId, seedState } from "./data"
import { convById, inboxItems, reduce, visibleConvs } from "./store"
import { batchMs, tasksOf } from "./tasks"

const squadId = "checkout"
const convId = roomId(squadId)
const at = "14:00"
const authorize = { type: "authorize", squadId, hours: 8, concurrency: 2, now: 100 } as const
const finish = { type: "advance", squadId, finish: true } as const
const create = { type: "createTask", convId, title: "Measure", description: "Compare **p95**", agents: ["echo"], dependencies: [], at } as const

describe("task conversations", () => {
  it("copies only the specified passage into a task and links its subtask", () => {
    const privateId = dmId(squadId, "you", "echo")
    const s = reduce(seedState(), { ...create, agents: ["echo"], dependencies: [], convId: privateId,
      quote: { messageId: "m9", start: 0, end: 7 } })
    const parent = s.selected.you
    expect(s.messages.at(-1)?.text).toBe("From Echo:\n“session”")
    expect(convById(s, parent)?.participants).toEqual(["you", "angel", "echo"])
    expect(visibleConvs(s, "angel").some(c => c.id === privateId)).toBe(false)
    const sub = reduce(s, { ...create, convId: parent, agents: ["vera"], dependencies: [parent] })
    expect(convById(sub, sub.selected.you)).toMatchObject({ task: { parent, status: "Backlog" } })
  })

  it("lets a third teammate authorize only after joining, then revokes room access on leave", () => {
    const outside = reduce(seedState(), {type:"viewAs", viewer:"sam"})
    expect(reduce(outside, authorize)).toBe(outside)
    const invited = reduce(seedState(), {type:"shareChat", convId, to:"sam", at})
    const joined = reduce(invited, {type:"viewAs", viewer:"sam"})
    expect(tasksOf(joined, squadId)).toHaveLength(4)
    const started = reduce(joined, authorize)
    expect(started.runs.checkout.by).toBe("sam")
    const left = reduce(started, {type:"leaveRoom", convId, at})
    expect(tasksOf(left, squadId)).toHaveLength(0)
    expect(reduce(left, finish)).toBe(left)
  })
})

describe("background simulation", () => {
  it("catches up across perspectives but never runs a newly queued task without approval", () => {
    const started = reduce(seedState(), authorize)
    const added = reduce(started, { ...create, agents:["echo"], dependencies:[], queue:true })
    const id = added.selected.you
    const away = reduce(added, {type:"viewAs", viewer:"sam"})
    const result = reduce(away, {type:"tick", now:100 + batchMs * 6})
    expect(result.runs.checkout.finished).toBe(true)
    expect(convById(result,id)).toMatchObject({task:{status:"Queued",description:"Compare **p95**"}})
    expect(inboxItems(result).some(item => item.question)).toBe(false)
  })
  it("honors priority, time limits and a frozen scope", () => {
    const s = reduce(seedState(), { type:"moveTask", id:"baseline", status:"Queued", before:"trace" })
    expect(s.runs.checkout).toBeUndefined()
    const started = reduce(s, {...authorize, hours:1, concurrency:1})
    expect(reduce(started, {type:"moveTask", id:"trace", status:"Backlog"})).toBe(started)
    const end = reduce(started, finish)
    expect(end.runs.checkout).toMatchObject({ finished:true, elapsed:1, completed:["baseline"] })
  })
  it("pauses dependent work until a human answers and authorizes another run", () => {
    const s = reduce(reduce(seedState(), authorize), finish)
    expect(s.runs.checkout.completed).toEqual(["trace"])
    expect(convById(s, "index")).toMatchObject({task:{status:"Needs input"}})
    expect(convById(s, "verify")).toMatchObject({task:{status:"Queued"}})
    const item = inboxItems(s)[0]
    expect(item).toMatchObject({question:true,conv:{id:"index"}})
    const draft = reduce(s, {type:"draft", convId:item.conv.id, text:"Use fixtures"})
    const answered = reduce(draft, {type:"send", convId:item.conv.id, at})
    expect(answered.messages.at(-2)?.reply?.messageId).toBe(item.msg.id)
    expect(inboxItems(answered).some(i => i.question)).toBe(false)
    const teammate = reduce(answered, { type: "viewAs", viewer: "angel" })
    expect(inboxItems(teammate).some(i => i.question)).toBe(false)
    expect(teammate.messages.filter(m => m.text === "Use fixtures")).toHaveLength(1)
    expect(reduce(answered, finish)).toBe(answered)
    const end = reduce(reduce(answered, authorize), finish)
    expect(end.runs.checkout).toMatchObject({ elapsed:2, completed:["index", "verify"] })
  })
})
