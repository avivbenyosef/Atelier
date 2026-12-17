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

export function SessionBriefing({ agent, text }: { agent: Specialist; text: string }) {
  return <details className="agent-brief">
    <summary>View instructions · v{agent.version}</summary>
    <pre>{briefing(agent, text)}</pre>
    <p className="hint">When sent to Delta, this becomes visible in the thread, including to anyone invited later.
      It never includes saved lessons. Memory requests are handled privately in Atelier.</p>
  </details>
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
