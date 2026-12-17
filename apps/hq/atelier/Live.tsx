import { memo, useEffect, useEffectEvent, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { ArchiveIcon } from "@radix-ui/react-icons"
import { AgentReference, Markdown } from "./Markdown"
import { MentionComposer } from "./MentionComposer"
import { AgentAvatar, useProfiles, type Agent } from "./AgentProfile"
import { AtelierMemoryReply, sendDraft, SessionBriefing, type MemoryReply } from "./MemoryChat"
import { NewConversation } from "./NewConversation"
import { OutgoingMessage } from "./OutgoingMessage"
import { messageSelection } from "./messageSelection"
import { SpecialistDialog } from "./SpecialistDialog"
import { agentActivity, briefing, draftMessage, findEcho, get, post, save, saved, sessionMessage, type Draft, type Message, type Outgoing, type Quote, type Session, type Snapshot, type Specialist, type Thread, type Workspace } from "./workspace"
import "./live.css"

const labels = { user_message: "Person", agent_message: "Agent", cross_agent_message: "Forwarded by agent" }

export function Live() {
  const [workspace, setWorkspace] = useState<Workspace>()
  const [error, setError] = useState("")
  useEffect(() => {
    document.title = "Atelier · Delta"
    const controller = new AbortController()
    get<Workspace>("threads", controller.signal).then(setWorkspace)
      .catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [])
  if (workspace) return <Desk {...workspace} />
  return <main className="live-start">
    <span className="logo">✳</span>
    <h2>{error ? "Delta unavailable" : "Finding conversations…"}</h2>
    {error && <><p>{error}</p><button className="btn" onClick={() => location.reload()}>Reload</button></>}
  </main>
}

function Desk({ scope, threads: initial, models, agents: initialAgents, sessions: initialSessions, archivedSessions }: Workspace) {
  const [threads, setThreads] = useState(initial)
  const [agents, setAgents] = useState(initialAgents ?? [])
  const [sessions, setSessions] = useState(initialSessions ?? [])
  const [archived, setArchived] = useState(archivedSessions ?? [])
  const [archiveError, setArchiveError] = useState("")
  const [profile, setProfile] = useState<Specialist | "new">()
  const [draftAgent, setDraftAgent] = useState<string>()
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState(() => saved(`${scope}.thread`, ""))
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [outgoing, setOutgoing] = useState<Outgoing>()
  const [memoryReply, setMemoryReply] = useState<{ thread: string; request: string; result: MemoryReply }>()
  const [notice, setNotice] = useState("")
  const [storageError, setStorageError] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries([...initial.map(t => t.id), ...(archivedSessions ?? []).map(s => s.threadId)]
      .map(id => [id, saved(`${scope}.draft.${id}`, { text: "" })])))
  const templates = new Set(agents.map(a => a.template))
  const bound = new Map(sessions.map(s => [s.threadId, s]))
  const sessionFor = agents.find(a => a.id === draftAgent)
  const current = sessionFor ? undefined : threads.find(t => t.id === selected && !templates.has(t.id))
  const binding = current && bound.get(current.id)
  const specialist = sessionFor ?? agents.find(a => a.id === binding?.agentId)
  const ordinary = threads.filter(t => !templates.has(t.id) && !bound.has(t.id))
  const search = query.trim().toLowerCase()
  const choices = ordinary.filter(t => t.title.toLowerCase().includes(search))
  const agentReference = useMemo(() => ({
    has: (id: string) => agents.some(a => a.id === id),
    open: (id: string) => { const agent = agents.find(a => a.id === id); if (agent) setProfile(agent) },
  }), [agents])
  const mentionThread = threads.find(t => t.id === selected && !templates.has(t.id))?.id

  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n" && !busy && !document.querySelector("dialog[open]")) {
        e.preventDefault()
        setCreating(true)
      }
      if (e.key === "Escape") setOpen(false)
    }
    window.addEventListener("keydown", shortcut)
    return () => window.removeEventListener("keydown", shortcut)
  }, [busy])

  function select(id: string) {
    setOutgoing(undefined)
    setMemoryReply(undefined)
    setDraftAgent(undefined)
    save(`${scope}.thread`, id)
    setNotice("")
    setSelected(id)
    setOpen(false)
  }

  function edit(id: string, draft: Draft) {
    setStorageError(!save(`${scope}.draft.${id}`, draft.text || draft.handoff || draft.quote || draft.brief ? draft : null))
    setDrafts(prev => ({ ...prev, [id]: draft }))
    setNotice("")
  }

  async function archiveSession(session: Session, archive: boolean) {
    if (busy) return
    const id = session.threadId
    setBusy(true)
    setArchiveError("")
    try {
      const response = await post(scope, `/${id}/archive`, JSON.stringify({ archived: archive }))
      if (response.status !== 204) {
        setArchiveError("Change not confirmed. Check Delta and refresh Atelier.")
        return
      }
      if (archive) {
        setArchived(prev => [session, ...prev])
        setSessions(prev => prev.filter(s => s.threadId !== id))
        setThreads(prev => prev.filter(t => t.id !== id))
        if (current?.id === id) {
          select(sessions.find(s => s.agentId === session.agentId && s.threadId !== id)?.threadId ?? "")
        }
      } else {
        setArchived(prev => prev.filter(s => s.threadId !== id))
        setSessions(prev => [session, ...prev])
        setThreads(prev => [{ id, title: session.title }, ...prev])
        setCollapsed(prev => {
          const next = new Set(prev)
          next.delete(session.agentId)
          return next
        })
        setQuery("")
        select(id)
      }
    } catch {
      setArchiveError("Lost contact. Check Delta before trying again.")
    } finally {
      setBusy(false)
    }
  }

  async function send(id: string, draft: Draft, messages: Message[] = []) {
    if (!draft.text.trim()) return
    const request = draftMessage(draft)
    const text = draft.brief ? briefing(draft.brief, request) : request
    setBusy(true)
    setMemoryReply(undefined)
    setOutgoing({ text, request, previous: new Set(messages.map(m => m.id)), accepted: false })
    // Keep a recovery copy across reloads, but clear the visible composer now.
    setStorageError(!save(`${scope}.draft.${id}`, { ...draft, uncertain: true }))
    setDrafts(prev => ({ ...prev, [id]: { text: "" } }))
    setNotice("")
    try {
      const response = await sendDraft(scope, id, draft, bound.has(id))
      if (response.status === 204) {
        edit(id, { text: "" })
        setOutgoing(prev => prev && { ...prev, accepted: true })
        if (response.headers.get("X-Atelier-Memory") === "learned") {
          setNotice("Memory updated · Review or undo in the agent’s profile.")
        }
      } else if (response.status === 200 && response.headers.get("Content-Type")?.includes("application/json")) {
        const result: MemoryReply = await response.json()
        setOutgoing(undefined)
        edit(id, { text: "", brief: draft.brief })
        setMemoryReply({ thread: id, request, result })
      } else {
        setOutgoing(undefined)
        edit(id, { ...draft, uncertain: ![400, 403, 404, 503].includes(response.status) })
        setNotice(await response.text())
      }
    } catch {
      setOutgoing(undefined)
      edit(id, { ...draft, uncertain: true })
      setNotice("Lost contact with Atelier.")
    } finally {
      setBusy(false)
    }
  }

  function start(agent: Specialist) {
    if (busy) return
    setProfile(undefined)
    setOpen(false)
    setDraftAgent(agent.id)
    setNotice("")
  }

  function created(thread: Thread, prompt: string, handoff?: string, session?: Session, brief?: Specialist) {
    if (session) {
      setSessions(prev => [session, ...prev])
      setCollapsed(prev => {
        const next = new Set(prev)
        next.delete(session.agentId)
        return next
      })
    }
    setThreads(prev => [thread, ...prev.filter(t => t.id !== thread.id)])
    setQuery("")
    setCreating(false)
    select(thread.id)
    if (handoff) edit(thread.id, { text: prompt, handoff })
    else if (prompt.trim()) void send(thread.id, { text: prompt, brief })
  }

  return <AgentReference.Provider value={agentReference}><div className="app live">
    {profile && <SpecialistDialog key={profile === "new" ? "new" : `${profile.id}:${profile.version}`}
      scope={scope} profile={profile === "new" ? undefined : profile} threads={ordinary} models={models ?? []}
      close={() => setProfile(undefined)} start={start} saved={next => {
        setAgents(prev => [next, ...prev.filter(a => a.id !== next.id)])
        setProfile(next)
      }} />}
    {creating && <NewConversation scope={scope} mentionThread={mentionThread}
      catalog={models ?? []} created={created} close={() => setCreating(false)} />}
    {open && <button className="live-shade" aria-label="Dismiss conversations" onClick={() => setOpen(false)} />}
    <aside className="side" data-open={open}>
      <div className="brand"><span className="logo">✳</span><strong>Atelier</strong><span className="chip private">Delta</span></div>
      <button className="btn live-new" disabled={busy} onClick={() => setCreating(true)}>＋ New conversation <kbd>⌘ N</kbd></button>
      <input type="search" value={query} onChange={e => setQuery(e.target.value)}
        placeholder="Search recent threads" aria-label="Search recent threads" />
      <nav className="nav" aria-label="Conversations">
        <div className="composer-row">
          <div className="eyebrow">Agents</div>
          <button type="button" className="btn ghost" disabled={busy} onClick={() => setProfile("new")}>＋ New agent</button>
        </div>
        {agents.map(agent => {
          const all = sessions.filter(s => s.agentId === agent.id)
          const expanded = !!search || !collapsed.has(agent.id)
          const matches = agent.name.toLowerCase().includes(search) ? all :
            all.filter(s => s.title.toLowerCase().includes(search))
          if (!matches.length && !agent.name.toLowerCase().includes(search)) return null
          return <div key={agent.id} className="agent-group">
            <div className="agent-line">
              <AgentAvatar name={agent.name} color="Mint" onClick={() => setProfile(agent)} />
              <button type="button" className="conv" disabled={busy} aria-current={sessionFor?.id === agent.id ? "page" : undefined}
                onClick={() => all.length ? select(all[0].threadId) : start(agent)}>
                <strong className="conv-name">{agent.name}</strong>
                <span className="mini">{agent.personal ? "Personal" : "Org"}</span>
              </button>
              {!!all.length && !search && <button className="btn ghost" type="button" aria-expanded={expanded}
                aria-label={`Sessions with ${agent.name}`} onClick={() => setCollapsed(prev => {
                  const next = new Set(prev)
                  if (next.has(agent.id)) next.delete(agent.id)
                  else next.add(agent.id)
                  return next
                })}>{expanded ? "⌄" : "›"}</button>}
              <button type="button" className="btn ghost" aria-label={`New session with ${agent.name}`}
                title="New session" disabled={busy} onClick={() => start(agent)}>＋</button>
            </div>
            {expanded && matches.map(s => <div className="session-line" key={s.threadId}>
              <button type="button" className="conv agent-session" disabled={busy}
                aria-current={current?.id === s.threadId ? "page" : undefined} onClick={() => select(s.threadId)}>
                <span className="conv-name">{s.title}</span>
                {drafts[s.threadId]?.text && <span className="mini">{drafts[s.threadId].uncertain ? "Check" : "Draft"}</span>}
              </button>
              <button type="button" className="act archive-session" disabled={busy}
                aria-label={`Archive ${s.title}`} title="Archive session in Delta" onClick={() => archiveSession(s, true)}>
                <ArchiveIcon aria-hidden="true" />
              </button>
            </div>)}
          </div>
        })}
        {!!archived.length && <details className="session-archive">
          <summary>Archived sessions · {archived.length}</summary>
          {archived.map(s => <div key={s.threadId} className="session-line">
            <span className="conv-name" title={s.title}>{s.title}</span>
            <button className="act" type="button" disabled={busy} aria-label={`Restore ${s.title}`}
              onClick={() => archiveSession(s, false)}>Restore</button>
          </div>)}
        </details>}
        <div className="eyebrow">Conversations · {choices.length}</div>
        {choices.map(t => <button key={t.id} className="conv" disabled={busy} title={`${t.title} · ${t.id}`}
          aria-current={current?.id === t.id ? "page" : undefined} onClick={() => select(t.id)}>
          <span className="room-glyph">#</span><span className="conv-name">{t.title}</span>
          {drafts[t.id]?.text && <span className="mini">{drafts[t.id].uncertain ? "Check" : "Draft"}</span>}
        </button>)}
        {!choices.length && <p className="hint">No matching threads</p>}
      </nav>
      {archiveError && <div role="alert" className="hint">{archiveError}</div>}
      <div className="side-foot hint">Drafts saved in this browser · Local Delta CLI</div>
    </aside>
    <main className="main">
      <header className="head">
        <button className="btn menu" disabled={busy} onClick={() => setOpen(true)} aria-label="Conversations">☰</button>
        {specialist && <AgentAvatar name={specialist.name} color="Mint" onClick={() => setProfile(specialist)} />}
        <div className="head-title"><h1>{sessionFor?.name ?? binding?.title ?? current?.title ?? "Atelier"}</h1>
          <span className="hint">{sessionFor ? `${sessionFor.role} · New session` :
            specialist ? `${specialist.name} · ${specialist.personal ? "Personal" : "Organization"} · AGENT.md v${binding?.version}` :
            current ? `Delta thread · ${current.id.slice(0, 12)}… · Recent activity` : "One conversation at a time"}</span>
        </div>
        {current && <a className="btn" href={`delta://thread/${current.id}`}>Open in Delta ↗</a>}
      </header>
      {storageError && <div className="banner">Browser storage unavailable. Keep this page open to preserve your draft.</div>}
      {sessionFor ? <NewConversation key={sessionFor.id} scope={scope} mentionThread={mentionThread} specialist={sessionFor}
        replaced={next => setAgents(prev => prev.map(a => a.id === next.id ? next : a))}
        setBusy={setBusy} created={created} close={() => setDraftAgent(undefined)} /> :
        current ? <Conversation key={current.id} scope={scope} thread={current} specialist={specialist} showSpecialist={setProfile}
        sessionVersion={binding?.version}
        draft={drafts[current.id] ?? { text: "" }}
        busy={busy} setBusy={setBusy} notice={notice} setNotice={setNotice}
        edit={draft => edit(current.id, draft)} outgoing={outgoing} clearOutgoing={setOutgoing}
        memoryReply={memoryReply?.thread === current.id ? memoryReply : undefined}
        send={messages => send(current.id, drafts[current.id], messages)} /> :
        <section className="live-start">
          <span className="logo">✳</span>
          <h2>What are we working on?</h2>
          <p>Start a chat or pick up a recent conversation.</p>
          <button className="btn primary" onClick={() => setCreating(true)}>Start a conversation</button>
        </section>}
    </main>
  </div></AgentReference.Provider>
}

