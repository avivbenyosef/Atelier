import { Cross2Icon } from "@radix-ui/react-icons"
import { useLayoutEffect, useRef, type RefObject } from "react"
import { ComposerSurface, CopyDraft, DeltaLink, SendAction } from "./ComposerSurface"
import { IconButton } from "./IconButton"
import type { MarkState } from "./Mark"
import { SessionBriefing } from "./MemoryChat"
import { Reveal } from "./motion"
import { draftMessage, type Draft, type Thread } from "./workspace"

export function Composer({ scope, thread, inputRef, draft, edit, busy, canSend, canRetry, send, status, notice,
  setNotice, reconnect, mark, running, confirmStop, setConfirmStop, stop }: {
  scope: string
  thread: Thread
  inputRef: RefObject<HTMLTextAreaElement | null>
  draft: Draft
  edit: (draft: Draft) => void
  busy: boolean
  canSend: boolean
  canRetry: boolean
  send: () => void
  status: string
  notice: string
  setNotice: (notice: string) => void
  reconnect: boolean
  mark: MarkState
  running: boolean
  confirmStop: boolean
  setConfirmStop: (confirm: boolean) => void
  stop: () => void
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  const stopButton = useRef<HTMLButtonElement>(null)
  const wasConfirming = useRef(false)
  const justSent = useRef(-Infinity)
  const hasText = !!draft.text
  const sideStop = running && hasText
  const mainStop = running && !hasText
  const meaningfulStatus = status === "Idle" || status === "Connected" ? "" : status
  const showStatus = !!meaningfulStatus && (mark === "rest" || !/ · (Thinking|Writing)…$/.test(status))

  useLayoutEffect(() => {
    if (confirmStop) cancel.current?.focus()
    else if (wasConfirming.current && cancel.current?.closest('[aria-label="Confirm stop"]')?.contains(document.activeElement)) {
      const target = stopButton.current?.disabled ? inputRef.current : stopButton.current ?? inputRef.current
      target?.focus({ preventScroll: true })
    }
    wasConfirming.current = confirmStop
  }, [confirmStop, inputRef])

  function sendDraft() {
    justSent.current = performance.now()
    send()
  }

  function askToStop(event: React.MouseEvent<HTMLButtonElement>) {
    if (event.detail > 1 || (mainStop && performance.now() - justSent.current < 550)) return
    setConfirmStop(true)
  }

  return <form className="composer" onSubmit={e => {
    e.preventDefault()
    if (canSend && !confirmStop) sendDraft()
  }} onKeyDown={e => {
    if (confirmStop && e.key === "Escape" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      setConfirmStop(false)
    }
  }}>
    <div className={showStatus || notice || reconnect ? "composer-status" : "sr"}>
      <span role="status" className={showStatus ? "composer-state" : "sr"}>{meaningfulStatus}</span>
      {reconnect && <button type="button" className="btn ghost" onClick={() => location.reload()}>Reconnect</button>}
      <span role="status" className={notice ? "composer-state" : "sr"}>{notice}</span>
    </div>
    <ComposerSurface scope={scope} thread={thread.id} inputRef={inputRef}
      aria-label="Follow-up" placeholder="What should we do next?" value={draft.text} readOnly={busy}
      edit={text => { edit({ ...draft, text }); setConfirmStop(false) }}
      onKeyDown={e => {
        if (e.key === "Escape" && draft.quote && !confirmStop) edit({ ...draft, quote: undefined })
      }}
      actions={<>
        {hasText && <CopyDraft text={draftMessage(draft)} failed={() => setNotice("Select the draft and copy it manually.")} />}
        {sideStop && <SendAction stop buttonRef={stopButton} disabled={busy || confirmStop} onClick={askToStop} />}
        <SendAction stop={mainStop} buttonRef={mainStop ? stopButton : undefined}
          disabled={confirmStop || (mainStop ? busy : !canSend)} onClick={mainStop ? askToStop : undefined} />
      </>}>
      <Reveal show={!!draft.quote}>
        {draft.quote && <div className="reply-preview" role="group" aria-label="Replying to">
          <div className="quote"><b>Replying to {draft.quote.author}</b><span>{draft.quote.text}</span></div>
          <IconButton label="Cancel reply" onClick={() => {
            edit({ ...draft, quote: undefined })
            inputRef.current?.focus()
          }}><Cross2Icon aria-hidden="true" /></IconButton>
        </div>}
      </Reveal>
      <Reveal show={!!draft.handoff}>
        <div className="composer-panel">
          <strong>Select {draft.handoff} in Delta</strong>
          <p>Choose the agent under Other Agents in Delta. Atelier can’t verify the selection. Nothing has been sent.</p>
          <div className="composer-panel-actions">
            <DeltaLink href={`delta://thread/${thread.id}`}>Open in Delta</DeltaLink>
            <button type="button" className="btn" onClick={() => edit({ text: draft.text })}>I selected it · Enable sending</button>
          </div>
        </div>
      </Reveal>
      <Reveal show={!busy && !!draft.uncertain}>
        <div className="composer-panel">
          <strong>Did this message arrive?</strong>
          <p>Check this thread in Delta. Retry only if your message is missing. Atelier won’t resend it automatically.</p>
          <div className="composer-panel-actions">
            <DeltaLink href={`delta://thread/${thread.id}`}>Check in Delta</DeltaLink>
            <button type="button" className="btn ghost" onClick={() => edit({ text: "", brief: draft.brief })}>Discard draft</button>
            <button type="button" className="btn" disabled={!canRetry} onClick={sendDraft}>I checked · Retry here</button>
          </div>
        </div>
      </Reveal>
      <Reveal show={confirmStop}>
        <div className="composer-panel" role="group" aria-label="Confirm stop">
          <strong>Stop work in {thread.title}?</strong>
          <p>This stops the current turn for everyone, even if a teammate started it. It won’t undo changes.</p>
          <div className="composer-panel-actions">
            <button ref={cancel} className="btn" type="button" onClick={() => setConfirmStop(false)}>Cancel</button>
            <button type="button" className="btn stop" disabled={!running || busy} onClick={stop}>Confirm stop</button>
          </div>
        </div>
      </Reveal>
      {draft.brief && <SessionBriefing agent={draft.brief} text={draftMessage(draft)} />}
    </ComposerSurface>
  </form>
}
