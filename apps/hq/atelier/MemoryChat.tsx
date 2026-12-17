import { ChevronDownIcon } from "@radix-ui/react-icons"
import { useId, useState, type ReactNode } from "react"
import { briefing, draftMessage, type Draft, type Specialist } from "./workspace"

export type MemoryReply = { notice: string; lessons?: string[] }

export function sendDraft(scope: string, id: string, draft: Draft, bound: boolean) {
  const text = draftMessage(draft)
  return fetch(`/api/threads/${id}`, {
    method: "POST",
    headers: bound || draft.brief
      ? { "X-Atelier": scope, "Content-Type": "application/json" }
      : { "X-Atelier": scope },
    body: bound || draft.brief ? JSON.stringify({ text, briefingVersion: draft.brief?.version }) : text,
  })
}

export function SessionBriefing({ agent, text, project }: { agent: Specialist; text: string; project?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return <div className="agent-brief session-briefing">
    <div className="composer-pickers">
      {project}
      <button type="button" className="btn ghost briefing-toggle" aria-expanded={open}
        aria-controls={id} onClick={() => setOpen(!open)}>
        <ChevronDownIcon aria-hidden="true" />View instructions · v{agent.version}
      </button>
    </div>
    <div id={id} className="briefing-content" hidden={!open}>
      <pre>{briefing(agent, text)}</pre>
      <p className="hint">When sent to Delta, this becomes visible in the thread, including to anyone invited later.
        It never includes saved lessons. Memory requests are handled privately in Atelier.</p>
    </div>
  </div>
}

export function AtelierMemoryReply({ result, request }: { result: MemoryReply; request: string }) {
  return <article className="msg">
    <div className="msg-body">
      <div className="msg-meta"><strong>Atelier memory</strong><span className="badge">Only you · not sent to Delta</span></div>
      <p className="hint">{request}</p>
      <p role="status">{result.notice}</p>
      {!!result.lessons?.length && <ul>{result.lessons.map((lesson, i) => <li key={i}>{lesson}</li>)}</ul>}
    </div>
  </article>
}