function Conversation({ scope, thread, specialist, sessionVersion, showSpecialist, draft, edit, send, outgoing, clearOutgoing, busy, setBusy, notice, setNotice, memoryReply }: {
  scope: string
  thread: Thread
  specialist?: Specialist
  sessionVersion?: number
  showSpecialist: (profile: Specialist) => void
  draft: Draft
  edit: (draft: Draft) => void
  send: (messages: Message[]) => void
  outgoing?: Outgoing
  clearOutgoing: (value: undefined) => void
  busy: boolean
  setBusy: (busy: boolean) => void
  notice: string
  setNotice: (notice: string) => void
  memoryReply?: { request: string; result: MemoryReply }
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>({ messages: [], running: null })
  const profiles = useProfiles(`${scope}.profiles.${thread.id}`)
  const [connection, setConnection] = useState("Connecting")
  const [confirmStop, setConfirmStop] = useState(false)
  const [selection, setSelection] = useState<Quote>()
  const composer = useRef<HTMLTextAreaElement>(null)
  const bottom = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const connected = connection === "Connected"
  const canSend = connected && !busy && draft.text.trim() && !draft.uncertain && !draft.handoff
  const running = connected && snapshot.running === true
  const echoed = outgoing && findEcho(snapshot.messages, outgoing)?.id
  // Attribution is local presentation only. A sender named Atelier alone
  // doesn't mean this browser authored a message in a shared conversation.
  const sentKey = `${scope}.sent.${thread.id}`
  const [sentIDs, setSentIDs] = useState(() => saved<string[]>(sentKey, []))
  const activity = running ? agentActivity(snapshot) : ""
  const last = snapshot.messages.at(-1)
  const waiting = connected && snapshot.running === false && last?.awaitingTurn && !memoryReply && (!outgoing || echoed)
  const canReply = !busy && !draft.handoff && !draft.uncertain && !confirmStop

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
    // Read synchronously: the first key can precede selectionchange.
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
  useEffect(() => {
    if (pinned.current) bottom.current?.scrollIntoView()
  }, [snapshot, outgoing, memoryReply])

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

  return <>
    {profiles.dialog}
    <section className="thread" aria-label="Messages" onScroll={e => {
      const el = e.currentTarget
      pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    }}>
      {!snapshot.messages.length && !outgoing && !running && !memoryReply && <p className="empty">{connected ? "No messages yet." : connection}</p>}
      {snapshot.messages.map(m => <MessageRow key={m.id} {...m} {...profiles.appearance(m.author)}
        mine={m.kind === "cross_agent_message" && m.author === "Atelier" && (m.id === echoed || sentIDs.includes(m.id))}
        text={sessionVersion && m.kind === "cross_agent_message" ? sessionMessage(m.text, sessionVersion) : m.text}
        specialist={specialist} showSpecialist={showSpecialist}
        showProfile={profiles.open} inactive={!connected || snapshot.running === false} />)}
      {outgoing && !echoed && <OutgoingMessage text={outgoing.request ?? outgoing.text} accepted={outgoing.accepted} />}
      {waiting && <WaitingForTurn key={last.id} agent={specialist?.name ?? "the agent"} thread={thread.id} />}
      {memoryReply && <AtelierMemoryReply {...memoryReply} />}
      <div ref={bottom} />
    </section>
    <form className="composer" onSubmit={e => {
      e.preventDefault()
      if (!canSend || confirmStop) return
      pinned.current = true
      send(snapshot.messages)
    }}>
      <div className="composer-row small">
        <span role="status" className={running ? "working activity" : "muted"}>
          {waiting ? "Delivered · Waiting for Delta to start a turn…" :
            activity ? `${specialist?.name ?? "Agent"} · ${activity}` :
            !connected ? connection : outgoing && !echoed ? "" :
            snapshot.running === false ? "Idle" : connection}
        </span>
        <span role="status">{notice}</span>
        {selection && canReply && <button className="btn" type="button" onMouseDown={e => e.preventDefault()}
          onClick={() => reply(selection)}>Reply to selection</button>}
        {running && <button type="button" className="btn stop" disabled={busy} onClick={() => setConfirmStop(true)}>Stop…</button>}
        {!connected && connection !== "Connecting" && <>
          <button type="button" className="btn" onClick={() => location.reload()}>Reconnect</button>
        </>}
      </div>
      {draft.quote && <div className="reply-preview" role="group" aria-label="Replying to">
        <div className="quote"><b>Replying to {draft.quote.author}</b><span>{draft.quote.text}</span></div>
        <button type="button" className="act" aria-label="Cancel reply" onClick={() => {
          edit({ ...draft, quote: undefined })
          composer.current?.focus()
        }}>×</button>
      </div>}
      <MentionComposer scope={scope} thread={thread.id} inputRef={composer} rows={4}
        aria-label="Follow-up" placeholder="What should we do next?" value={draft.text} readOnly={busy}
        edit={text => { edit({ ...draft, text }); setConfirmStop(false) }}
        onKeyDown={e => {
          if (e.key === "Escape" && draft.quote) edit({ ...draft, quote: undefined })
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canSend) {
            e.preventDefault()
            e.currentTarget.form?.requestSubmit()
          }
        }} />
      {draft.handoff && <div className="next">
        <strong>Select {draft.handoff} in Delta</strong>
        <p>Open this thread in Delta and choose the agent under Other Agents. Atelier can’t verify the selection. Nothing has been sent.</p>
        <div className="composer-row">
          <a href={`delta://thread/${thread.id}`}>Open in Delta ↗</a>
          <button type="button" className="btn" onClick={() => edit({ text: draft.text })}>I selected it · Enable sending</button>
        </div>
      </div>}
      {!busy && draft.uncertain && <div className="next">
        <strong>Did this message arrive?</strong>
        <p>Check this thread in Delta. Retry here only if your message is missing. Nothing is resent automatically.</p>
        <div className="composer-row">
          <a href={`delta://thread/${thread.id}`}>Check in Delta ↗</a>
          <button type="button" className="btn" onClick={() => edit({ text: "", brief: draft.brief })}>Discard draft</button>
          <button type="button" className="btn" disabled={!connected || !draft.text.trim() || running || confirmStop}
            onClick={() => { pinned.current = true; send(snapshot.messages) }}>I checked · Retry here</button>
        </div>
      </div>}
      {confirmStop && <div className="next">
        <strong>Stop work in {thread.title}?</strong>
        <p>This stops the current turn for everyone, even if a teammate started it. It won’t undo changes.</p>
        <div className="composer-row">
          <button className="btn" type="button" onClick={() => setConfirmStop(false)}>Cancel</button>
          <button type="button" className="btn stop" disabled={!running || busy} onClick={stop}>Confirm stop</button>
        </div>
      </div>}
      {draft.brief && draft.text.trim() && <SessionBriefing agent={draft.brief} text={draftMessage(draft)} />}
      <div className="composer-row">
        <span className="small muted">Via Atelier agent</span>
        <button className="btn ghost" type="button" disabled={!draft.text.trim()} onClick={async () => {
          try { await navigator.clipboard.writeText(draftMessage(draft)); setNotice("Copied · Paste in Delta to send as yourself.") }
          catch { setNotice("Select the draft and copy it manually.") }
        }}>Copy draft</button>
        {!confirmStop && <button type="submit" className="btn primary" disabled={!canSend}>Send</button>}
      </div>
    </form>
  </>
}

