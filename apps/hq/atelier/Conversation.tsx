import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { useProfiles } from "./AgentProfile"
import { Composer } from "./Composer"
import { Dock } from "./Dock"
import { sendDraft, type MemoryReply } from "./MemoryChat"
import { messageSelection } from "./messageSelection"
import { SelectionReply } from "./SelectionReply"
import { Transcript } from "./Transcript"
import { agentActivity, briefing, draftMessage, findEcho, post, save, saved, type Draft, type Message,
  type Outgoing, type Quote, type Session, type Snapshot, type Specialist, type Thread } from "./workspace"

export function useConversationSend(scope: string, setBusy: (busy: boolean) => void,
  writeDraft: (id: string, draft: Draft, recovery?: Draft) => void) {
  const [outgoing, setOutgoing] = useState<Outgoing>()
  const [memoryReply, setMemoryReply] = useState<{ thread: string; request: string; result: MemoryReply }>()
  const [notice, setNotice] = useState("")

  function reset() {
    setOutgoing(undefined)
    setMemoryReply(undefined)
    setNotice("")
  }

  async function send(id: string, draft: Draft, bound: boolean, messages: Message[] = []) {
    if (!draft.text.trim()) return
    const request = draftMessage(draft)
    const text = draft.brief ? briefing(draft.brief, request) : request
    setBusy(true)
    setMemoryReply(undefined)
    setOutgoing({ text, request, previous: new Set(messages.map(m => m.id)), accepted: false })
    // Keep a recovery copy across reloads, but clear the visible composer now.
    writeDraft(id, { text: "" }, { ...draft, uncertain: true })
    setNotice("")
    try {
      const response = await sendDraft(scope, id, draft, bound)
      if (response.status === 204) {
        writeDraft(id, { text: "" })
        setNotice("")
        setOutgoing(prev => prev && { ...prev, accepted: true })
        if (response.headers.get("X-Atelier-Memory") === "learned") {
          setNotice("Memory updated · Review or undo in the agent’s profile.")
        }
      } else if (response.status === 200 && response.headers.get("Content-Type")?.includes("application/json")) {
        const result: MemoryReply = await response.json()
        setOutgoing(undefined)
        writeDraft(id, { text: "", brief: draft.brief })
        setNotice("")
        setMemoryReply({ thread: id, request, result })
      } else {
        setOutgoing(undefined)
        writeDraft(id, { ...draft, uncertain: ![400, 403, 404, 503].includes(response.status) })
        setNotice("")
        setNotice(await response.text())
      }
    } catch {
      setOutgoing(undefined)
      writeDraft(id, { ...draft, uncertain: true })
      setNotice("Lost contact with Atelier.")
    } finally {
      setBusy(false)
    }
  }

  return { outgoing, clearOutgoing: setOutgoing, memoryReply, notice, setNotice, send, reset }
}

