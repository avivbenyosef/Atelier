import { useEffect, useRef, useState } from "react"
import { Picker } from "./Picker"
import { OutgoingMessage } from "./OutgoingMessage"
import { briefing, get, write, save, saved, type Model, type Project, type Setup, type Thread, type Specialist, type Session } from "./workspace"

const empty: Setup = { project: "", title: "", model: "", prompt: "" }
const noRepo = "no-repository"

type CreationProps = {
  scope: string
  close: () => void
  created: (thread: Thread, prompt: string, handoff?: string, session?: Session) => void
}

export function sessionLabel(prompt: string) {
  const chars = Array.from(prompt.trim().replace(/\s+/g, " "))
  return chars.length > 60 ? chars.slice(0, 59).join("") + "…" : chars.join("")
}

type Mode =
  | { catalog: Model[]; specialist?: never; setBusy?: never }
  | { catalog?: never; specialist: Specialist; setBusy: (busy: boolean) => void }

export function NewConversation({ scope, catalog = [], close, created, specialist, setBusy: lock }: CreationProps & Mode) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const key = specialist ? `${scope}.new.${specialist.id}` : `${scope}.new`
  const [form, setForm] = useState(() => saved(key, empty))
  const [projects, setProjects] = useState<Project[]>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [models] = useState(() => new Set(saved<string[]>(`${scope}.models`, [])))
  const modelIDs = [...new Set([form.model, ...models].filter(Boolean))]
  const byID = new Map(catalog.map(m => [m.id, m]))
  const external = !specialist && form.model.startsWith("agent:")
  const agent = external ? byID.get(form.model) : undefined
  const handoff = agent && `${agent.provider} · ${agent.name}`
  const choices = [...new Set([...modelIDs, ...byID.keys()])].map(id => {
    const model = byID.get(id)
    return { id, name: model?.name ?? id, detail: model?.provider ?? (models.has(id) ? "Recent" : "Custom") }
  })
  const project = projects?.find(p => p.id === form.project)
  const title = specialist ? sessionLabel(form.prompt) : form.title.trim()
  const ready = (!form.project || project) && !busy && !form.pending && title && (!external || agent)

  useEffect(() => {
    const modal = dialog.current
    modal?.showModal()
    input.current?.focus()
    const controller = new AbortController()
    get<Project[]>("projects", controller.signal)
      .then(data => setProjects(data ?? []))
      .catch(() => { if (!controller.signal.aborted) setProjects([]) })
    return () => { controller.abort(); modal?.close() }
  }, [])

  function edit(fields: Partial<Setup>) {
    const next = { ...form, ...fields }
    setForm(next)
    setError(save(key, next) ? "" : "Browser storage unavailable. Keep this page open.")
  }

  async function create() {
    if (!ready) return
    setBusy(true)
    lock?.(true)
    edit({ pending: true })
    const model = external ? "" : form.model.trim()
    let handedOff = false
    try {
      const path = specialist ? `agents/${specialist.id}/sessions` : "threads"
      const result = await write(scope, path, JSON.stringify({
        project: project?.id, title, model: specialist ? undefined : model, version: specialist?.version,
      }))
      if (!result.headers.get("content-type")?.includes("application/json")) {
        setError(await result.text())
        return
      }
      const data = await result.json()
      if (!result.ok || !data.id) {
        edit({ pending: result.status !== 400, partial: data.id })
        setError(data.error || "Couldn't confirm creation.")
        return
      }
      if (model && !specialist) save(`${scope}.models`, modelIDs.slice(0, 8))
      if (specialist && (!data.session || data.session.agentId !== specialist.id ||
          data.session.threadId !== data.id || data.session.version !== specialist.version)) {
        edit({ pending: true, partial: data.id })
        setError("Session binding not confirmed. Nothing sent.")
        return
      }
      // The chat owns the busy state once delivery begins.
      created(data, specialist ? briefing(specialist, form.prompt) : form.prompt, handoff, data.session)
      handedOff = true
      save(key, null)
    } catch {
      setError("Lost contact with Atelier. Creation may have succeeded.")
    } finally {
      setBusy(false)
      if (!handedOff) lock?.(false)
    }
  }

  const projectPicker = <>
    <Picker label="Project" disabled={!!busy} value={form.project || noRepo}
      placeholder={projects ? "Select a repository or clear selection" : "Finding saved repository…"}
      choices={[{ id: noRepo, name: "No repository" },
        ...(projects ?? []).map(p => ({ id: p.id, name: p.name, detail: p.branch }))]}
      onChange={id => edit({ project: id === noRepo ? "" : id })} />
    {form.project && projects && !project && <p role="alert">Saved project unavailable. Choose another or select No repository.</p>}
    {!form.project && !projects?.length && <p className="hint">{projects ? "No repositories available." : "Finding repositories…"}</p>}
  </>
  const feedback = <>
    {error && <p role="alert">{error}</p>}
    {form.pending && !busy && <div className="next">
      {form.partial ? <a href={`delta://thread/${form.partial}`}>Check the partially created thread in Delta ↗</a> :
        <p>Check Delta for a new thread before trying again. Atelier won’t retry automatically.</p>}
      <button type="button" className="btn" onClick={() => edit({ pending: false, partial: undefined })}>I checked · allow another attempt</button>
    </div>}
  </>

  if (specialist) return <>
    <section className="thread">
      {busy ? <OutgoingMessage text={form.prompt} /> : <div className="live-start">
        <h2>New chat with {specialist.name}</h2>
        <p>{project ? "Your first message starts a session in an isolated worktree." : "Start with a message. Add a repository if you need one."}</p>
      </div>}
    </section>
    <form className="composer session-compose" onSubmit={e => { e.preventDefault(); void create() }}>
      {projectPicker}
      <textarea ref={input} rows={4} required maxLength={10000} disabled={busy} value={busy ? "" : form.prompt}
        aria-label="First message" placeholder={`Message ${specialist.name}…`}
        onChange={e => edit({ prompt: e.target.value })}
        onKeyDown={e => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
            e.preventDefault()
            e.currentTarget.form?.requestSubmit()
          }
        }} />
      {feedback}
      <div className="composer-row">
        <button className="btn ghost" type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="btn primary" type="submit" disabled={!ready}>{busy ? "Starting…" : "Send"}</button>
      </div>
      <details className="agent-brief">
        <summary>Includes AGENT.md · v{specialist.version}{specialist.model && ` · ${specialist.model}`}</summary>
        <pre>{briefing(specialist, form.prompt)}</pre>
      </details>
      <p className="hint">{specialist.personal ? "Anyone you invite can see the briefing." :
        "Thread participants can see the briefing."} Sending starts a potentially billable Delta turn.</p>
    </form>
  </>

  return <dialog ref={dialog} className="modal" aria-labelledby="new-heading"
    onCancel={e => { e.preventDefault(); if (!busy) close() }}>
    <form className="modal-in" onSubmit={e => { e.preventDefault(); void create() }}>
      <h2 id="new-heading">New conversation</h2>
      {projectPicker}
      {project && <p className="hint">Starts from the latest commit in an isolated worktree. Local edits stay put.</p>}
      <label>Title<input required maxLength={120} value={form.title} disabled={busy}
        onChange={e => edit({ title: e.target.value })} placeholder="Investigate checkout latency" /></label>
      <Picker label="Model" disabled={busy} value={form.model || "default"} placeholder="Delta default"
        choices={[{ id: "default", name: "Delta default", detail: "Automatic" }, ...choices]}
        onChange={model => edit({ model: model === "default" ? "" : model })} />
      {external ? <p className="hint">{handoff
        ? `Atelier creates an empty thread. Select ${handoff} in Delta before sending. Your message stays here as a draft.`
        : "This external agent is no longer listed. Choose another model."}</p> :
        <p className="hint">For a Personal Runner, leave the message blank and choose the runner in Delta.</p>}
      <label>First message · optional
        <textarea rows={4} value={form.prompt} disabled={busy} maxLength={16384}
          onChange={e => edit({ prompt: e.target.value })} placeholder="What are we working on?" />
      </label>
      {!external && form.prompt.trim() && <p className="hint">This sends as the Atelier agent, visible to the thread’s participants, and can start a billable turn. Delta’s default visibility applies.</p>}
      {feedback}
      <div className="modal-foot">
        <button type="button" className="btn ghost" disabled={busy} onClick={close}>Close</button>
        <button type="submit" className="btn primary" disabled={!ready}>
          {busy ? "Creating…" : external ? "Create empty thread" : form.prompt.trim() ? "Create & send" : "Create conversation"}
        </button>
      </div>
    </form>
  </dialog>
}
