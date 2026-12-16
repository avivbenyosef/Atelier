import {
  agentIds, dmsFor, people, roomId, seedState, templates,
  type Conv, type HumanId, type Id, type Msg, type Reply, type State,
} from "./data"

import { batchMs, taskAction, tasksOf, type TaskAction } from "./tasks"

export const nameOf = (id: Id) => people[id]?.name ?? id
export const isHuman = (id: Id) => people[id]?.human === true

// ---------- selectors ----------

export const canRead = (c: Conv, viewer: HumanId) => c.participants.includes(viewer)
export const convById = (s: State, id: Id) => s.convs.find(c => c.id === id)
export const messagesOf = (s: State, convId: Id) => s.messages.filter(m => m.convId === convId)
export const visibleConvs = (s: State, viewer: HumanId) => s.convs.filter(c => canRead(c, viewer))
export const squadOf = (s: State, c: Conv) => s.squads.find(q => q.id === c.squadId)

export function convTitle(s: State, c: Conv, viewer: HumanId): string {
  if (c.kind === "direct") return nameOf(c.participants.find(id => id !== viewer)!)
  if (c.kind === "room") return "Squad room"
  if (c.kind === "task") return c.task.title
  const agent = c.participants.find(p => !isHuman(p))!
  return c.owner === viewer ? nameOf(agent) : `${nameOf(c.owner!)} with ${nameOf(agent)}`
}

export function privacyLabel(c: Conv, viewer: HumanId): { short: string; long: string; shared: boolean } {
  const names = c.participants.filter(isHuman).map(nameOf)
  if (c.kind === "direct") return { short: "Private", long: `Private · ${names.join(" and ")}`, shared: false }
  if (c.kind !== "agent-dm") return names.length > 1
    ? { short: "Shared", long: `Shared · ${names.join(", ")} and assigned agents`, shared: true }
    : { short: "Solo", long: `Only ${nameOf(viewer)} and the squad’s agents`, shared: false }
  if (c.sharedBy) {
    return { short: "Shared", long: `Shared with ${names.join(", ")}`, shared: true }
  }
  const agent = c.participants.find(p => !isHuman(p))!
  return { short: "Private", long: `Private: only ${viewer === c.owner ? "you" : nameOf(c.owner!)} and ${nameOf(agent)} can read this`, shared: false }
}

export interface Next { kind: "suggestion" | "invite" | "task" | "none"; title: string; detail: string; convId: Id }

/** Exactly one next action per viewer. */
export function nextAction(s: State, viewer: HumanId): Next {
  for (const c of visibleConvs(s, viewer)) {
    if (c.kind === "task" && c.task.status === "Needs input") {
      return { kind: "task", title: c.task.title, detail: c.task.question ?? "Needs input", convId: c.id }
    }
  }
  const mine = new Set(visibleConvs(s, viewer).map(c => c.id))
  const sg = s.suggestions.find(x => x.status === "pending" && mine.has(x.convId))
  if (sg) return { kind: "suggestion", title: `${nameOf(sg.byId)} suggests a pattern`, detail: "Accept, customize or dismiss. Nothing starts until you choose.", convId: sg.convId }
  const inv = s.invites.find(i => i.to === viewer && !i.seen && mine.has(i.convId))
  if (inv) return { kind: "invite", title: `${nameOf(inv.from)} shared a conversation`, detail: "Read the context and reply in the same chat.", convId: inv.convId }
  const cur = s.selected[viewer]
  return { kind: "none", title: "You're clear", detail: "Nothing needs you. Say what you want to work on.", convId: cur }
}

// ---------- reducer ----------

export type Action =
  | TaskAction
  | { type: "direct"; to: HumanId }
  | { type: "viewAs"; viewer: HumanId }
  | { type: "select"; convId: Id }
  | { type: "draft"; convId: Id; text: string }
  | { type: "reply"; convId: Id; reply?: Reply }
  | { type: "send"; convId: Id; at: string }
  | { type: "createSquad"; objective: string; templateId?: Id; agentIds?: Id[]; at: string }
  | { type: "shareChat"; convId: Id; to: HumanId; at: string }
  | { type: "leaveRoom"; convId: Id; at: string }
  | { type: "decideSuggestion"; suggestionId: Id; dismiss: true }
  | { type: "startPattern"; convId: Id; sourceMessageId: Id; patternId: Id; agentIds: Id[]; guidance: string; suggestionId?: Id; customized?: boolean; at: string }

const draftKey = (v: HumanId, convId: Id) => `${v}|${convId}`
export function inboxItems(s: State) {
  const latest = new Map<Id, Msg>()
  for (const m of s.messages) if (m.kind === "text") latest.set(m.convId, m)
  return visibleConvs(s, s.viewer).flatMap(conv => {
    const question = conv.kind === "task" && conv.task.status === "Needs input"
    const msg = question ? s.messages.find(m => m.id === conv.task.questionId) : latest.get(conv.id)
    if (!msg || (!question && conv.kind !== "direct" && conv.kind !== "agent-dm")) return []
    const unread = question || (msg.authorId !== s.viewer && s.lastRead[draftKey(s.viewer, conv.id)] !== msg.id)
    return [{ conv, msg, question, unread }]
  }).sort((a,b) => Number(b.question) - Number(a.question) || Number(b.unread) - Number(a.unread) ||
    s.messages.indexOf(b.msg) - s.messages.indexOf(a.msg))
}
export const draftOf = (s: State, convId: Id) => s.drafts[draftKey(s.viewer, convId)]?.text ?? ""
export const replyOf = (s: State, convId: Id) => s.drafts[draftKey(s.viewer, convId)]?.reply

