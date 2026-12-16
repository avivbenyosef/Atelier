import { Markdown } from "./Markdown"

export function OutgoingMessage({ text, accepted = false }: { text: string; accepted?: boolean }) {
  return <article className="msg outgoing">
    <div className="msg-body">
      <div className="msg-meta"><strong>You</strong><span className="badge">via Atelier</span>
        <span role="status" className="working">{accepted ? "Sent" : "Sending…"}</span>
      </div>
      <Markdown text={text} />
    </div>
  </article>
}
