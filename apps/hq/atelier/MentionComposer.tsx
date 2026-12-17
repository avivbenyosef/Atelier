import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type Ref } from "react"
import { insertMention, matchingMentions, mentionAt, mentionKinds, type Mention, type MentionCatalog } from "./mentions"
import "./mentions.css"

type Props = Omit<ComponentProps<"textarea">, "value" | "onChange"> & {
  scope: string
  thread?: string
  value: string
  edit: (text: string) => void
  inputRef?: Ref<HTMLTextAreaElement>
}

export function MentionComposer({ scope, thread, value, edit, inputRef, onKeyDown, ...input }: Props) {
  const id = useId()
  const field = useRef<HTMLTextAreaElement | null>(null)
  const pending = useRef<number | null>(null)
  const [focused, setFocused] = useState(false)
  const [selection, setSelection] = useState({ start: 0, end: 0 })
  const [dismissed, setDismissed] = useState(false)
  const [active, setActive] = useState(0)
  const [catalog, setCatalog] = useState<MentionCatalog | "error">()
  const range = !input.disabled && !input.readOnly && focused && !dismissed
    ? mentionAt(value, selection.start, selection.end) : undefined
  const open = !!range
  const query = range?.query ?? ""
  const options = useMemo(() => catalog && catalog !== "error" ? matchingMentions(catalog.choices, query) : [], [catalog, query])
  const index = Math.min(active, options.length - 1)
  const listID = `${id}-choices`
  const optionID = `${listID}-${index}`

  useEffect(() => {
    if (!open) return
    const cancel = new AbortController()
    const params = thread ? `?thread=${encodeURIComponent(thread)}` : ""
    fetch(`/api/mentions${params}`, { signal: cancel.signal, headers: { "X-Atelier": scope } })
      .then(r => {
        if (!r.ok) throw new Error("Unavailable")
        return r.json() as Promise<MentionCatalog>
      })
      .then(data => { if (!cancel.signal.aborted) setCatalog(data) })
      .catch(() => { if (!cancel.signal.aborted) setCatalog("error") })
    return () => cancel.abort()
  }, [open, scope, thread])

  useLayoutEffect(() => {
    if (pending.current === null) return
    field.current?.setSelectionRange(pending.current, pending.current)
    pending.current = null
  }, [value])

  useEffect(() => {
    if (open && index >= 0) document.getElementById(optionID)?.scrollIntoView({ block: "nearest" })
  }, [open, index, optionID, query])

  function updateSelection(el: HTMLTextAreaElement) {
    const start = el.selectionStart
    const end = el.selectionEnd
    if (start !== selection.start || end !== selection.end) {
      setSelection({ start, end })
      setDismissed(false)
      setActive(0)
    }
    if (!mentionAt(el.value, start, end)) setCatalog(undefined)
  }

  function replace(text: string, caret: number) {
    field.current?.focus()
    if (text === value) field.current?.setSelectionRange(caret, caret)
    else pending.current = caret
    setSelection({ start: caret, end: caret })
    setDismissed(false)
    setActive(0)
    edit(text)
  }

  function choose(choice: Mention) {
    const el = field.current
    const current = el && mentionAt(el.value, el.selectionStart, el.selectionEnd)
    if (!current) return
    const next = insertMention(el.value, current, choice)
    if (input.maxLength !== undefined && next.text.length > input.maxLength) return
    setCatalog(undefined)
    replace(next.text, next.caret)
  }

  function start() {
    const el = field.current
    if (!el) return
    if (range) { el.focus(); return }
    const { selectionStart, selectionEnd } = el
    if (mentionAt(value, selectionStart, selectionEnd)) {
      el.focus()
      setDismissed(false)
      return
    }
    const prefix = value.slice(0, selectionStart)
    const suffix = value.slice(selectionEnd)
    const trigger = prefix && !/[\s([{>]$/u.test(prefix) ? " @" : "@"
    const text = prefix + trigger + suffix
    if (input.maxLength !== undefined && text.length > input.maxLength) return
    setCatalog(undefined)
    replace(text, prefix.length + trigger.length)
  }

  return <div className="mention-compose">
    <textarea {...input} value={value} ref={el => {
      field.current = el
      if (typeof inputRef === "function") inputRef(el)
      else if (inputRef) inputRef.current = el
    }}
      aria-autocomplete="list" aria-describedby={`${id}-hint`}
      aria-controls={open ? listID : undefined}
      aria-activedescendant={open && index >= 0 ? optionID : undefined}
      onFocus={e => { setFocused(true); updateSelection(e.currentTarget) }}
      onBlur={() => { setFocused(false); setCatalog(undefined) }}
      onSelect={e => updateSelection(e.currentTarget)}
      onChange={e => {
        setDismissed(false)
        setActive(0)
        updateSelection(e.currentTarget)
        edit(e.currentTarget.value)
      }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return
        if (open && e.key === "Escape") {
          e.preventDefault()
          e.stopPropagation()
          setDismissed(true)
          setCatalog(undefined)
          return
        }
        if (open && options.length && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault()
            setActive((index + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length)
            return
          }
          if (e.key === "Enter") {
            e.preventDefault()
            choose(options[index])
            return
          }
        }
        onKeyDown?.(e)
      }} />
    <div className="mention-tools">
      <button className="btn ghost" type="button" aria-label="Insert @ reference" disabled={!!(input.disabled || input.readOnly)}
        onMouseDown={e => e.preventDefault()} onClick={start}>@</button>
      <span className="hint" id={`${id}-hint`}>Type @ to find references. No notifications.</span>
    </div>
    {open && <div className="mention-popup">
      <div className="hint mention-status" role="status">
        {catalog === "error" ? "References unavailable. You can still send text." :
          !catalog ? "Finding references…" : !options.length ? "No matching references." :
            `${options.length} references. ↑ ↓ to select, Enter to insert.`}
        {catalog && catalog !== "error" && catalog.treeUnavailable && " Subthread details unavailable."}
        {catalog && catalog !== "error" && catalog.partial && " Some personal sessions timed out."}
      </div>
      <ul id={listID} role="listbox" aria-label="Mention references">
        {options.map((choice, i) => <li key={`${choice.kind}:${choice.id}`} id={`${listID}-${i}`} role="option"
          aria-selected={i === index} onMouseDown={e => e.preventDefault()} onClick={() => choose(choice)}>
          <span>{choice.label}</span><small>{mentionKinds[choice.kind]}</small>
        </li>)}
      </ul>
    </div>}
  </div>
}
