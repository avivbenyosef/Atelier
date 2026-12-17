import { useEffect, useRef, useState } from "react"
import { SessionBriefing } from "./MemoryChat"
import { Picker } from "./Picker"
import { OutgoingMessage } from "./OutgoingMessage"
import { MentionComposer } from "./MentionComposer"
import { get, write, save, saved, type Model, type Project, type Setup, type Thread, type Specialist, type Session } from "./workspace"

const empty: Setup = { project: "", title: "", model: "", prompt: "" }
const noRepo = "no-repository"

type CreationProps = {
  scope: string
  mentionThread?: string
  close: () => void
  created: (thread: Thread, prompt: string, handoff?: string, session?: Session, brief?: Specialist) => void
}

type Mode =
  | { catalog: Model[]; specialist?: never; setBusy?: never; replaced?: never }
  | { catalog?: never; specialist: Specialist; setBusy: (busy: boolean) => void; replaced: (next: Specialist) => void }

export function NewConversation({ scope, mentionThread, catalog = [], close, created, specialist, replaced, setBusy: lock }: CreationProps & Mode) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const key = specialist ? `${scope}.new.${specialist.id}` : `${scope}.new`
  const [form, setForm] = useState(() => saved(key, empty))
  const [projects, setProjects] = useState<Project[]>()
  const [busy, setBusy] = useState(false)
  const [replacing, setReplacing] = useState(false)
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
  // The label is catalog metadata, not a destination for private chat text.
  const title = specialist ? specialist.name : form.title.trim()
  const blocked = !!specialist && !specialist.model && form.blockedTemplate === specialist.template
  const configure = !!specialist && !specialist.model && form.configureTemplate === specialist.template
  const ready = (!form.project || project) && !busy && !replacing && !blocked && !configure && title &&
    (!external || agent) && (!specialist || form.prompt.trim())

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

  async function replaceTemplate() {
    if (!specialist || !replaced || busy || replacing) return
    setReplacing(true)
    lock(true)
    setError("")
    try {
      const response = await write(scope, `agents/${specialist.id}/replace-template`, JSON.stringify({
        approved: true, version: specialist.version, template: specialist.template,
      }))
      const result = await response.json()
      if (!response.ok) {
        setError(result.error)
        return
      }
      replaced(result)
      edit({ pending: false, partial: undefined, blockedTemplate: undefined, configureTemplate: result.template })
    } catch {
      setError("Replacement not confirmed. Reload Atelier and check the agent profile before retrying.")
    } finally {
      setReplacing(false)
      lock(false)
    }
  }

  async function create(resume?: string) {
    if (!ready || (form.pending && !resume)) return
    setBusy(true)
    lock?.(true)
    edit({ pending: true })
    const model = external ? "" : form.model.trim()
    let handedOff = false
    try {
      const path = specialist ? `agents/${specialist.id}/sessions` : "threads"
      const sessionTitle = specialist ? `${title} · ${new Date().toLocaleString(undefined, {
        month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
      })}` : title
      const result = await write(scope, path, JSON.stringify({
        project: project?.id, title: sessionTitle, model: specialist ? undefined : model, version: specialist?.version,
        template: specialist?.template, resume,
      }))
      if (!result.headers.get("content-type")?.includes("application/json")) {
        setError(await result.text())
        return
      }
      const data = await result.json()
      if (!result.ok || !data.id) {
        if (specialist && data.code === "template_history") {
          edit({ pending: false, blockedTemplate: specialist.template })
        } else {
          edit({ pending: !!resume || result.status !== 400, partial: data.id || resume })
        }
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
      created(data, form.prompt, handoff, data.session, specialist)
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
    <Picker label="Project" disabled={busy || replacing} value={form.project || noRepo}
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
      {specialist && !specialist.model && form.partial && <>
        <p>Atelier can check that this is an empty subthread of {specialist.name} before sending your draft.</p>
        <button type="button" className="btn primary" disabled={!ready} onClick={() => create(form.partial)}>Use existing session and send</button>
      </>}
      <button type="button" className="btn" disabled={replacing} onClick={() => edit({ pending: false, partial: undefined })}>I checked · allow another attempt</button>
    </div>}
    {!busy && specialist && !specialist.model && (blocked || form.pending) && <details className="next">
      <summary>Replace template</summary>
      <p>Create a blank Delta root for {specialist.name}. Existing chats, memory, AGENT.md and this draft stay intact.
        The old root stays in Delta. You’ll need to select the agent and model again.
        {!specialist.personal && " This changes the template for everyone using this agent."}</p>
      <button type="button" className="btn" disabled={replacing} onClick={replaceTemplate}>
        {replacing ? "Replacing…" : "Create and link blank template"}
      </button>
    </details>}
    {specialist && configure && <div className="next">
      <strong>Configure {specialist.name} in Delta</strong>
      <p>Select the agent and model on the new template. Leave it empty, then return here to send your draft.</p>
      <a href={`delta://thread/${specialist.template}`}>Open new template ↗</a>
      <button type="button" className="btn" onClick={() => edit({ configureTemplate: undefined })}>I’ve configured it</button>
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
      <MentionComposer scope={scope} thread={mentionThread} inputRef={input}
        rows={4} required maxLength={10000} disabled={busy || replacing} value={busy ? "" : form.prompt}
        aria-label="First message" placeholder={`Message ${specialist.name}…`}
        edit={prompt => edit({ prompt })}
        onKeyDown={e => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
            e.preventDefault()
            e.currentTarget.form?.requestSubmit()
          }
        }} />
      {feedback}
      {!busy && !!form.prompt.trim() && <SessionBriefing agent={specialist} text={form.prompt} />}
      <div className="composer-row">
        <button className="btn ghost" type="button" disabled={busy || replacing} onClick={close}>Cancel</button>
        <button className="btn primary" type="submit" disabled={!ready || form.pending}>{busy ? "Starting…" : "Send"}</button>
      </div>
      <p className="hint">{!specialist.model && "Subthreads inherit the template’s sharing. "}Sending to Delta can start a billable turn.</p>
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
      <div className="first-message">
        <label htmlFor="ordinary-first-message">First message · optional</label>
        <MentionComposer scope={scope} thread={mentionThread} id="ordinary-first-message" rows={4}
          value={form.prompt} disabled={busy} maxLength={16384} edit={prompt => edit({ prompt })}
          placeholder="What are we working on?" />
      </div>
      {!external && form.prompt.trim() && <p className="hint">This sends as the Atelier agent, visible to the thread’s participants, and can start a billable turn. Delta’s default visibility applies.</p>}
      {feedback}
      <div className="modal-foot">
        <button type="button" className="btn ghost" disabled={busy} onClick={close}>Close</button>
        <button type="submit" className="btn primary" disabled={!ready || form.pending}>
          {busy ? "Creating…" : external ? "Create empty thread" : form.prompt.trim() ? "Create & send" : "Create conversation"}
        </button>
      </div>
    </form>
  </dialog>
}
