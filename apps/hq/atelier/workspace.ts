export type Thread = { id: string; title: string }
export type Project = { id: string; name: string; branch: string }
export type Model = { id: string; name: string; provider: string }
export type Specialist = {
  personal: boolean
  model?: string
  id: string; name: string; role: string; instructions: string; template: string; version: number
  approvedAt?: string; approvedBy?: string
}
export type Session = { agentId: string; threadId: string; title: string; version: number }
export type Workspace = {
  scope: string; threads: Thread[]; models: Model[] | null
  agents: Specialist[] | null; sessions: Session[] | null
  archivedSessions?: Session[] | null
}

const requestMarker = "\n\n---\nOriginal request:\n"

export function briefing(profile: Specialist, prompt: string) {
  return `Atelier · AGENT.md v${profile.version}\n${profile.name} · ${profile.role}\n\n${profile.instructions}${requestMarker}${prompt}`
}

// Keep the wire text intact for echo matching. Only unwrap Atelier's
// versioned session briefing, never a user message or an agent response.
export function sessionMessage(text: string, version: number) {
  if (!text.startsWith(`Atelier · AGENT.md v${version}\n`)) return text
  const marker = text.indexOf(requestMarker)
  return marker < 0 ? text : text.slice(marker + requestMarker.length)
}
export type Message = {
  id: string
  kind: "user_message" | "agent_message" | "cross_agent_message" | "tool_call"
  author: string
  text: string
  open: boolean
  awaitingTurn?: boolean
}
export type Snapshot = { messages: Message[]; running: boolean | null; turnId?: string }
export type Outgoing = { text: string; request?: string; previous: Set<string>; accepted: boolean }

// A watch update can beat the POST receipt. Reconcile only with a new relay
// item, never an older identical prompt or a reply quoting the same words.
export function findEcho(messages: Message[], outgoing: Outgoing) {
  const text = outgoing.text.trim()
  return messages.find(m => {
    if (m.kind !== "cross_agent_message" || m.author !== "Atelier" || outgoing.previous.has(m.id)) return false
    if (m.text.trim() === text) return true
    // The Delta adapter clips at 16 KiB, backing up to a UTF-8 boundary.
    if (!m.text.endsWith("…")) return false
    const prefix = m.text.slice(0, -1)
    return text.startsWith(prefix) && new TextEncoder().encode(prefix).length >= 16384 - 3
  })
}

export function hasEcho(messages: Message[], outgoing: Outgoing) {
  return !!findEcho(messages, outgoing)
}

export function agentActivity(snapshot: Snapshot) {
  if (!snapshot.running) return ""
  const last = snapshot.messages.at(-1)
  return last?.kind === "agent_message" && last.open && last.text ? "Writing…" : "Thinking…"
}
export type Quote = { author: string; text: string }
export type Draft = { text: string; uncertain?: boolean; handoff?: string; quote?: Quote; brief?: Specialist }

// Delta's relay accepts text, not a reply ID. Keep the quote separate in the
// draft, and serialize exactly the same Markdown for send, preview and copy.
export function draftMessage({ text, quote }: Draft) {
  if (!quote) return text
  const author = quote.author.replace(/\s+/g, " ").trim()
  const excerpt = quote.text.replace(/\r\n?|\n/g, "\n> ")
  return `> ${author}:\n> ${excerpt}\n\n${text}`
}
export type Setup = {
  project: string; title: string; model: string; prompt: string
  pending?: boolean; partial?: string; blockedTemplate?: string; configureTemplate?: string
}

// Local to this browser. Persist the intent before a write, never replay it
// on mount: after a lost receipt only a person can decide whether to retry.
export function saved<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(`atelier.${key}`) ?? "null") ?? fallback
  } catch {
    return fallback
  }
}

export function save(key: string, value: unknown) {
  try {
    if (value == null) localStorage.removeItem(`atelier.${key}`)
    else localStorage.setItem(`atelier.${key}`, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export function post(scope: string, path: string, body?: string) {
  return write(scope, `threads${path}`, body)
}

export function write(scope: string, path: string, body?: string) {
  return fetch(`/api/${path}`, { method: "POST", headers: { "X-Atelier": scope }, body })
}

export async function get<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(`/api/${path}`, { signal })
  if (!response.ok) throw new Error(await response.text())
  return response.json()
}
