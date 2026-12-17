import { ArrowTopRightIcon, PauseIcon } from "@radix-ui/react-icons"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { useEffect, useEffectEvent, useState } from "react"
import { easeOut, Reveal } from "./motion"
import { write } from "./workspace"

type Change = {
  id: string; sourceThread: string; slot: string; before: string; after: string
  kind: "learned" | "remembered" | "forgotten" | "undone"; changedAt: string; canUndo: boolean
}
type MemoryState = { paused: boolean; changes: Change[] }
type Input = { paused: boolean } | { undo: string }
const labels = { learned: "Learned", remembered: "Remembered", forgotten: "Forgotten", undone: "Undone" }

export function MemoryProfile({ scope, agent, loadOnOpen = false }: { scope: string; agent: string; loadOnOpen?: boolean }) {
  const [state, setState] = useState<MemoryState>()
  const [pending, setPending] = useState(loadOnOpen ? "load" : "")
  const [error, setError] = useState<{ action: string; text: string }>()
  const [undone, setUndone] = useState<ReadonlySet<string>>(() => new Set())
  const reduced = useReducedMotion()
  const path = `agents/${agent}/memory`

  async function update(action: string, input?: Input) {
    setPending(action)
    setError(undefined)
    try {
      let confirmed = false
      if (input) {
        const result = await write(scope, path, JSON.stringify(input))
        confirmed = result.ok
        if (!confirmed) setError({ action, text: "Change not confirmed. Review the refreshed history before trying again." })
      }
      const result = await fetch(`/api/${path}`, { headers: { "X-Atelier": scope } })
      if (!result.ok) throw new Error()
      if (confirmed && input && "undo" in input) setUndone(ids => new Set([...ids, input.undo]))
      setState(await result.json())
    } catch {
      setState(undefined)
      setError({ action: "load", text: "Could not load your memory history. Check your Delta account and try again." })
    } finally { setPending("") }
  }

  const load = useEffectEvent(() => { void update("load") })
  useEffect(() => { if (loadOnOpen) load() }, [loadOnOpen])

  function feedback(action: string) {
    return <Reveal show={error?.action === action}><p role="alert">{error?.text}</p></Reveal>
  }

  return <section className="memory-panel" aria-label="Memory">
    <div className="memory-intro">
      <h3>Memory <span className="muted">Only you</span></h3>
      <p className="hint">This agent can learn short preferences and conventions in local sessions you start. Recall stays in Atelier, not in the Delta briefing.</p>
      <details className="memory-help">
        <summary>How to remember or forget</summary>
        <p className="hint">Try “Remember that I prefer short summaries”, “Forget my response preference” or “What do you remember?” Say “Don’t remember this” to keep a message out of memory.</p>
      </details>
    </div>
    {state ? <>
      <div className="memory-controls">
        <div className="memory-actions">
          <strong data-paused={state.paused} role="status">
            {state.paused && <PauseIcon aria-hidden="true" />}{state.paused ? "Memory paused" : "Learning and recall on"}
          </strong>
          <button className="btn stable-action" type="button" aria-disabled={!!pending}
            onClick={() => { if (!pending) void update("pause", { paused: !state.paused }) }}>
            <span aria-hidden="true">Resume memory</span>
            <span>{pending === "pause" ? "Updating…" : state.paused ? "Resume memory" : "Pause memory"}</span>
          </button>
        </div>
        {feedback("pause")}
        <p className="hint">Pausing keeps history for review and undo. Forgetting stops future recall without deleting history or past messages.</p>
      </div>
      <div>
        <h3>History</h3>
        {!state.changes.length && <p className="hint">No memory changes yet.</p>}
        <ul className="memory-list">
          <AnimatePresence initial={false}>
            {state.changes.map(change => {
              const reversed = undone.has(change.id)
              return <motion.li key={change.id} className="memory-change" layout={reduced ? false : "position"}
                initial={{ opacity: 0, y: reduced ? 0 : -5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                transition={{ duration: .18, ease: easeOut }}>
                <div>
                  <strong>{labels[change.kind]} · {change.slot}</strong>
                  {change.after && <p>{change.after}</p>}
                  {change.before && <p className="hint">Previous: {change.before}</p>}
                  <div className="memory-byline hint">
                    <time dateTime={change.changedAt}>{new Date(change.changedAt).toLocaleString()}</time>
                    <a className="dialog-link" href={`delta://thread/${change.sourceThread}`}>Source session <ArrowTopRightIcon /></a>
                  </div>
                </div>
                {(change.canUndo || reversed) && <button className="btn ghost stable-action" type="button"
                  aria-disabled={!!pending || reversed} onClick={() => { if (!pending && !reversed) void update(change.id, { undo: change.id }) }}>
                  <span aria-hidden="true">Undoing…</span>
                  <span data-undone={reversed}>{reversed ? "Undone" : pending === change.id ? "Undoing…" : "Undo"}</span>
                </button>}
                {feedback(change.id)}
              </motion.li>
            })}
          </AnimatePresence>
        </ul>
        {state.changes.length === 100 && <p className="hint">Showing the latest 100 changes.</p>}
      </div>
    </> : <div className="agent-field">
      <button type="button" className="btn" disabled={!!pending} onClick={() => void update("load")}>
        {pending ? "Loading memory…" : "Memory settings and history"}
      </button>
      {feedback("load")}
    </div>}
  </section>
}