function WaitingForTurn({ agent, thread }: { agent: string; thread: string }) {
  const [delayed, setDelayed] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setDelayed(true), 10000)
    return () => window.clearTimeout(timer)
  }, [])
  if (!delayed) return null
  return <div className="next" role="status">
    <strong>Message delivered, but {agent} hasn’t started a turn.</strong>
    <p>Check the agent and model in Delta. If the thread is still idle, ask it to answer the last message there. Don’t resend the original.</p>
    <a href={`delta://thread/${thread}`}>Open this session in Delta ↗</a>
  </div>
}

function selectedQuote() {
  const passage = messageSelection()
  const author = passage?.body.dataset.author
  if (passage && author) return { author, text: passage.text }
}

const MessageRow = memo(function MessageRow({ id, kind, text, author, mine, open, inactive, nickname, color, showProfile, specialist, showSpecialist }: Message & {
  mine: boolean
  inactive: boolean; nickname: string; color: string; showProfile: (agent: Agent) => void
  specialist?: Specialist; showSpecialist: (profile: Specialist) => void
}) {
  if (kind === "tool_call") return <div className="live-tool"><span aria-hidden="true">↳</span> {open && inactive ? `${text.split(" (")[0]} · incomplete` : text}</div>
  const agent = kind === "agent_message"
  const name = mine ? "You" : (agent && (specialist?.name || nickname)) || author || labels[kind]
  return <article className="msg">
    {agent && <AgentAvatar name={name} color={color}
      onClick={() => specialist ? showSpecialist(specialist) : showProfile({ id: author, name: author || "Agent", role: "Delta agent" })} />}
    <div className="msg-body">
      <div className="msg-meta"><strong>{name}</strong>
        {author && <span className="badge">{mine ? "via Atelier" : agent && specialist ? author : labels[kind]}</span>}
        {open && inactive && <span className="working">Partial reply</span>}</div>
      <div data-message={id} data-author={name}><Markdown text={text} /></div>
    </div>
  </article>
})
