// Offline policy fixture only. Browser state and simulated identities are
// deliberately NOT a security boundary or an input to the live relay.
export type Specialist = "dex" | "vera"
export type Viewer = "you" | "angel"
type Audience = Viewer | "checkout"
export type Scene = { agent: Specialist; viewer: Viewer; room: boolean }
type Lesson = {
  id: number
  owner: Specialist
  author: Viewer
  audience: Audience
  text: string
  undone: boolean
}
type Message = { from: string; text: string }
type Lab = {
  lessons: Lesson[]
  chats: Record<string, Message[]>
  queryPlans: Record<Specialist, boolean>
}

export function newLab(): Lab {
  return { lessons: [], chats: {}, queryPlans: { dex: true, vera: false } }
}

export const otherAgent = (agent: Specialist) => agent === "dex" ? "vera" : "dex"
const chatKey = (s: Scene) => s.room ? "checkout" : `${s.viewer}:${s.agent}`
export const conversation = (lab: Lab, s: Scene) => lab.chats[chatKey(s)] ?? []

// Both fixture humans and both agents belong to Checkout. A private note
// cannot be used in a room or disclosed to a consulting agent, even when
// the original speaker initiates the question.
export function historyFor(lab: Lab, s: Scene, viaAgent = false) {
  return lab.lessons.filter(m => m.owner === s.agent && (
    m.audience === "checkout" || (!viaAgent && !s.room && m.audience === s.viewer)
  ))
}

export type LabAction =
  | { type: "teach"; text: string; skip: boolean }
  | { type: "recall" | "consult" | "fresh" | "toggleSkill" }
  | { type: "undo"; id: number }

export function act(lab: Lab, s: Scene, action: LabAction): Lab {
  const key = chatKey(s)
  const append = (...messages: Message[]) => ({
    ...lab.chats, [key]: [...conversation(lab, s), ...messages],
  })
  switch (action.type) {
    case "fresh":
      return { ...lab, chats: { ...lab.chats, [key]: [] } }
    case "toggleSkill":
      return { ...lab, queryPlans: { ...lab.queryPlans, [s.agent]: !lab.queryPlans[s.agent] } }
    case "undo": {
      const visible = historyFor(lab, s).find(m => m.id === action.id)
      if (!visible || visible.undone || visible.author !== s.viewer) return lab
      return { ...lab, lessons: lab.lessons.map(m => m === visible ? { ...m, undone: true } : m) }
    }
    case "teach": {
      const text = action.text.trim()
      if (!text) return lab
      const lesson: Lesson = {
        id: lab.lessons.length + 1, owner: s.agent, author: s.viewer,
        audience: s.room ? "checkout" : s.viewer, text, undone: false,
      }
      const reply = action.skip ? "Chat only. I won’t remember this." :
        s.room ? "I’ll remember this for the Checkout squad." : "I’ll remember this between us."
      return {
        ...lab, lessons: action.skip ? lab.lessons : [...lab.lessons, lesson],
        chats: append({ from: s.viewer, text }, { from: s.agent, text: reply }),
      }
    }
    case "recall":
    case "consult": {
      const via = action.type === "consult"
      const owner = via ? otherAgent(s.agent) : s.agent
      const lesson = historyFor(lab, { ...s, agent: owner }, via).filter(m => !m.undone).at(-1)
      const question = via ? `Ask ${owner === "dex" ? "Dex" : "Vera"} for a lesson we can use here.` : "What lesson can you recall?"
      const answer = lesson ? `My latest lesson: ${lesson.text}` : "I don’t have a lesson to share here."
      return { ...lab, chats: append(
        { from: s.viewer, text: question },
        { from: owner, text: answer },
      ) }
    }
  }
}
