import { useEffect, useRef, useState } from "react"
import { save, saved } from "./workspace"

export type Agent = { id: string; name: string; role: string }
type Appearance = { nickname: string; color: string }
const colors = ["Mint", "Sky", "Lilac", "Amber"]
const defaults: Appearance = { nickname: "", color: colors[0] }

// Delta reports a display label, not a durable specialist identity. Never
// merge settings across threads just because two agents share that label.
export function useProfiles(storageKey?: string) {
  const [values, setValues] = useState<Record<string, Appearance>>(() =>
    storageKey ? saved(storageKey, {}) : {})
  const [agent, open] = useState<Agent | null>(null)
  function appearance(id: string) {
    return Object.hasOwn(values, id) ? values[id] : defaults
  }
  function commit(value: Appearance) {
    if (!agent) return false
    const next = { ...values, [agent.id]: value }
    if (storageKey && !save(storageKey, next)) return false
    setValues(next)
    open(null)
    return true
  }
  return {
    appearance, open, active: !!agent,
    dialog: agent && <Profile agent={agent} value={appearance(agent.id)} local={!!storageKey}
      close={() => open(null)} commit={commit} />,
  }
}

export function AgentAvatar({ name, color, onClick }: { name: string; color: string; onClick: () => void }) {
  return <button type="button" className="profile-avatar" data-color={color}
    title={`${name} · View profile`} aria-label={`View ${name} profile`} aria-haspopup="dialog"
    onClick={onClick}>{name.trim().charAt(0).toUpperCase() || "A"}</button>
}

function Profile({ agent, value, local, close, commit }: {
  agent: Agent; value: Appearance; local: boolean; close: () => void; commit: (value: Appearance) => boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [settings, setSettings] = useState(false)
  const [draft, setDraft] = useState(value)
  const [error, setError] = useState(false)
  const name = draft.nickname.trim() || agent.name
  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [])
  return <dialog className="modal profile" ref={dialog} aria-labelledby="profile-name"
    onCancel={event => { event.preventDefault(); close() }}>
    <div className="modal-in">
      <header className="profile-heading">
        <span className="profile-avatar" data-color={draft.color} aria-hidden="true">{name[0].toUpperCase()}</span>
        <div><h2 id="profile-name">{name}</h2><span className="muted">{agent.role}</span></div>
        <button type="button" className="btn ghost" aria-label="Close profile" onClick={close}>✕</button>
      </header>
      <div className="seg" role="group" aria-label="Profile view">
        <button type="button" className="seg-btn" aria-pressed={!settings} onClick={() => setSettings(false)}>Overview</button>
        <button type="button" className="seg-btn" aria-pressed={settings} onClick={() => setSettings(true)}>Settings</button>
      </div>
      {settings ? <form onSubmit={event => {
        event.preventDefault()
        setError(!commit({ ...draft, nickname: draft.nickname.trim() }))
      }}>
        <label>Nickname<input value={draft.nickname} placeholder={agent.name} maxLength={40}
          onChange={event => setDraft({ ...draft, nickname: event.target.value })} /></label>
        <fieldset><legend>Avatar color</legend>
          <div className="profile-colors">{colors.map(color => <button key={color} type="button"
            className="profile-avatar" title={color} aria-label={color} aria-pressed={color === draft.color}
            data-color={color} onClick={() => setDraft({ ...draft, color })}>{color === draft.color ? "✓" : ""}</button>)}</div>
        </fieldset>
        <p className="hint">{local ? "Only in this chat on this browser. Does not change Delta’s model or permissions." :
          "Only in this prototype until you reload."}</p>
        {error && <p role="alert">Couldn’t save in this browser.</p>}
        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={close}>Cancel</button>
          <button type="submit" className="btn primary">Save</button>
        </div>
      </form> : <dl>
        <dt>{local ? "Delta author" : "Specialist"}</dt><dd>{agent.name}</dd>
        <dt>Role</dt><dd>{agent.role}</dd>
        <dt>Memory</dt><dd>Not connected</dd>
      </dl>}
    </div>
  </dialog>
}