export function Conversation({ scope, thread, specialist, session, showSpecialist, draft, edit, sendState, busy, setBusy, focusOnEntry }: {
  scope: string
  thread: Thread
  specialist?: Specialist
  session?: Session
  showSpecialist: (profile: Specialist) => void
  draft: Draft
  edit: (draft: Draft) => void
  sendState: ReturnType<typeof useConversationSend>
  busy: boolean
  setBusy: (busy: boolean) => void
  focusOnEntry: boolean
}) {
  const { outgoing, clearOutgoing, notice, setNotice, send } = sendState
  const memoryReply = sendState.memoryReply?.thread === thread.id ? sendState.memoryReply : undefined
  const [snapshot, setSnapshot] = useState<Snapshot>({ messages: [], running: null })
  const profiles = useProfiles(`${scope}.profiles.${thread.id}`)
  const [connection, setConnection] = useState("Connecting")
  const [confirmStop, setConfirmStop] = useState(false)
  const [selection, setSelection] = useState<Quote>()
  const composer = useRef<HTMLTextAreaElement>(null)
  const sendOrigin = useRef<number>(undefined)
  const pinned = useRef(true)
  const connected = connection === "Connected"
  const canSend = connected && !busy && !!draft.text.trim() && !draft.uncertain && !draft.handoff
  const running = connected && snapshot.running === true
  const echoed = outgoing && findEcho(snapshot.messages, outgoing)?.id
  // A sender named Atelier alone doesn't mean this browser authored the message.
  const sentKey = `${scope}.sent.${thread.id}`
  const [sentIDs, setSentIDs] = useState(() => saved<string[]>(sentKey, []))
  const activity = running ? agentActivity(snapshot) : ""
  const last = snapshot.messages.at(-1)
  const waiting = connected && snapshot.running === false && !!last?.awaitingTurn && !memoryReply && (!outgoing || !!echoed)
  const canReply = !busy && !draft.handoff && !draft.uncertain && !confirmStop

  useLayoutEffect(() => {
    if (focusOnEntry) composer.current?.focus({ preventScroll: true })
  }, [focusOnEntry])

  function reply(quote: Quote, firstKey = "") {
    window.getSelection()?.removeAllRanges()
    setSelection(undefined)
    const separator = firstKey === "@" && /\S$/u.test(draft.text) ? " " : ""
    const text = draft.text + separator + firstKey
    flushSync(() => edit({ ...draft, quote, text }))
    composer.current?.setSelectionRange(text.length, text.length)
    composer.current?.focus()
  }

  const typeToReply = useEffectEvent((event: KeyboardEvent) => {
    if (!canReply || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey ||
        event.altKey || event.key.length !== 1 || document.querySelector("dialog[open]")) return
    if (event.target instanceof Element && event.target.closest("input, textarea, select, button, [contenteditable]")) return
    // The first key can precede selectionchange.
    const quote = selectedQuote()
    if (!quote) return
    event.preventDefault()
    reply(quote, event.key)
  })

  useEffect(() => {
    function changed() { setSelection(selectedQuote()) }
    document.addEventListener("selectionchange", changed)
    document.addEventListener("keydown", typeToReply)
    return () => {
      document.removeEventListener("selectionchange", changed)
      document.removeEventListener("keydown", typeToReply)
    }
  }, [])

  useEffect(() => {
    if (!outgoing?.accepted) return
    if (echoed) {
      const ids = [...sentIDs, echoed].slice(-60)
      save(sentKey, ids)
      setSentIDs(ids)
      clearOutgoing(undefined)
      return
    }
    // The watch is a bounded window. Never keep a stale placeholder forever.
    const timer = window.setTimeout(() => clearOutgoing(undefined), 15000)
    return () => window.clearTimeout(timer)
  }, [outgoing, echoed, clearOutgoing, sentIDs, sentKey])

  useEffect(() => {
    const stream = new EventSource(`/api/threads/${thread.id}`)
    let currentTurn: string | undefined
    stream.onmessage = event => {
      const next: Snapshot = JSON.parse(event.data)
      setSnapshot(next)
      setConnection("Connected")
      if (!next.running || next.turnId !== currentTurn) setConfirmStop(false)
      currentTurn = next.turnId
    }
    stream.onerror = () => {
      setConfirmStop(false)
      setConnection(stream.readyState === EventSource.CLOSED ? "Unavailable" : "Reconnecting")
    }
    return () => stream.close()
  }, [thread.id])

  async function stop() {
    setBusy(true)
    setConfirmStop(false)
    setNotice("Requesting stop…")
    try {
      const response = await post(scope, `/${thread.id}/stop`)
      setNotice(response.ok ? "Stop requested" : await response.text())
    } catch {
      setNotice("Stop not confirmed. Check Delta.")
    } finally {
      setBusy(false)
    }
  }

  function sendCurrent() {
    pinned.current = true
    composer.current?.focus({ preventScroll: true })
    sendOrigin.current = composer.current?.getBoundingClientRect().top
    void send(thread.id, draft, !!session, snapshot.messages)
  }

  const status = waiting ? "Delivered · Waiting for Delta to start a turn…" :
    activity ? `${specialist?.name ?? "Agent"} · ${activity}` :
    !connected ? connection : outgoing && !echoed ? "" :
    snapshot.running === false ? "Idle" : connection

  return <>
    {profiles.dialog}
    <Dock composer={<Composer scope={scope} thread={thread} inputRef={composer} draft={draft} edit={edit}
      busy={busy} canSend={canSend} send={sendCurrent} status={status} notice={notice} setNotice={setNotice}
      reconnect={!connected && connection !== "Connecting"}
      canRetry={connected && !!draft.text.trim() && !running && !confirmStop}
      mark={activity === "Writing…" ? "writing" : running ? "thinking" : "rest"}
      running={running} confirmStop={confirmStop} setConfirmStop={setConfirmStop} stop={stop} />}>
      <Transcript snapshot={snapshot} connection={connection} outgoing={outgoing} echoed={echoed}
        sentIDs={sentIDs} memoryReply={memoryReply} specialist={specialist} sessionVersion={session?.version}
        thread={thread.id} waiting={waiting} pinned={pinned} sendOrigin={sendOrigin} activity={activity}
        appearance={profiles.appearance} showProfile={profiles.open} showSpecialist={showSpecialist} />
      {selection && canReply && <SelectionReply quote={selection} reply={reply} />}
    </Dock>
  </>
}

function selectedQuote() {
  const passage = messageSelection()
  const author = passage?.body.dataset.author
  if (passage && author) return { author, text: passage.text }
}
