// Fictional, in-memory data for the Atelier spike. Nothing here is real.

export type Id = string
export type HumanId = string

export interface Person { id: Id; name: string; role: string; human: boolean; hue: number }

export const people: Record<Id, Person> = {
  you: { id: "you", name: "You", role: "Human", human: true, hue: 38 },
  angel: { id: "angel", name: "Angel", role: "Human", human: true, hue: 268 },
  sam: { id: "sam", name: "Sam", role: "Human", human: true, hue: 105 },
  atlas: { id: "atlas", name: "Atlas", role: "Manager", human: false, hue: 190 },
  dex: { id: "dex", name: "Dex", role: "Database specialist", human: false, hue: 150 },
  echo: { id: "echo", name: "Echo", role: "Engineer", human: false, hue: 212 },
  vera: { id: "vera", name: "Vera", role: "Verifier", human: false, hue: 330 },
  bram: { id: "bram", name: "Bram", role: "Builder", human: false, hue: 18 },
  nia: { id: "nia", name: "Nia", role: "Product researcher", human: false, hue: 95 },
  sable: { id: "sable", name: "Sable", role: "Security reviewer", human: false, hue: 0 },
}
export const agentIds = ["atlas", "dex", "echo", "vera", "bram", "nia", "sable"]
export const humans = Object.values(people).filter(p => p.human)

export const templates = [
  { id: "investigate", name: "Investigate an issue", blurb: "Find a cause before changing anything.", agents: ["atlas", "echo", "dex", "vera"] },
  { id: "build", name: "Build a feature", blurb: "Shape it, build it, check it independently.", agents: ["atlas", "bram", "echo", "vera"] },
  { id: "harden", name: "Review and harden", blurb: "Distinct reviewers, one question each.", agents: ["sable", "vera", "echo"] },
]

export const patterns = [
  { id: "builder-verifier", name: "Builder + verifier", blurb: "A fresh reviewer checks the result against your original request." },
  { id: "parallel-lanes", name: "Parallel lanes", blurb: "Split independent work with explicit boundaries, then merge." },
  { id: "best-of-n", name: "Best of N", blurb: "Compare isolated attempts using an agreed automated check." },
  { id: "council", name: "Council of models", blurb: "Independent proposals, judged anonymously." },
  { id: "specialist-reviewers", name: "Specialist reviewers", blurb: "Each reviewer answers a distinct question." },
]

export interface Squad { id: Id; name: string; objective: string; managerId?: Id }
export interface Task {
  title: string
  description: string
  status: "Backlog" | "Queued" | "Running" | "Needs input" | "Done"
  dependencies: Id[]
  parent?: Id
  question?: string
  questionId?: Id
}
export interface QueueRun {
  startedAt: number
  by: HumanId
  ids: Id[]
  completed: Id[]
  paused: Id[]
  hours: number
  concurrency: number
  elapsed: number
  finished: boolean
}
export type Conv = {
  id: Id
  squadId: Id
  participants: Id[]
  /** The human who opened an agent DM. */
  owner?: HumanId
  /** The last participant who shared this private chat. */
  sharedBy?: HumanId
} & ({ kind: "room" | "agent-dm" | "direct" } | { kind: "task"; task: Task })
export type TaskChat = Extract<Conv, { kind: "task" }>
/** A rendered selection can span Markdown nodes and omit syntax or link URLs. */
export type Reply = { messageId: Id } & ({ start: number; end: number } | { selection: string })
export const quoteText = (source: string, quote: Reply) =>
  "selection" in quote ? quote.selection : source.slice(quote.start, quote.end)
export interface Msg {
  id: Id
  convId: Id
  authorId: Id | "system"
  kind: "text" | "system" | "suggestion" | "pattern"
  text: string
  at: string
  ref?: Id
  reply?: Reply
  /** Scripted by this prototype; no model or agent ran. */
  scripted?: boolean
}
export interface Suggestion {
  id: Id; squadId: Id; convId: Id; byId: Id; patternId: Id; agentIds: Id[]
  reason: string; scope: string; sourceMessageId: Id
  status: "pending" | "accepted" | "customized" | "dismissed"; decidedBy?: HumanId
}
export interface PatternRun {
  id: Id; squadId: Id; convId: Id; patternId: Id; agentIds: Id[]; by: HumanId
  quote: string; quoteBy: Id; guidance: string
}
export interface Invite { id: Id; from: HumanId; to: HumanId; convId: Id; seen: boolean }

export interface State {
  squads: Squad[]
  convs: Conv[]
  messages: Msg[]
  suggestions: Suggestion[]
  patternRuns: PatternRun[]
  invites: Invite[]
  lastRead: Record<string, Id>
  runs: Record<Id, QueueRun>
  viewer: HumanId
  selected: Record<HumanId, Id>
  drafts: Record<string, { text: string; reply?: Reply }>
  seq: number
}

export const roomId = (squad: Id) => `room-${squad}`
export const dmId = (squad: Id, human: HumanId, agent: Id) => `dm-${squad}-${human}-${agent}`

