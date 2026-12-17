import { CheckIcon, Cross2Icon } from "@radix-ui/react-icons"
import { AnimatePresence } from "motion/react"
import { useId, useState } from "react"
import { DialogBody } from "./DialogBody"
import { IconButton } from "./IconButton"
import { Modal } from "./Modal"
import { Reveal } from "./motion"
import { Segmented } from "./Segmented"
import { save, saved } from "./workspace"

export type Agent = { id: string; name: string; role: string }
type Appearance = { nickname: string; color: string }
const colors = ["Mint", "Sky", "Lilac", "Amber"]

export function agentColor(id: string) {
  let hash = 0
  for (let i = 0; i < id.length; i++) {
    hash = (Math.imul(31, hash) + id.charCodeAt(i)) | 0
  }
  return colors[(hash >>> 0) % colors.length]
}

// Delta reports a display label, not a durable specialist identity. Never
// merge settings across threads just because two agents share that label.
export function useProfiles(storageKey?: string, defaultColor: (id: string) => string = () => colors[0]) {
  const [values, setValues] = useState<Record<string, Appearance>>(() =>
    storageKey ? saved(storageKey, {}) : {})
  const [agent, open] = useState<Agent | null>(null)
  const [closing, setClosing] = useState(false)
  function close() {
    if (!agent) return
    setClosing(true)
    open(null)
  }
  function appearance(id: string) {
    return Object.hasOwn(values, id) ? values[id] : { nickname: "", color: defaultColor(id) }
  }
  function commit(value: Appearance) {
    if (!agent) return false
    const next = { ...values, [agent.id]: value }
    if (storageKey && !save(storageKey, next)) return false
    setValues(next)
    close()
    return true
  }
  return {
    appearance, open, active: !!agent || closing,
    dialog: <AnimatePresence mode="wait" onExitComplete={() => setClosing(false)}>
      {agent && <Profile key={agent.id} agent={agent} value={appearance(agent.id)} local={!!storageKey}
        close={close} commit={commit} />}
    </AnimatePresence>,
  }
}

export function AgentAvatar({ name, color, onClick }: { name: string; color: string; onClick: () => void }) {
  return <button type="button" className="avatar-button"
    title={`${name} · View profile`} aria-label={`View ${name} profile`} aria-haspopup="dialog"
    onClick={event => { event.currentTarget.focus({ preventScroll: true }); onClick() }}>
    <span className="profile-avatar" data-color={color} aria-hidden="true">{name.trim().charAt(0).toUpperCase() || "A"}</span>
  </button>
}

function Profile({ agent, value, local, close, commit }: {
  agent: Agent; value: Appearance; local: boolean; close: () => void; commit: (value: Appearance) => boolean
}) {
  const heading = useId()
  const form = useId()
  const [settings, setSettings] = useState(false)
  const [draft, setDraft] = useState(value)
  const [error, setError] = useState(false)
  const name = draft.nickname.trim() || agent.name
  return <Modal className="profile" labelledBy={heading} onCancel={close}>
    <div className="dialog-card">
      <header className="profile-heading">
        <span className="profile-avatar" data-color={draft.color} aria-hidden="true">{name.charAt(0).toUpperCase() || "A"}</span>
        <div><h2 id={heading}>{name}</h2><p className="muted">{agent.role}</p></div>
        <IconButton label="Close profile" className="profile-close" onClick={close}><Cross2Icon /></IconButton>
      </header>
      <div className="profile-nav">
        <Segmented label="Profile view" value={settings ? "settings" : "overview"}
          options={[{ value: "overview", label: "Overview" }, { value: "settings", label: "Settings" }]}
          onChange={view => { setError(false); setSettings(view === "settings") }} />
      </div>
      <DialogBody view={settings ? 1 : 0}>
        {settings ? <form id={form} className="agent-form" onSubmit={event => {
          event.preventDefault()
          setError(!commit({ ...draft, nickname: draft.nickname.trim() }))
        }}>
          <label>Nickname<input value={draft.nickname} placeholder={agent.name} maxLength={40}
            onChange={event => setDraft({ ...draft, nickname: event.target.value })} /></label>
          <fieldset><legend>Avatar color</legend>
            <div className="profile-colors">{colors.map(color => <button key={color} type="button"
              className="profile-avatar" title={color} aria-label={color} aria-pressed={color === draft.color}
              data-color={color} onClick={() => setDraft({ ...draft, color })}><CheckIcon /></button>)}</div>
          </fieldset>
          <p className="hint">{local ? "Only in this chat on this browser. Does not change Delta’s model or permissions." :
            "Only in this prototype until you reload."}</p>
        </form> : <dl className="profile-rows">
          <div><dt>{local ? "Delta author" : "Specialist"}</dt><dd>{agent.name}</dd></div>
          <div><dt>Memory</dt><dd>Not connected</dd></div>
        </dl>}
      </DialogBody>
      <footer className="dialog-footer">
        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={close}>{settings ? "Cancel" : "Done"}</button>
          {settings && <button type="submit" form={form} className="btn primary">Save</button>}
        </div>
        <Reveal show={error}><p role="alert">Couldn’t save in this browser.</p></Reveal>
      </footer>
    </div>
  </Modal>
}