export function replySource(s: State, convId: Id, reply: Reply) {
  const { messageId } = reply
  const source = s.messages.find(m => m.id === messageId && m.convId === convId && m.kind === "text")
  if ("selection" in reply) return reply.selection.trim() ? source : undefined
  const { start, end } = reply
  if (!source || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 ||
      end > source.text.length || !source.text.slice(start, end).trim()) return
  return source
}

const REPLIES: Record<Id, string[]> = {
  atlas: ["Noted. I'll keep the squad's context in one place. Tell me if you'd rather steer directly.", "I can suggest a pattern when it helps. You decide whether anything starts."],
  dex: ["From the data side, I'd start with the query plan and the row counts involved.", "I'd want production-shaped data before trusting that index."],
  echo: ["I'd trace the request path first and confirm where the time actually goes.", "That's a small change. I can sketch it, but nothing runs from here."],
  vera: ["I'd check the result against your original words, not against the builder's reasoning.", "What would convince you this is fixed? I'll verify against that."],
  bram: ["I can outline the build in small steps. Nothing is built from this prototype.", "Smallest slice first: one path, end to end."],
  nia: ["Here's what I'd want to learn before we decide anything.", "I can summarize what we know and flag what is still a guess."],
  sable: ["Two questions: what can an attacker reach, and what does the log show afterwards?", "I'd review the trust boundary before the implementation."],
}

function mint(s: State, prefix: string) { return `${prefix}${s.seq++}` }
function push(s: State, m: Omit<Msg, "id">) { const msg = { id: mint(s, "m"), ...m }; s.messages.push(msg); return msg }
const sys = (s: State, convId: Id, text: string, at: string) => push(s, { convId, authorId: "system", kind: "system", text, at })

