import { people, quoteText, roomId, type Id, type State, type TaskChat, type Reply } from "./data"

export const batchMs = 10_000

export type TaskAction =
  | { type: "createTask"; convId: Id; title: string; description: string; queue?: boolean; agents: Id[]; dependencies: Id[]; quote?: Reply; at: string }
  | { type: "moveTask"; id: Id; status: "Backlog" | "Queued"; before?: Id }
  | { type: "authorize"; squadId: Id; hours: number; concurrency: number; now: number }
  | { type: "advance"; squadId: Id; finish?: boolean }
  | { type: "tick"; now: number }

const squadTasks = (s: State, squadId: Id) => s.convs.filter((c): c is TaskChat =>
  c.squadId === squadId && c.kind === "task")
export const tasksOf = (s: State, squadId: Id) => squadTasks(s, squadId).filter(c => c.participants.includes(s.viewer))
export const specialists = (c: TaskChat) => c.participants.filter(id => !people[id].human)
export const waitingFor = (c: TaskChat, tasks: TaskChat[]) =>
  tasks.filter(t => c.task.dependencies.includes(t.id) && t.task.status !== "Done")

// A simulated hour completes one batch. Authorization freezes the queue;
// neither a new task nor a later reply silently authorizes more work.
function advance(s: State, squadId: Id) {
  const run = s.runs[squadId]
  const tasks = squadTasks(s, squadId)
  if (!run || run.finished) return
  const batch = tasks.filter(c => c.task.status === "Running")
  if (batch.length) run.elapsed++
  for (const c of batch) {
    c.task.status = c.task.question ? "Needs input" : "Done"
    const id = `m${s.seq++}`
    if (c.task.question) {
      c.task.questionId = id
      run.paused.push(c.id)
    } else run.completed.push(c.id)
    s.messages.push({ id, convId: c.id, authorId: specialists(c)[0], kind: "text",
      text: c.task.question ?? `Simulation complete: ${c.task.title}. No files were changed.`,
      scripted: true, at: `Hour ${run.elapsed}` })
  }
  const busy = new Set<Id>()
  let started = 0
  for (const c of tasks) {
    if (run.elapsed >= run.hours || started >= run.concurrency) break
    if (!run.ids.includes(c.id) || run.paused.includes(c.id) || c.task.status !== "Queued" || waitingFor(c, tasks).length) continue
    const agents = specialists(c)
    if (agents.some(id => busy.has(id))) continue
    agents.forEach(id => busy.add(id))
    c.task.status = "Running"
    started++
  }
  run.finished = started === 0
}

export function taskAction(s: State, a: TaskAction): boolean {
  // Browser timers may be suspended while away. Catch up only authorized
  // batches, independent of which room or demo perspective is currently open.
  if (a.type === "tick") {
    let changed = false
    for (const [id, run] of Object.entries(s.runs)) {
      const due = Math.floor((a.now - run.startedAt) / batchMs)
      while (!run.finished && run.elapsed < due) {
        advance(s, id)
        changed = true
      }
    }
    return changed
  }
  const source = "squadId" in a ? undefined : s.convs.find(c => c.id === ("convId" in a ? a.convId : a.id))
  const squadId = "squadId" in a ? a.squadId : source?.squadId
  if (!squadId) return false
  const room = s.convs.find(c => c.id === roomId(squadId))
  if (!room?.participants.includes(s.viewer)) return false
  const tasks = tasksOf(s, squadId)
  const run = s.runs[squadId]
  const running = run && !run.finished
  switch (a.type) {
    case "createTask": {
      if (!source?.participants.includes(s.viewer) || !a.title.trim() || !a.agents.length ||
          a.agents.some(id => !room.participants.includes(id) || people[id].human) ||
          a.dependencies.some(id => !tasks.some(c => c.id === id))) return false
      const id = `task${s.seq++}`
      const participants = [...room.participants.filter(id => people[id].human), ...new Set(a.agents)]
      const task = { title: a.title.trim(), description: a.description.trim(), dependencies: a.dependencies, parent: source.kind === "task" ? source.id : undefined }
      if (a.quote) {
        const m = s.messages.find(m => m.id === a.quote?.messageId && m.convId === source.id && m.kind === "text")
        if (!m || !quoteText(m.text, a.quote).trim()) return false
        s.messages.push({ id: `m${s.seq++}`, convId: id, kind: "text", authorId: s.viewer,
          text: `From ${people[m.authorId].name}:\n“${quoteText(m.text, a.quote)}”`, at: a.at })
      }
      s.convs.push({ id, squadId, kind: "task", participants, task: { ...task, status: a.queue ? "Queued" : "Backlog" } })
      s.selected[s.viewer] = id
      return true
    }
    case "moveTask": {
      if (running || source?.kind !== "task" || !["Queued", "Backlog"].includes(source.task.status)) return false
      const target = tasks.find(c => c.id === a.before && c.task.status === a.status)
      if (a.before && (!target || target === source)) return false
      source.task.status = a.status
      s.convs.splice(s.convs.indexOf(source), 1)
      s.convs.splice(target ? s.convs.indexOf(target) : s.convs.length, 0, source)
      return true
    }
    case "authorize": {
      const ids = tasks.filter(c => c.task.status === "Queued").map(c => c.id)
      if (running || !ids.length || !Number.isInteger(a.hours) || a.hours < 1 || a.hours > 12 ||
          !Number.isInteger(a.concurrency) || a.concurrency < 1 || a.concurrency > 4) return false
      s.runs[squadId] = { startedAt: a.now, by: s.viewer, ids, hours: a.hours, concurrency: a.concurrency, elapsed: 0, completed: [], paused: [], finished: false }
      advance(s, squadId)
      return true
    }
    case "advance":
      if (!running) return false
      do { advance(s, squadId) } while (a.finish && !run.finished)
      return true
  }
}
