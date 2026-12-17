import { useEffect, useRef, useState } from "react"
import { MemoryProfile } from "./MemoryProfile"
import { Picker } from "./Picker"
import { write, type Model, type Specialist, type Thread } from "./workspace"

export function SpecialistDialog({ scope, profile, threads, models, close, saved, start }: {
  scope: string
  models: Model[]
  profile?: Specialist
  threads: Thread[]
  close: () => void
  saved: (profile: Specialist) => void
  start: (profile: Specialist) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [settings, setSettings] = useState(!profile)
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
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [partial, setPartial] = useState<Thread>()
  const candidates = partial && !threads.some(t => t.id === partial.id) ? [partial, ...threads] : threads
  const path = profile ? `agents/${profile.id}` : "agents"
  const valid = name.trim() && role.trim() && instructions.trim() && (!link || template)

  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [])

  async function loadHistory() {
    try {
      const response = await fetch(`/api/${path}/history`, { headers: { "X-Atelier": scope } })
      if (!response.ok) throw new Error()
      setHistory(await response.json())
    } catch { setError("Could not load the approved versions.") }
  }

  async function approve() {
    if (!review || !valid || busy) return
    setBusy(true)
    setError("")
    try {
      const response = await write(scope, path, JSON.stringify({
        name: name.trim(), role: role.trim(), instructions, model, approved: true, personal,
        version: profile?.version ?? 0, template: link || profile ? template : "",
      }))
      const result = await response.json()
      if (!response.ok) {
        if (!profile && !link && result.id) {
          // A failed post-create check still produced a real Delta thread.
          // Retry by validating that ID, never by creating a duplicate.
          setPartial({ id: result.id, title: `Atelier · ${name.trim()}` })
          setTemplate(result.id)
          setLink(true)
        }
        setError(result.error)
        setReview(false)
        return
      }
      saved(result)
    } catch {
      setError("Save not confirmed. Check Delta and reload before trying again.")
    } finally { setBusy(false) }
  }

  return <dialog className="modal specialist" ref={dialog} aria-labelledby="specialist-title"
    onCancel={event => { event.preventDefault(); if (!busy) close() }}>
    <div className="modal-in">
      <header className="profile-heading">
        <span className="profile-avatar" aria-hidden="true">{profile?.name[0] ?? "+"}</span>
        <div><h2 id="specialist-title">{profile?.name ?? "New agent"}</h2>
          <span className="muted">{audience} · {profile ? `${profile.role} · v${profile.version}` : "Stored locally"}</span>
        </div>
        <button className="btn ghost" type="button" disabled={busy} onClick={close} aria-label="Close profile">✕</button>
      </header>
      {profile && !review && <div className="seg">
        <button type="button" className="seg-btn" aria-pressed={!settings} onClick={() => setSettings(false)}>Overview</button>
        <button type="button" className="seg-btn" aria-pressed={settings} onClick={() => setSettings(true)}>Settings</button>
      </div>}
      {profile && !settings ? <>
        <div className="next">
          <strong>Model · {profile.model || "Use template"}</strong>
          <p>{profile.model ? "New sessions use this Delta model instead of the template." :
            "Configure the agent and model in Delta. Keep the template empty. New sessions are subthreads and inherit its sharing."}
            {personal && " Keep the template local and sessions private."}</p>
          <a href={`delta://thread/${profile.template}`}>Configure in Delta ↗</a>
        </div>
        <details className="agent-brief"><summary>AGENT.md · v{profile.version}</summary><pre>{profile.instructions}</pre></details>
        {history ? history.map(v => <details className="agent-brief" key={v.version}>
          <summary>v{v.version} · {v.name} · {v.role} · {v.model || "Use template"}</summary>
          <p className="hint">{v.approvedAt && new Date(v.approvedAt).toLocaleString()} · {v.approvedBy === scope ? "You" : "Another member"}</p><pre>{v.instructions}</pre>
        </details>) : <button className="btn ghost" type="button" onClick={loadHistory}>Version history</button>}
        <MemoryProfile scope={scope} agent={profile.id} />
        <button type="button" className="btn primary" onClick={() => start(profile)}>New session</button>
      </> : review ? <>
        <strong>Approve {audience.toLowerCase()} identity · v{(profile?.version ?? 0) + 1}</strong>
        {profile && <details className="agent-brief" open><summary>Current · {profile.name} · {profile.role}</summary>
          <pre>{profile.instructions}</pre></details>}
        <div className="agent-brief">Proposed · {name.trim()} · {role.trim()} · {model || "Use template"}<pre>{instructions}</pre></div>
        <p className="hint">{profile ? "Only new sessions use this version." : link ?
          `Link “${candidates.find(t => t.id === template)?.title}” as the template. Confirm it has no unsent drafts.` :
          "Create a blank Delta thread to configure once."}</p>
        <div className="modal-foot">
          <button type="button" className="btn ghost" disabled={busy} onClick={() => setReview(false)}>Edit</button>
          <button type="button" className="btn primary" disabled={busy} onClick={approve}>{busy ? "Saving…" : "Approve & save"}</button>
        </div>
      </> : <form onSubmit={event => { event.preventDefault(); if (valid) setReview(true) }}>
        {!profile && <fieldset>
          <legend>Who can use this agent?</legend>
          <div className="seg">
            <button type="button" className="seg-btn" aria-pressed={personal} onClick={() => setPersonal(true)}>Personal</button>
            <button type="button" className="seg-btn" aria-pressed={!personal} onClick={() => setPersonal(false)}>Organization</button>
          </div>
          <p className="hint">{personal ? "Only your signed-in Delta account in this organization. Requires a local-only template." :
            "Members of this organization using this Atelier database can view and edit the profile. Delta thread access is separate."} Visibility is fixed after creation.</p>
        </fieldset>}
        <label>Name<input required maxLength={60} placeholder="Dex" value={name} onChange={e => setName(e.target.value)} /></label>
        <label>Role<input required maxLength={80} placeholder="Backend engineer" value={role} onChange={e => setRole(e.target.value)} /></label>
        {profile && <>
          <Picker label="Model" value={model || "default"} disabled={busy} placeholder="Use template"
            choices={[{ id: "default", name: "Use template" }, ...choices]}
            onChange={id => setModel(id === "default" ? "" : id)} />
          <p className="hint">{model ? "New sessions start fresh with this Delta model and AGENT.md instead of forking the template." :
            "New subthreads inherit the template’s agent, model and sharing."} <a href={`delta://thread/${profile.template}`}>Configure external agents in Delta ↗</a></p>
        </>}
        <label>AGENT.md<textarea required rows={6} maxLength={16000} placeholder="How should this agent work?"
          value={instructions} onChange={e => setInstructions(e.target.value)} /></label>
        <p className="hint">Included in every new session’s first message. Keep secrets and private notes out.</p>
        {!profile && <>
          <div className="seg">
            <button type="button" className="seg-btn" aria-pressed={!link} onClick={() => setLink(false)}>New template</button>
            <button type="button" className="seg-btn" aria-pressed={link} onClick={() => setLink(true)}>Use existing</button>
          </div>
          {link && <Picker label="Template" value={template} onChange={setTemplate} disabled={!candidates.length}
            choices={candidates.map(t => ({ id: t.id, name: t.title, detail: t.id.slice(0, 12) }))}
            placeholder={candidates.length ? "Choose an empty Delta thread" : "No available threads"} />}
          <p className="hint">{link ? "Choose an empty top-level thread without projects or subthreads." : "Configure the model in Delta after saving."}</p>
        </>}
        <button type="submit" className="btn primary" disabled={!valid}>Review identity</button>
      </form>}
      {error && <p role="alert">{error}</p>}
      {partial && <a href={`delta://thread/${partial.id}`}>Check created thread in Delta ↗</a>}
    </div>
  </dialog>
}
