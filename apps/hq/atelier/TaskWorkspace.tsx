import { useState, type Dispatch } from "react"
import { people, quoteText, type Conv, type Id, type Reply, type State, type TaskChat } from "./data"
import { Markdown } from "./Markdown"
import { isHuman, nameOf, replySource, type Action } from "./store"
import { batchMs, specialists, tasksOf, waitingFor, type TaskAction } from "./tasks"
import "./tasks.css"

export type View = "Chat" | "Board" | "Queue"
type Controls = { s: State; dispatch: Dispatch<Action>; go: (id: Id) => void }
const clock = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })

export function TaskForm({ s, conv, room, quote, cancel, create }: {
  s: State; conv: Conv; room: Conv; quote?: Reply; cancel: () => void
  create: (action: Extract<TaskAction, { type: "createTask" }>) => void
}) {
  const source = quote && replySource(s, conv.id, quote)
  const excerpt = source && quote ? quoteText(source.text, quote) : ""
  const [description, setDescription] = useState(excerpt)
  const agents = room.participants.filter(id => !isHuman(id))
  const tasks = tasksOf(s, room.squadId).filter(c => c.task.status !== "Done")
  const initial = source && agents.includes(source.authorId) ? source.authorId :
    conv.participants.find(id => agents.includes(id)) ?? agents[0]
  return <form onSubmit={e => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const ids = (name: string) => data.getAll(name).map(String)
    const title = String(data.get("title")).trim()
    if (!title || !ids("agent").length) { e.currentTarget.querySelector("output")!.textContent = "Add a title and choose at least one specialist."; return }
    const submitter = (e.nativeEvent as SubmitEvent).submitter
    create({ type: "createTask", convId: conv.id, title, description, queue: submitter?.id === "create-queued",
      agents: ids("agent"), dependencies: ids("dependency"), quote, at: clock() })
  }}>
    {source && <blockquote className="task-source">{nameOf(source.authorId)} · {excerpt}</blockquote>}
    <label>Task title<input name="title" required maxLength={120} defaultValue={excerpt.trim().split("\n")[0].replace(/^[#\s-]+|[*`]/g, "").slice(0, 90)} placeholder="What should the squad do?" /></label>
    <label>Description · Markdown<textarea rows={4} value={description} onChange={e => setDescription(e.target.value)}
      placeholder="Add context, acceptance criteria or code…" /></label>
    {description && <details><summary>Preview description</summary><Markdown text={description} /></details>}
    <fieldset><legend>Assign specialists</legend>
      {agents.map(id => <label key={id} className="opt"><input type="checkbox" name="agent" value={id} defaultChecked={initial === id} />
        {nameOf(id)} · {people[id].role}</label>)}
    </fieldset>
    {!!tasks.length && <details><summary>Wait for another task (optional)</summary>
      {tasks.map(c => <label className="opt" key={c.id}><input type="checkbox" name="dependency" value={c.id}/>{c.task.title}</label>)}
    </details>}
    <p className="muted small">Everyone in this squad room can read the task{source ? " and the quote above" : ""}. Queuing does not authorize a run.</p>
    <output role="alert" />
    <div className="modal-foot"><button type="button" className="btn ghost" onClick={cancel}>Cancel</button>
      <button type="submit" className="btn primary">Create task</button>
      <button type="submit" id="create-queued" className="btn">Create &amp; queue</button></div>
  </form>
}

export function TaskPanel({ s, task: c, dispatch, go }: Controls & { task: TaskChat }) {
  const { task } = c
  const tasks = tasksOf(s, c.squadId)
  const parent = tasks.find(t => t.id === task.parent)
  const run = s.runs[c.squadId]
  const locked = run && !run.finished
  return <section className="task-panel">
    {task.description && <Markdown text={task.description} />}
    <div className="task-line">
      <strong>{task.status}</strong>
      {specialists(c).map(nameOf).join(" · ")}
      {parent && <button className="btn ghost" onClick={() => go(parent.id)}>Parent: {parent.task.title}</button>}
      {waitingFor(c, tasks).map(t => <button key={t.id} className="btn ghost" onClick={() => go(t.id)}>Waiting for {t.task.title}</button>)}
      {["Backlog", "Queued"].includes(task.status) && <button disabled={locked} className="btn" onClick={() =>
        dispatch({type:"moveTask", id:c.id, status: task.status === "Backlog" ? "Queued" : "Backlog"})}>
        {task.status === "Backlog" ? "Add to queue" : "Move to backlog"}</button>}
    </div>
  </section>
}

const columns = ["Backlog", "Queued", "Running", "Needs input", "Done"] as const

export function TaskWorkspace({s, squadId, view, dispatch, go}: Controls & { squadId: Id; view: "Board" | "Queue" }) {
  const tasks = tasksOf(s, squadId)
  const run = s.runs[squadId]
  const locked = run && !run.finished
  const [review, setReview] = useState(false)
  const [drag, setDrag] = useState<Id>()
  const queued = tasks.filter(c => c.task.status === "Queued")
  const ready = queued.filter(c => !waitingFor(c, tasks).length)
  const open = (c: TaskChat) => <button className="task-title" onClick={() => go(c.id)}>{c.task.title}</button>
  const move = (id: Id, status: "Backlog" | "Queued", before?: Id) => dispatch({ type:"moveTask", id, status, before })
  const lane = (status: typeof columns[number]) => {
    const list = tasks.filter(c => c.task.status === status)
    const editable = !locked && (status === "Backlog" || status === "Queued")
    return <section key={status} className="task-lane" data-drop={!!drag && editable}
      onDragOver={e => { if (editable) e.preventDefault() }}
      onDrop={e => {
        if (!drag || !editable) return
        e.preventDefault()
        const before = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[data-task]")).find(el => {
          const rect = el.getBoundingClientRect()
          return e.clientY < rect.y + rect.height / 2
        })
        move(drag, status, before?.dataset.task)
        setDrag(undefined)
      }}>
      <h2>{status} <span>{list.length}</span></h2>
      {list.map((c, i) => {
        const waits = waitingFor(c, tasks)
        return <article key={c.id} data-task={c.id} className="task-card" draggable={editable}
          onDragStart={e => { e.dataTransfer.setData("text/plain", c.id); setDrag(c.id) }}
          onDragEnd={() => setDrag(undefined)}>
          {open(c)}
          <small>{specialists(c).map(nameOf).join(" · ")}</small>
          {!!waits.length && <p>Waiting for {waits.map(t => t.task.title).join(", ")}</p>}
          {status === "Needs input" && <p>{c.task.question}</p>}
          {editable && <div className="task-line">
            <button className="act" onClick={() => move(c.id, status === "Queued" ? "Backlog" : "Queued")}>{status === "Queued" ? "Backlog" : "Queue"}</button>
            <button className="act" aria-label={`Move ${c.task.title} up`} disabled={!i} onClick={() => move(c.id, status, list[i-1].id)}>↑</button>
            <button className="act" aria-label={`Move ${c.task.title} down`} disabled={i === list.length-1} onClick={() => move(c.id, status, list[i+2]?.id)}>↓</button>
          </div>}
        </article>
      })}
      {!list.length && <small>{editable ? "Drop a task here" : "No tasks"}</small>}
    </section>
  }
  return <div className="task-workspace">
    {view === "Board" ? <>
      <p className="muted">Drag to prioritize Backlog and Queued, or use the arrows. Open a task to talk to its specialists.</p>
      <div className="task-board">{columns.map(lane)}</div>
    </> : <>
      {run && <section className="run">
        <span className="eyebrow">Simulation · authorized by {nameOf(run.by)}</span>
        <h2>{run.finished ? "Run summary" : "Running in the background"}</h2>
        <p>{run.completed.length} of {run.ids.length} completed · {run.elapsed} simulated hours · no real changes</p>
        {run.ids.map(id => tasks.find(t => t.id === id)).map(c => c && <div className="task-line" key={c.id}>
          {open(c)} <small>{run.completed.includes(c.id) ? "Done" : c.task.question && c.task.status === "Needs input" ? c.task.question : c.task.status}</small>
        </div>)}
        {locked && <div className="task-line">
          <button className="btn" onClick={() => dispatch({type:"advance", squadId})}>Advance 1 hour</button>
          <button className="btn primary" onClick={() => dispatch({type:"advance", squadId, finish:true})}>Fast-forward to summary</button>
        </div>}
      </section>}
      {!locked && <section className="run">
        <h2>Background work</h2>
        <p className="muted">The simulation advances every {batchMs / 1000} seconds, even in another chat. Keep this tab open. Reloading resets it.</p>
        <p>{queued.length ? `${ready.length} ready · ${queued.length - ready.length} waiting on dependencies` : "Add tasks from the board to plan a run."}</p>
        {!review ? <button className="btn primary" disabled={!ready.length} onClick={() => setReview(true)}>Review queue</button> :
          <form onSubmit={e => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            dispatch({ type:"authorize", squadId, now:Date.now(), hours:Number(data.get("hours")), concurrency:Number(data.get("concurrency")) })
            setReview(false)
          }}>
            <ol>{queued.map(c => <li key={c.id}>{c.task.title} · {specialists(c).map(nameOf).join(", ")}</li>)}</ol>
            <div className="task-line">
              <label>Time limit (simulated hours) <input type="number" name="hours" min="1" max="12" required defaultValue={4}/></label>
              <label>Parallel tasks <input type="number" name="concurrency" min="1" max="4" required defaultValue={2}/></label>
            </div>
            <p className="muted">One simulated hour per task. Specialists take one task at a time. Blocked work pauses; independent work continues. No tools, spending or real scheduling.</p>
            <div className="task-line"><button type="button" className="btn ghost" onClick={() => setReview(false)}>Cancel</button>
              <button type="submit" disabled={!ready.length} className="btn primary">Authorize simulation</button></div>
          </form>}
      </section>}
      <div className="task-queue">{(["Running", "Needs input", "Queued"] as const).filter(status =>
        status === "Queued" || tasks.some(c => c.task.status === status)).map(lane)}</div>
    </>}
  </div>
}
