import { useState } from "react"
import { write } from "./workspace"

type Change = {
  id: string; sourceThread: string; slot: string; before: string; after: string
  kind: "learned" | "remembered" | "forgotten" | "undone"; changedAt: string; canUndo: boolean
}
type MemoryState = { paused: boolean; changes: Change[] }
const labels = { learned: "Learned", remembered: "Remembered", forgotten: "Forgotten", undone: "Undone" }

export function MemoryProfile({ scope, agent }: { scope: string; agent: string }) {
  const [state, setState] = useState<MemoryState>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const path = `agents/${agent}/memory`

  async function update(input?: { paused: boolean } | { undo: string }) {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      if (input) {
        const result = await write(scope, path, JSON.stringify(input))
        if (!result.ok) setError("Change not confirmed. Review the refreshed history before trying again.")
      }
      const result = await fetch(`/api/${path}`, { headers: { "X-Atelier": scope } })
      if (!result.ok) throw new Error()
      setState(await result.json())
    } catch {
      setState(undefined)
      setError("Could not load your memory history. Check your Delta account and try again.")
    } finally { setBusy(false) }
  }

  return <section className="next" aria-label="Memory">
    <strong>Memory · Only you</strong>
    <p className="hint">In local sessions you start, this agent can learn short preferences and conventions.
      Try “Remember that I prefer short summaries”, “Forget my response preference”, or
      “What do you remember?” Say “Don't remember this” to keep a message out of memory.
      Recall stays in Atelier, not in the Delta briefing.</p>
    {error && <p role="alert">{error}</p>}
    {state ? <>
      <div className="composer-row">
        <span>{state.paused ? "Learning and recall paused" : "Learning and recall on"}</span>
        <button className="btn" type="button" disabled={busy} onClick={() => void update({ paused: !state.paused })}>
          {state.paused ? "Resume memory" : "Pause memory"}
        </button>
      </div>
      <p className="hint">Pausing keeps history for review and undo. Forgetting removes future recall, not the history shown here or past messages.</p>
      {!state.changes.length && <p>No memory changes yet.</p>}
      {state.changes.map(change => <details className="agent-brief" key={change.id}>
        <summary>{labels[change.kind]} · {change.slot} · {new Date(change.changedAt).toLocaleString()}</summary>
        {change.before && <p>Previous: {change.before}</p>}
        {change.after && <p>{change.after}</p>}
        <p className="hint">Only you · <a href={`delta://thread/${change.sourceThread}`}>Source session ↗</a></p>
        {change.canUndo && <button className="btn" type="button" disabled={busy}
          onClick={() => void update({ undo: change.id })}>Undo this change</button>}
      </details>)}
      {state.changes.length === 100 && <p className="hint">Showing the latest 100 changes.</p>}
    </> : <button type="button" className="btn" disabled={busy} onClick={() => void update()}>
      {busy ? "Loading…" : "Memory settings and history"}
    </button>}
  </section>
}
