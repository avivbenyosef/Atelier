import { ArrowTopRightIcon, ChevronDownIcon, ChevronRightIcon, Cross2Icon, PlusIcon } from "@radix-ui/react-icons"
import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent, type ReactNode } from "react"
import { agentColor } from "./AgentProfile"
import { DialogBody } from "./DialogBody"
import { IconButton } from "./IconButton"
import { MemoryProfile } from "./MemoryProfile"
import { Modal } from "./Modal"
import { Reveal } from "./motion"
import { Picker } from "./Picker"
import { Segmented } from "./Segmented"
import { write, type Model, type Specialist, type Thread } from "./workspace"

const views = [
  { value: "overview", label: "Overview" },
  { value: "settings", label: "Settings" },
  { value: "memory", label: "Memory" },
] as const
type View = typeof views[number]["value"] | "review"
type Field = "name" | "role" | "instructions" | "template"

export function SpecialistDialog({ scope, profile, threads, models, close, saved, start }: {
  scope: string
  models: Model[]
  profile?: Specialist
  threads: Thread[]
  close: () => void
  saved: (profile: Specialist) => void
  start: (profile: Specialist) => void
}) {
  const heading = useId()
  const form = useId()
  const reviewOpened = useRef(-Infinity)
  const [view, setView] = useState<View>(profile ? "overview" : "settings")
  const [personal, setPersonal] = useState(profile?.personal ?? true)
  const audience = personal ? "Personal" : "Organization"
  const [name, setName] = useState(profile?.name ?? "")
  const [role, setRole] = useState(profile?.role ?? "")
  const [instructions, setInstructions] = useState(profile?.instructions ?? "")
  const [model, setModel] = useState(profile?.model ?? "")
  const choices = models.filter(m => !m.id.startsWith("agent:")).map(m => ({ id: m.id, name: m.name, detail: m.provider }))
  if (model && !choices.some(m => m.id === model)) choices.unshift({ id: model, name: model, detail: "Custom" })
  const [link, setLink] = useState(false)
  const [template, setTemplate] = useState(profile?.template ?? "")
  const [history, setHistory] = useState<Specialist[]>()
  const [historyBusy, setHistoryBusy] = useState(false)
  const [historyError, setHistoryError] = useState("")
  const [saving, setSaving] = useState(false)
  const [approved, setApproved] = useState<Specialist>()
  const [error, setError] = useState("")
  const [checked, setChecked] = useState(false)
  const [partial, setPartial] = useState<Thread>()
  const candidates = partial && !threads.some(t => t.id === partial.id) ? [partial, ...threads] : threads
  const path = profile ? `agents/${profile.id}` : "agents"
  const busy = saving || !!approved
  const modelName = (id?: string) => id ? models.find(m => m.id === id)?.name ?? id : "Use template"

  const fieldErrors: Record<Field, string> = {
    name: name.trim() ? "" : "Enter a name.",
    role: role.trim() ? "" : "Enter a role.",
    instructions: !instructions.trim() ? "Enter instructions." :
      new TextEncoder().encode(instructions).length > 16000 ? "Keep instructions within 16 KB." : "",
    template: link && !template ? "Choose an empty Delta thread." : "",
  }

  function navigate(next: View) {
    if (next === "review") reviewOpened.current = performance.now()
    setError("")
    setView(next)
  }

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setChecked(true)
    const invalid = (Object.keys(fieldErrors) as Field[]).find(field => fieldErrors[field])
    if (invalid) {
      event.currentTarget.querySelector<HTMLElement>(`[name="${invalid}"], [data-field="${invalid}"] button`)?.focus()
    } else navigate("review")
  }

  function errorFor(field: Field) {
    return <Reveal show={checked && !!fieldErrors[field]}>
      <p id={`${form}-${field}`} role="alert">{fieldErrors[field]}</p>
    </Reveal>
  }

  function fieldProps(field: Field) {
    const invalid = checked && !!fieldErrors[field]
    return { name: field, "aria-invalid": invalid || undefined, "aria-describedby": invalid ? `${form}-${field}` : undefined }
  }

  async function loadHistory() {
    if (history || historyBusy) return
    setHistoryBusy(true)
    setHistoryError("")
    try {
      const response = await fetch(`/api/${path}/history`, { headers: { "X-Atelier": scope } })
      if (!response.ok) throw new Error()
      setHistory(await response.json())
    } catch { setHistoryError("Could not load the approved versions.") }
    finally { setHistoryBusy(false) }
  }

  function restore(version: Specialist) {
    setName(version.name)
    setRole(version.role)
    setInstructions(version.instructions)
    setModel(version.model ?? "")
    navigate("settings")
  }

  async function approve() {
    if (view !== "review" || busy || performance.now() - reviewOpened.current < 550) return
    setSaving(true)
    setError("")
    try {
      const response = await write(scope, path, JSON.stringify({
        name: name.trim(), role: role.trim(), instructions, model, approved: true, personal,
        version: profile?.version ?? 0, template: link || profile ? template : "",
      }))
      const result = await response.json()
      if (!response.ok) {
        if (!profile && !link && result.id) {
          // Retry against the thread Delta already created, never create a duplicate.
          setPartial({ id: result.id, title: `Atelier · ${name.trim()}` })
          setTemplate(result.id)
          setLink(true)
        }
        setError(result.error)
        setView("settings")
        return
      }
      setApproved(result)
    } catch {
      setError("Save not confirmed. Check Delta and reload before trying again.")
    } finally { setSaving(false) }
  }

  const finish = useEffectEvent((result: Specialist) => saved(result))
  useEffect(() => {
    if (!approved) return
    const timer = window.setTimeout(() => finish(approved), 320)
    return () => window.clearTimeout(timer)
  }, [approved])

  return <Modal className="specialist" labelledBy={heading} onCancel={() => { if (!busy) close() }}>
    <div className="dialog-card">
      <header className="profile-heading">
        <span className="profile-avatar" data-color={profile && agentColor(profile.id)} aria-hidden="true">
          {profile ? profile.name.charAt(0).toUpperCase() : <PlusIcon width={24} height={24} />}
        </span>
        <div>
          <h2 id={heading}>{profile?.name ?? "New agent"}</h2>
          <p className="muted">{profile ? <>
            <span className="profile-role" title={profile.role}>{profile.role}</span><span> · {audience}</span>
          </> : "Set up an agent for Atelier"}</p>
        </div>
        <IconButton label="Close profile" className="profile-close" disabled={busy} onClick={close}><Cross2Icon /></IconButton>
      </header>
      {profile && <div className="profile-nav" hidden={view === "review"}>
        <Segmented label="Profile view" value={view === "review" ? "settings" : view} options={views} onChange={navigate} />
      </div>}
      <DialogBody view={view === "review" ? views.length : views.findIndex(item => item.value === view)}>
        {profile && view === "overview" ? <div className="profile-rows">
          <Disclosure title="Model" value={modelName(profile.model)}>
            <p>{profile.model ? "New sessions start fresh with this Delta model and AGENT.md instead of forking the template." :
              "Configure the agent and model in Delta. New sessions are subthreads and inherit the template’s sharing."}
              {" "}Keep the template empty{personal ? " and local. Sessions stay private." : "."}</p>
            <a className="dialog-link" href={`delta://thread/${profile.template}`}>Configure in Delta <ArrowTopRightIcon /></a>
          </Disclosure>
          <Disclosure title="Instructions" value={`AGENT.md · v${profile.version}`} className="agent-brief"
            label={`View instructions · v${profile.version}`}>
            <p>Sent with the first message in a new session. Keep secrets and private notes out.</p>
            <pre tabIndex={0}>{profile.instructions}</pre>
            <Disclosure title="Version history" onOpen={loadHistory}>
              {historyBusy && <p role="status">Loading versions…</p>}
              <Reveal show={!!historyError}>
                <p role="alert">{historyError}</p>
                <button className="btn ghost" type="button" onClick={loadHistory}>Retry</button>
              </Reveal>
              <Reveal show={!!history}>
                {history?.length === 0 && <p>No approved versions yet.</p>}
                {history?.map(version => <Disclosure key={version.version} title={`v${version.version}`}
                  value={version.version === profile.version ? "Current" : version.name} className="agent-brief">
                  <p>{version.role} · {modelName(version.model)}</p>
                  <p>{version.approvedAt && `${new Date(version.approvedAt).toLocaleString()} · `}
                    {version.approvedBy === scope ? "You" : "Another member"}</p>
                  <pre tabIndex={0}>{version.instructions}</pre>
                  {version.version !== profile.version && <button type="button" className="btn"
                    onClick={() => restore(version)}>Restore v{version.version}</button>}
                </Disclosure>)}
              </Reveal>
            </Disclosure>
          </Disclosure>
          <button type="button" className="profile-row" onClick={() => navigate("memory")}>
            <span>Memory</span><span className="row-value">Only you</span><ChevronRightIcon aria-hidden="true" />
          </button>
        </div> : profile && view === "memory" ? <MemoryProfile scope={scope} agent={profile.id} loadOnOpen /> :
          view === "review" ? <div className="agent-form">
            <h3>Approve {audience.toLowerCase()} identity · v{(profile?.version ?? 0) + 1}</h3>
            {profile && <Disclosure title="Current" value={profile.name} className="agent-brief" defaultOpen>
              <p>{profile.role} · {modelName(profile.model)}</p>
              <pre tabIndex={0}>{profile.instructions}</pre>
            </Disclosure>}
            <section className="agent-brief">
              <strong>Proposed</strong>
              <p className="hint">{name.trim()} · {role.trim()}</p>
              <p className="hint">{modelName(model)}</p>
              <pre tabIndex={0}>{instructions}</pre>
            </section>
            <p className="hint">{profile ? "Only new sessions use this version." : link ?
              `Link “${candidates.find(t => t.id === template)?.title}” as the template. Confirm it has no unsent drafts.` :
              "This creates a blank Delta thread. Configure it in Delta and keep it empty."}</p>
          </div> : <form id={form} className="agent-form" onSubmit={review} noValidate>
            {!profile && <div className="agent-field">
              <strong>Who can use this agent?</strong>
              <Segmented label="Who can use this agent?" value={personal ? "personal" : "organization"}
                options={[{ value: "personal", label: "Personal" }, { value: "organization", label: "Organization" }]}
                onChange={visibility => setPersonal(visibility === "personal")} />
              <p className="hint">{personal ? "Only your signed-in Delta account in this organization. Requires a local-only template." :
                "Members of this organization using this Atelier database can view and edit the profile. Delta thread access is separate."}
                {" "}Visibility is fixed after creation.</p>
            </div>}
            <div className="agent-field">
              <label>Name<input {...fieldProps("name")} required maxLength={60} placeholder="Dex"
                value={name} onChange={e => setName(e.target.value)} /></label>
              {errorFor("name")}
            </div>
            <div className="agent-field">
              <label>Role<input {...fieldProps("role")} required maxLength={80} placeholder="Backend engineer"
                value={role} onChange={e => setRole(e.target.value)} /></label>
              {errorFor("role")}
            </div>
            {profile && <div className="agent-field">
              <Picker label="Model" value={model || "default"} disabled={busy} placeholder="Use template"
                choices={[{ id: "default", name: "Use template" }, ...choices]}
                onChange={id => setModel(id === "default" ? "" : id)} />
              <p className="hint">{model ? "New sessions start fresh with this Delta model and AGENT.md instead of forking the template." :
                "Keep the template empty. New subthreads inherit its agent, model and sharing."}</p>
              <a className="dialog-link" href={`delta://thread/${profile.template}`}>Configure external agents in Delta <ArrowTopRightIcon /></a>
            </div>}
            <div className="agent-field">
              <label>AGENT.md<textarea {...fieldProps("instructions")} required rows={5} maxLength={16000}
                placeholder="How should this agent work?" value={instructions} onChange={e => setInstructions(e.target.value)} /></label>
              {errorFor("instructions")}
              <p className="hint">Sent with the first message in a new session. Keep secrets and private notes out.</p>
            </div>
            {!profile && <div className="agent-field">
              <strong>Session template</strong>
              <Segmented label="Session template" value={link ? "existing" : "new"}
                options={[{ value: "new", label: "New template" }, { value: "existing", label: "Use existing" }]}
                onChange={source => setLink(source === "existing")} />
              {link && <div data-field="template">
                <Picker label="Template" value={template} onChange={setTemplate} disabled={!candidates.length}
                  choices={candidates.map(t => ({ id: t.id, name: t.title, detail: t.id.slice(0, 12) }))}
                  placeholder={candidates.length ? "Choose an empty Delta thread" : "No available threads"} />
                {errorFor("template")}
              </div>}
              <p className="hint">{link ? "Choose an empty top-level thread without projects or subthreads." :
                "Configure the model in Delta after saving. Keep the template empty."}
                {" "}New subthreads inherit the template’s sharing.</p>
            </div>}
          </form>}
      </DialogBody>
      <footer className="dialog-footer">
        <div className="modal-foot">
          {view === "memory" ? <button type="button" className="btn ghost" onClick={close}>Done</button> :
            view === "overview" && profile ? <button type="button" className="btn primary" onClick={() => start(profile)}>
            <PlusIcon aria-hidden="true" /> New session
          </button> : view === "review" ? <>
            <button key="edit" type="button" className="btn ghost" disabled={busy} onClick={() => navigate("settings")}>Edit</button>
            <button type="button" className="btn primary stable-action" disabled={busy} onClick={approve}
              onKeyDown={event => { if (event.key === "Enter" && event.repeat) event.preventDefault() }}>
              <span aria-hidden="true">Approve &amp; save</span>
              <span aria-live="polite">{approved ? profile ? "Saved" : "Created" : saving ? "Saving…" : "Approve & save"}</span>
            </button>
          </> : <button key="review" type="submit" form={form} className="btn primary">Review identity</button>}
        </div>
        <Reveal show={!!error}><p role="alert">{error}</p></Reveal>
        {partial && view === "settings" &&
          <a className="dialog-link" href={`delta://thread/${partial.id}`}>Check created thread in Delta <ArrowTopRightIcon /></a>}
      </footer>
    </div>
  </Modal>
}

function Disclosure({ title, value, className, label, defaultOpen = false, onOpen, children }: {
  title: string; value?: string; className?: string; label?: string; defaultOpen?: boolean; onOpen?: () => void; children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  const id = useId()
  return <div className={className}>
    <button type="button" className="profile-row" aria-label={label} aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => { if (!open) onOpen?.(); setOpen(!open) }}>
      <span>{title}</span>{value && <span className="row-value">{value}</span>}<ChevronDownIcon aria-hidden="true" />
    </button>
    <Reveal show={open}><div id={id} className="profile-disclosure">{children}</div></Reveal>
  </div>
}