export function reduce(prev: State, a: Action): State {
  if (a.type === "tick" && !Object.values(prev.runs).some(run =>
    !run.finished && a.now >= run.startedAt + (run.elapsed + 1) * batchMs)) return prev
  const s = structuredClone(prev)
  const v = s.viewer
  switch (a.type) {
    case "direct": {
      if (!isHuman(a.to) || a.to === v) return prev
      let chat = s.convs.find(c => c.kind === "direct" && canRead(c, v) && canRead(c, a.to))
      if (!chat) {
        chat = { id: mint(s, "direct"), kind: "direct", squadId: "", participants: [v, a.to] }
        s.convs.push(chat)
      }
      s.selected[v] = chat.id
      markSeen(s, v)
      return s
    }
    case "viewAs": {
      if (!isHuman(a.viewer)) return prev
      const current = convById(s, s.selected[v])
      const invitation = s.invites.find(i => i.to === a.viewer && !i.seen)
      if (invitation) s.selected[a.viewer] = invitation.convId
      else if (current && current.kind !== "direct" && canRead(current, a.viewer)) s.selected[a.viewer] = current.id
      s.viewer = a.viewer
      markSeen(s, a.viewer)
      return s
    }
    case "select": {
      const c = convById(s, a.convId)
      if (!c || !canRead(c, v)) return prev
      s.selected[v] = a.convId
      markSeen(s, v)
      return s
    }
    case "reply":
    case "draft": {
      const c = convById(s, a.convId)
      if (!c || !canRead(c, v)) return prev
      const key = draftKey(v, a.convId)
      const draft = s.drafts[key] ?? { text: "" }
      if (a.type === "draft") draft.text = a.text
      else {
        if (a.reply && !replySource(s, a.convId, a.reply)) return prev
        draft.reply = a.reply
      }
      s.drafts[key] = draft
      return s
    }
    case "send": {
      const c = convById(s, a.convId)
      const text = draftOf(s, a.convId).trim()
      if (!c || !canRead(c, v) || !text) return prev
      let reply = replyOf(s, c.id)
      const answering = c.kind === "task" && c.task.status === "Needs input" &&
        (!reply || reply.messageId === c.task.questionId)
      if (answering && c.task.questionId && c.task.question) {
        reply ??= { messageId: c.task.questionId, start: 0, end: c.task.question.length }
        delete c.task.questionId
        delete c.task.question
        c.task.status = "Queued"
      }
      const respondingTo = reply && replySource(s, c.id, reply)?.authorId
      delete s.drafts[draftKey(v, a.convId)]
      push(s, { convId: c.id, authorId: v, kind: "text", text, at: a.at, reply })
      if (answering) {
        sys(s, c.id, "Answer recorded. Queued for the next authorized run.", a.at)
        return s
      }
      const responders = c.kind === "agent-dm" ? [c.participants.find(p => !isHuman(p))!]
        : c.participants.filter(p => !isHuman(p) && (p === respondingTo || new RegExp(`@${nameOf(p)}\\b`, "i").test(text))).slice(0, 2)
      for (const r of responders) {
        const lines = REPLIES[r] ?? REPLIES.atlas
        push(s, { convId: c.id, authorId: r, kind: "text", text: lines[s.seq % lines.length], at: a.at, scripted: true })
      }
      markSeen(s, v, c.id)
      return s
    }
    case "createSquad": {
      const objective = a.objective.trim()
      const tpl = templates.find(t => t.id === a.templateId)
      const agents = [...new Set(tpl ? tpl.agents : (a.agentIds ?? []).filter(x => agentIds.includes(x)))]
      if (!objective || !agents.length) return prev
      const id = mint(s, "sq")
      const name = objective.length > 36 ? objective.slice(0, 35).trimEnd() + "…" : objective
      s.squads.push({ id, name, objective, managerId: agents.includes("atlas") ? "atlas" : undefined })
      s.convs.push({ id: roomId(id), squadId: id, kind: "room", participants: [v, ...agents] }, ...dmsFor(id, agents, [v]))
      sys(s, roomId(id), `${nameOf(v)} created this squad${tpl ? ` from the “${tpl.name}” template` : " with hand-picked specialists"}: ${agents.map(nameOf).join(", ")}. Nothing is running.`, a.at)
      s.selected[v] = roomId(id)
      return s
    }
    case "shareChat": {
      const conv = convById(s, a.convId)
      if (!conv || conv.kind === "task" || conv.kind === "direct" || !canRead(conv, v)) return prev
      const to = a.to
      if (!isHuman(to) || canRead(conv, to)) return prev
      conv.participants.push(to)
      if (conv.kind === "room") {
        const agents = conv.participants.filter(id => !isHuman(id))
        for (const dm of dmsFor(conv.squadId, agents, [to])) {
          if (!convById(s, dm.id)) s.convs.push(dm)
        }
        for (const task of tasksOf(s, conv.squadId)) task.participants.push(to)
        sys(s, conv.id, `${nameOf(to)} joined the room.`, a.at)
      } else {
        conv.sharedBy = v
        sys(s, conv.id, `${nameOf(v)} shared this conversation with ${nameOf(to)}.`, a.at)
      }
      s.invites.push({ id: mint(s, "i"), from: v, to, convId: conv.id, seen: false })
      return s
    }
    case "leaveRoom": {
      const room = convById(s, a.convId)
      if (!room || room.kind !== "room" || !canRead(room, v) || room.participants.filter(isHuman).length < 2) return prev
      for (const c of [room, ...tasksOf(s, room.squadId)]) c.participants = c.participants.filter(id => id !== v)
      sys(s, room.id, `${nameOf(v)} left the room.`, a.at)
      s.invites = s.invites.filter(i => i.convId !== room.id || i.to !== v)
      if (s.selected[v] === room.id) {
        const remaining = visibleConvs(s, v)
        const next = remaining.find(c => c.kind === "room") ?? remaining.find(c => c.owner === v)
        if (!next) return prev
        s.selected[v] = next.id
      }
      return s
    }
    case "decideSuggestion": {
      const sg = s.suggestions.find(x => x.id === a.suggestionId)
      if (!sg || sg.status !== "pending" || !convById(s, sg.convId)?.participants.includes(v)) return prev
      sg.status = "dismissed"; sg.decidedBy = v
      return s
    }
    case "startPattern": {
      const conv = convById(s, a.convId)
      const src = s.messages.find(m => m.id === a.sourceMessageId)
      if (!conv || !src || src.convId !== conv.id || !canRead(conv, v) || !a.agentIds.length) return prev
      const sg = a.suggestionId ? s.suggestions.find(x => x.id === a.suggestionId) : undefined
      if (a.suggestionId && (!sg || sg.convId !== conv.id || sg.status !== "pending")) return prev
      const id = mint(s, "pr")
      s.patternRuns.push({
        id, squadId: conv.squadId, convId: conv.id, patternId: a.patternId, agentIds: a.agentIds, by: v,
        quote: src.text, quoteBy: src.authorId, guidance: a.guidance.trim(),
      })
      push(s, { convId: conv.id, authorId: v, kind: "pattern", text: "", at: a.at, ref: id })
      if (sg && sg.status === "pending") { sg.status = a.customized ? "customized" : "accepted"; sg.decidedBy = v }
      return s
    }
    default:
      return taskAction(s, a) ? s : prev
  }
}

function markSeen(s: State, viewer: HumanId, cur = s.selected[viewer]) {
  const last = messagesOf(s, cur).filter(m => m.kind === "text").at(-1)
  if (last) s.lastRead[draftKey(viewer, cur)] = last.id
  for (const i of s.invites) if (i.to === viewer && i.convId === cur) i.seen = true
}

export const initialState = seedState