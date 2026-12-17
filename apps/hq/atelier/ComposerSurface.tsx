import { ArrowUpIcon, CheckIcon, CopyIcon, ExternalLinkIcon, StopIcon } from "@radix-ui/react-icons"
import { useEffect, useRef, useState, type ComponentProps, type ReactNode, type Ref } from "react"
import { IconButton } from "./IconButton"
import { MentionComposer } from "./MentionComposer"
import { Tip } from "./Tip"

export function ComposerSurface({ children, actions, via = true, onKeyDown, ...field }: ComponentProps<typeof MentionComposer> & {
  children?: ReactNode
  actions: ReactNode
  via?: boolean
}) {
  return <div className="composer-surface">
    {children && <div className="composer-context">{children}</div>}
    <MentionComposer {...field} rows={1} grow
      onKeyDown={event => {
        onKeyDown?.(event)
        if (!event.defaultPrevented && event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault()
          event.currentTarget.form?.requestSubmit()
        }
      }}
      footer={<>
        {via && <span className="composer-via">Via Atelier agent</span>}
        <div className="composer-actions">{actions}</div>
      </>} />
  </div>
}

export function SendAction({ disabled, unavailable, stop, buttonRef, onClick }: {
  disabled?: boolean
  unavailable?: boolean
  stop?: boolean
  buttonRef?: Ref<HTMLButtonElement>
  onClick?: ComponentProps<"button">["onClick"]
}) {
  return <Tip text={stop ? "Stop the current turn" : "Send message"} shortcut={stop ? undefined : "mod+enter"}>
    <button ref={buttonRef} type={stop ? "button" : "submit"} className="icon-btn composer-action"
      data-action={stop ? "stop" : "send"} disabled={disabled} aria-disabled={unavailable || undefined}
      aria-label={stop ? "Stop" : "Send"} onClick={onClick}>
      <ArrowUpIcon className="action-send-icon" aria-hidden="true" />
      <StopIcon className="action-stop-icon" aria-hidden="true" />
      {stop ? "Stop" : "Send"}</button>
  </Tip>
}

export function CopyDraft({ text, failed }: { text: string; failed: () => void }) {
  const [copiedText, setCopiedText] = useState<string>()
  const copied = copiedText === text
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  return <>
    <IconButton label="Copy draft" tip="Copy the draft to send as yourself in Delta" onClick={async () => {
      try {
        await navigator.clipboard.writeText(text)
        setCopiedText(text)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => setCopiedText(undefined), 1200)
      } catch { failed() }
    }}>{copied ? <CheckIcon className="copy-confirmed" aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}</IconButton>
    <span className="sr" role="status">{copied ? "Draft copied." : ""}</span>
  </>
}

export function DeltaLink({ href, children }: { href: string; children: ReactNode }) {
  return <a className="composer-link" href={href}>{children}
    {/* Keep the existing link text for clients that match it. */}
    <span className="sr" aria-hidden="true"> ↗</span><ExternalLinkIcon aria-hidden="true" />
  </a>
}
