import { Cross2Icon } from "@radix-ui/react-icons"
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { agentColor } from "./AgentProfile"
import { ComposerSurface, CopyDraft, DeltaLink, SendAction } from "./ComposerSurface"
import { Dock } from "./Dock"
import { IconButton } from "./IconButton"
import { SessionBriefing } from "./MemoryChat"
import { Modal } from "./Modal"
import { Reveal } from "./motion"
import { Picker } from "./Picker"
import { OutgoingMessage } from "./OutgoingMessage"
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
  const heading = useId()
  const validation = useId()
  const input = useRef<HTMLTextAreaElement>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const key = specialist ? `${scope}.new.${specialist.id}` : `${scope}.new`
  const [form, setForm] = useState(() => saved(key, empty))
  const [projects, setProjects] = useState<Project[]>()
  const [projectError, setProjectError] = useState(false)
  const [busy, setBusy] = useState(false)
  const wasBusy = useRef(false)
  const [replacing, setReplacing] = useState(false)
  const [error, setError] = useState("")
  const [attempted, setAttempted] = useState(false)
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
  const draft = !!form.prompt.trim()
  const problem = !attempted || busy ? "" :
    form.pending ? "Check Delta before trying again." :
    !title ? "Enter a title to continue." :
    form.project && !project ? projects ? "Choose an available project or No repository." : "Wait for projects to load." :
    external && !agent ? "Choose an available model." : ""

  useEffect(() => {
    input.current?.focus()
    const controller = new AbortController()
    get<Project[]>("projects", controller.signal)
      .then(data => setProjects(data ?? []))
      .catch(() => { if (!controller.signal.aborted) { setProjects([]); setProjectError(true) } })
    return () => controller.abort()
  }, [])

  useLayoutEffect(() => {
    if (wasBusy.current && !busy) input.current?.focus()
    wasBusy.current = busy
  }, [busy])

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

  const projectPicker = <Picker label="Project" compact disabled={busy || replacing} value={form.project || noRepo}
      loading={!projects} loadError={projectError ? "Repositories unavailable." : undefined}
      placeholder={projects ? "Saved project unavailable" : "Finding saved project…"}
      choices={[{ id: noRepo, name: "No repository" },
        ...(projects ?? []).map(p => ({ id: p.id, name: p.name, detail: p.branch }))]}
      onChange={id => edit({ project: id === noRepo ? "" : id })} />
  const feedback = <>
    {form.pending && !busy && <div className="next">
      <strong>Creation may have succeeded</strong>
      {form.partial ? <DeltaLink href={`delta://thread/${form.partial}`}>Check the partially created thread in Delta</DeltaLink> :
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
      <DeltaLink href={`delta://thread/${specialist.template}`}>Open new template</DeltaLink>
      <button type="button" className="btn" onClick={() => edit({ configureTemplate: undefined })}>I’ve configured it</button>
    </div>}
  </>

  if (specialist) return <Dock composer={
    <form className="composer" onSubmit={e => { e.preventDefault(); void create() }}>
      <Reveal show={!busy && (!!error || (!!form.project && !!projects && !project))}>
        <p className="composer-status" role="alert">{error || "Saved project unavailable. Choose another or select No repository."}</p>
      </Reveal>
      {!busy && <p className="composer-status">{!specialist.model && "Sessions inherit the template’s sharing. "}
        Sending to Delta can start a billable turn.{project && " Uses an isolated worktree."}</p>}
      <ComposerSurface scope={scope} thread={mentionThread} inputRef={input}
        required maxLength={10000} readOnly={busy} disabled={replacing} value={busy ? "" : form.prompt}
        aria-label="First message" placeholder={`Message ${specialist.name}…`}
        edit={prompt => edit({ prompt })}
        actions={<>
          {!busy && <button className="btn ghost composer-cancel" type="button" disabled={replacing} onClick={close}>Cancel</button>}
          {!busy && form.prompt && <CopyDraft text={form.prompt} failed={() => setError("Select the draft and copy it manually.")} />}
          <SendAction disabled={!ready || form.pending} />
        </>}>
        {!busy && <>
          <SessionBriefing project={projectPicker} agent={specialist} text={form.prompt} />
          {feedback}
        </>}
      </ComposerSurface>
    </form>
  }>
    {busy ? <div className="thread live-transcript">
      <div className="transcript-flow">
        <OutgoingMessage text={form.prompt} />
        <p className="session-start-waiting hint" role="status">Starting your session…</p>
      </div>
    </div> : <section className="live-start session-start">
      <span className="profile-avatar" data-color={agentColor(specialist.id)} aria-hidden="true">
        {specialist.name.trim().charAt(0).toUpperCase() || "A"}
      </span>
      <h2>New chat with {specialist.name}</h2>
    </section>}
  </Dock>

  return <Modal className="new-conversation" labelledBy={heading} onCancel={() => { if (!busy) close() }}>
    <form className="modal-in" noValidate onSubmit={e => {
      e.preventDefault()
      if (busy) return
      if (!ready || form.pending) {
        setAttempted(true)
        if (!title && !form.pending) titleInput.current?.focus()
      } else void create()
    }}>
      <div className="new-conversation-heading">
        <h2 id={heading}>New conversation</h2>
        <IconButton label="Close" tip="Close" disabled={busy} onClick={close}><Cross2Icon aria-hidden="true" /></IconButton>
      </div>
      <label className="conversation-title">Title
        <input ref={titleInput} required maxLength={120} value={form.title} disabled={busy}
          aria-invalid={!!problem && !title || undefined} aria-describedby={problem && !title ? validation : undefined}
          onChange={e => edit({ title: e.target.value })} placeholder="Give this conversation a title" />
      </label>
      <div className="conversation-message">
        <label htmlFor="ordinary-first-message">First message · optional</label>
        <ComposerSurface scope={scope} thread={mentionThread} id="ordinary-first-message" inputRef={input}
          value={form.prompt} disabled={busy} maxLength={16384} edit={prompt => edit({ prompt })}
          placeholder="What are we working on?" autoFocus via={!external && draft}
          actions={<>
            {form.prompt && <CopyDraft text={form.prompt} failed={() => setError("Select the draft and copy it manually.")} />}
            {draft && !external ? <SendAction disabled={busy} unavailable={!ready || form.pending} /> :
              <button type="submit" className="btn primary conversation-create" disabled={busy}
                aria-disabled={!ready || form.pending || undefined}>
                {busy ? "Creating…" : external ? "Create empty thread" : "Create conversation"}
              </button>}
          </>} />
      </div>
      <div className="composer-pickers">
        {projectPicker}
        <Picker label="Model" compact disabled={busy} value={form.model || "default"} placeholder="Delta default"
          choices={[{ id: "default", name: "Delta default", detail: "Automatic" }, ...choices]}
          onChange={model => edit({ model: model === "default" ? "" : model })} />
      </div>
      <div className="conversation-hints">
        <Reveal show={external && !!handoff}>
          <p className="hint">Atelier creates an empty thread. Select {handoff} in Delta before sending. Your message stays here as a draft.</p>
        </Reveal>
        <Reveal show={!!project}>
          <p className="hint">Uses the latest commit in an isolated worktree. Local edits stay put.</p>
        </Reveal>
        <Reveal show={!external && draft}>
          <p className="hint">Sends as the Atelier agent and can start a billable turn. Delta’s default visibility applies, and thread participants can see it.</p>
        </Reveal>
        <Reveal show={!!problem || !!error}>
          <p id={validation} role="alert">{error || problem}</p>
        </Reveal>
      </div>
      {feedback}
    </form>
  </Modal>
}
