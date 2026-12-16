export type Thread = { id: string; title: string }
export type Project = { id: string; name: string; branch: string }
export type Model = { id: string; name: string; provider: string }
export type Specialist = {
  personal: boolean
  id: string; name: string; role: string; instructions: string; template: string; version: number
  approvedAt?: string; approvedBy?: string
}
export type Session = { agentId: string; threadId: string; title: string; version: number }
export type Workspace = {
  scope: string; threads: Thread[]; models: Model[] | null
  agents: Specialist[] | null; sessions: Session[] | null
}

export function briefing(profile: Specialist, prompt: string) {
  return `Atelier · AGENT.md v${profile.version}\n${profile.name} · ${profile.role}\n\n${profile.instructions}\n\n---\nOriginal request:\n${prompt}`
}
export type Message = {
  id: string
  kind: "user_message" | "agent_message" | "cross_agent_message" | "tool_call"
  author: string
  text: string
  open: boolean
}
export type Snapshot = { messages: Message[]; running: boolean | null; turnId?: string }
export type Draft = { text: string; uncertain?: boolean; handoff?: string }
export type Setup = { project: string; title: string; model: string; prompt: string; pending?: boolean; partial?: string }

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