export function dmsFor(squadId: Id, agents: Id[], humans: HumanId[]): Conv[] {
  return humans.flatMap(h =>
    agents.map(a => ({ id: dmId(squadId, h, a), squadId, kind: "agent-dm" as const, participants: [h, a], owner: h })))
}

export function seedState(): State {
  const checkout: Squad = {
    id: "checkout", name: "Checkout latency", managerId: "atlas",
    objective: "Find why checkout is slow only for returning customers.",
  }
  const onboarding: Squad = {
    id: "onboarding", name: "Onboarding revamp",
    objective: "Draft a calmer first-run experience.",
  }
  const m = (id: string, convId: string, authorId: string, text: string, at: string, extra: Partial<Msg> = {}): Msg =>
    ({ id, convId, authorId, kind: "text", text, at, ...extra })
  const co = roomId("checkout")
  const tasks: TaskChat[] = [
    { id: "trace", squadId: "checkout", kind: "task", participants: ["you", "angel", "echo"],
      task: { title: "Trace duplicate lookups", description: "Trace `saved_payment` through **session middleware** and cart loading.", status: "Queued", dependencies: [] } },
    { id: "index", squadId: "checkout", kind: "task", participants: ["you", "angel", "dex"],
      task: { title: "Compare index plans", description: "Compare query plans with and without the composite index.", status: "Queued", dependencies: [], question: "Which dataset should we benchmark?" } },
    { id: "verify", squadId: "checkout", kind: "task", participants: ["you", "angel", "vera"],
      task: { title: "Verify checkout latency", description: "- Reproduce the original delay\n- Compare **p95** before and after", status: "Queued", dependencies: ["trace", "index"] } },
    { id: "baseline", squadId: "checkout", kind: "task", participants: ["you", "angel", "vera"],
      task: { title: "Record a baseline", description: "Measure the original checkout path for returning customers.", status: "Backlog", dependencies: [] } },
  ]
  return {
    runs: {},
    lastRead: {},
    squads: [checkout, onboarding, { id: "research", name: "Trial research", objective: "Understand trial drop-off." }],
    convs: [
      { id: "direct-demo", squadId: "", kind: "direct", participants: ["you", "angel"] },
      { id: roomId("research"), squadId: "research", kind: "room", participants: ["sam", "nia"] },
      ...dmsFor("research", ["nia"], ["sam"]),
      { id: co, squadId: "checkout", kind: "room", participants: ["you", "angel", "atlas", "dex", "echo", "vera"] },
      ...tasks,
      ...dmsFor("checkout", ["atlas", "dex", "echo", "vera"], ["you", "angel"]),
      { id: roomId("onboarding"), squadId: "onboarding", kind: "room", participants: ["you", "nia", "echo"] },
      ...dmsFor("onboarding", ["nia", "echo"], ["you"]),
    ],
    messages: [
      m("note1", "direct-demo", "angel", "Can you check the **checkout benchmark** when you’re back?", "09:32"),
      m("m1", co, "you", "Why is checkout slow only for returning customers?", "09:02"),
      m("m2", co, "atlas", "Splitting it by path: Dex can look at queries, Echo at the request path. Talk to either directly. Nothing needs to go through me.", "09:03", { scripted: true }),
      m("m3", co, "angel", "I'll take the database side and open a thread with Dex.", "09:05"),
      m("m4", co, "echo", "Returning customers hit the `saved-payment` lookup **twice**. The session middleware repeats it before the cart loads.", "09:21", { scripted: true }),
      { id: "m5", convId: co, authorId: "atlas", kind: "suggestion", text: "", at: "09:24", ref: "sg1", scripted: true },
      m("m6", dmId("checkout", "angel", "dex"), "angel", "Is the saved-card index used for returning customers?", "09:08"),
      m("m7", dmId("checkout", "angel", "dex"), "dex", "Not on the replica. It scans payment_methods for returning customers. A composite index would help, but I'd confirm on production-shaped data first.", "09:10", { scripted: true }),
      m("m8", dmId("checkout", "you", "echo"), "you", "Show me the middleware order.", "09:12"),
      m("m9", dmId("checkout", "you", "echo"), "echo", "session → saved-payment lookup → cart → pricing. The lookup runs before we know the cart needs it.", "09:13", { scripted: true }),
      m("m11", roomId("onboarding"), "you", "Draft three first-run flows that ask for nothing up front.", "Yesterday"),
      m("m12", roomId("onboarding"), "nia", "Reading what we know about drop-off. I'll summarize before proposing anything.", "Yesterday", { scripted: true }),
    ],
    suggestions: [{
      id: "sg1", squadId: "checkout", convId: co, byId: "atlas", patternId: "best-of-n", agentIds: ["echo", "dex"],
      reason: "Three plausible fixes, and a benchmark could pick between them.",
      scope: "Checkout latency fixes only. Isolated attempts, compared by one benchmark.",
      sourceMessageId: "m1", status: "pending",
    }],
    patternRuns: [],
    invites: [],
    viewer: "you",
    selected: { you: co, angel: co, sam: roomId("research") },
    drafts: {},
    seq: 100,
  }
}
