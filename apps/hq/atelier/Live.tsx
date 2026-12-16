import { memo, useEffect, useEffectEvent, useRef, useState } from "react"
import { Markdown } from "./Markdown"
import { AgentAvatar, useProfiles, type Agent } from "./AgentProfile"
import { NewConversation } from "./NewConversation"
import { OutgoingMessage } from "./OutgoingMessage"
import { messageSelection } from "./messageSelection"
import { SpecialistDialog } from "./SpecialistDialog"
import { agentActivity, draftMessage, get, hasEcho, post, save, saved, type Draft, type Message, type Outgoing, type Quote, type Session, type Snapshot, type Specialist, type Thread, type Workspace } from "./workspace"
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

function Desk({ scope, threads: initial, models, agents: initialAgents, sessions: initialSessions }: Workspace) {
  const [threads, setThreads] = useState(initial)
  const [agents, setAgents] = useState(initialAgents ?? [])
  const [sessions, setSessions] = useState(initialSessions ?? [])
  const [profile, setProfile] = useState<Specialist | "new">()
  const [draftAgent, setDraftAgent] = useState<string>()
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState(() => saved(`${scope}.thread`, ""))
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [outgoing, setOutgoing] = useState<Outgoing>()
  const [notice, setNotice] = useState("")
  const [storageError, setStorageError] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(initial.map(t => [t.id, saved(`${scope}.draft.${t.id}`, { text: "" })])))
  const templates = new Set(agents.map(a => a.template))
  const bound = new Map(sessions.map(s => [s.threadId, s]))
  const sessionFor = agents.find(a => a.id === draftAgent)
  const current = sessionFor ? undefined : threads.find(t => t.id === selected && !templates.has(t.id))
  const binding = current && bound.get(current.id)
  const specialist = sessionFor ?? agents.find(a => a.id === binding?.agentId)
  const ordinary = threads.filter(t => !templates.has(t.id) && !bound.has(t.id))
  const search = query.trim().toLowerCase()
  const choices = ordinary.filter(t => t.title.toLowerCase().includes(search))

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
    setDraftAgent(undefined)
    save(`${scope}.thread`, id)
    setNotice("")
    setSelected(id)
    setOpen(false)
  }

  function edit(id: string, draft: Draft) {
    setStorageError(!save(`${scope}.draft.${id}`, draft.text || draft.handoff || draft.quote ? draft : null))
    setDrafts(prev => ({ ...prev, [id]: draft }))
    setNotice("")
  }

  async function send(id: string, draft: Draft, messages: Message[] = []) {
    if (!draft.text.trim()) return
    const text = draftMessage(draft)
    setBusy(true)
    setOutgoing({ text, previous: new Set(messages.map(m => m.id)), accepted: false })
    // Keep a recovery copy across reloads, but clear the visible composer now.
    setStorageError(!save(`${scope}.draft.${id}`, { ...draft, uncertain: true }))
    setDrafts(prev => ({ ...prev, [id]: { text: "" } }))
    setNotice("")
    try {
      const response = await post(scope, `/${id}`, text)
      if (response.status === 204) {
        edit(id, { text: "" })
        setOutgoing(prev => prev && { ...prev, accepted: true })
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

  function created(thread: Thread, prompt: string, handoff?: string, session?: Session) {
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
    else if (prompt.trim()) void send(thread.id, { text: prompt })
  }

  return <div className="app live">
    {profile && <SpecialistDialog key={profile === "new" ? "new" : `${profile.id}:${profile.version}`}
      scope={scope} profile={profile === "new" ? undefined : profile} threads={ordinary} models={models ?? []}
      close={() => setProfile(undefined)} start={start} saved={next => {
        setAgents(prev => [next, ...prev.filter(a => a.id !== next.id)])
        setProfile(next)
      }} />}
    {creating && <NewConversation scope={scope} catalog={models ?? []} created={created} close={() => setCreating(false)} />}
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
            {expanded && matches.map(s => <button key={s.threadId} type="button" className="conv agent-session" disabled={busy}
              aria-current={current?.id === s.threadId ? "page" : undefined} onClick={() => select(s.threadId)}>
              <span className="conv-name">{s.title}</span>
              {drafts[s.threadId]?.text && <span className="mini">{drafts[s.threadId].uncertain ? "Check" : "Draft"}</span>}
            </button>)}
          </div>
        })}
        <div className="eyebrow">Conversations · {choices.length}</div>
        {choices.map(t => <button key={t.id} className="conv" disabled={busy} title={`${t.title} · ${t.id}`}
          aria-current={current?.id === t.id ? "page" : undefined} onClick={() => select(t.id)}>
          <span className="room-glyph">#</span><span className="conv-name">{t.title}</span>
          {drafts[t.id]?.text && <span className="mini">{drafts[t.id].uncertain ? "Check" : "Draft"}</span>}
        </button>)}
        {!choices.length && <p className="hint">No matching threads</p>}
      </nav>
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
      {sessionFor ? <NewConversation key={sessionFor.id} scope={scope} specialist={sessionFor}
        setBusy={setBusy} created={created} close={() => setDraftAgent(undefined)} /> :
        current ? <Conversation key={current.id} scope={scope} thread={current} specialist={specialist} showSpecialist={setProfile}
        draft={drafts[current.id] ?? { text: "" }}
        busy={busy} setBusy={setBusy} notice={notice} setNotice={setNotice}
        edit={draft => edit(current.id, draft)} outgoing={outgoing} clearOutgoing={setOutgoing}
        send={messages => send(current.id, drafts[current.id], messages)} /> :
        <section className="live-start">
          <span className="logo">✳</span>
          <h2>What are we working on?</h2>
          <p>Start a chat or pick up a recent conversation.</p>
          <button className="btn primary" onClick={() => setCreating(true)}>Start a conversation</button>
        </section>}
    </main>
  </div>
}

function Conversation({ scope, thread, specialist, showSpecialist, draft, edit, send, outgoing, clearOutgoing, busy, setBusy, notice, setNotice }: {
  scope: string
  thread: Thread
  specialist?: Specialist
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
  const echoed = outgoing && hasEcho(snapshot.messages, outgoing)
  const activity = running ? agentActivity(snapshot) : ""
  const canReply = !busy && !draft.handoff && !draft.uncertain && !confirmStop

  function reply(quote: Quote, firstKey = "") {
    window.getSelection()?.removeAllRanges()
    setSelection(undefined)
    edit({ ...draft, quote, text: draft.text + firstKey })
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
      clearOutgoing(undefined)
      return
    }
    // The watch is a bounded window. Never keep a stale placeholder forever.
    const timer = window.setTimeout(() => clearOutgoing(undefined), 15000)
    return () => window.clearTimeout(timer)
  }, [outgoing, echoed, clearOutgoing])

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
  }, [snapshot, outgoing])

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
      {!snapshot.messages.length && !outgoing && !running && <p className="empty">{connected ? "No messages yet." : connection}</p>}
      {snapshot.messages.map(m => <MessageRow key={m.id} {...m} {...profiles.appearance(m.author)}
        specialist={specialist} showSpecialist={showSpecialist}
        showProfile={profiles.open} inactive={!connected || snapshot.running === false} />)}
      {outgoing && !echoed && <OutgoingMessage text={outgoing.text} accepted={outgoing.accepted} />}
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
          {activity ? `${specialist?.name ?? "Agent"} · ${activity}` :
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
      <textarea ref={composer} rows={4} aria-label="Follow-up" placeholder="What should we do next?" value={draft.text} readOnly={busy}
        onChange={e => { edit({ ...draft, text: e.target.value }); setConfirmStop(false) }}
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
        <p>Delivery was not confirmed. Check the thread before retrying. Nothing will be resent automatically.</p>
        <div className="composer-row">
          <button type="button" className="btn" onClick={() => edit({ text: "" })}>Discard draft</button>
          <button type="button" className="btn" onClick={() => edit({ ...draft, uncertain: false })}>I checked · enable sending</button>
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

function selectedQuote() {
  const passage = messageSelection()
  const author = passage?.body.dataset.author
  if (passage && author) return { author, text: passage.text }
}

const MessageRow = memo(function MessageRow({ id, kind, text, author, open, inactive, nickname, color, showProfile, specialist, showSpecialist }: Message & {
  inactive: boolean; nickname: string; color: string; showProfile: (agent: Agent) => void
  specialist?: Specialist; showSpecialist: (profile: Specialist) => void
}) {
  if (kind === "tool_call") return <div className="live-tool"><span aria-hidden="true">↳</span> {open && inactive ? `${text.split(" (")[0]} · incomplete` : text}</div>
  const agent = kind === "agent_message"
  const name = (agent && (specialist?.name || nickname)) || author || labels[kind]
  return <article className="msg">
    {agent && <AgentAvatar name={name} color={color}
      onClick={() => specialist ? showSpecialist(specialist) : showProfile({ id: author, name: author || "Agent", role: "Delta agent" })} />}
    <div className="msg-body">
      <div className="msg-meta"><strong>{name}</strong>
        {author && <span className="badge">{agent && specialist ? author : labels[kind]}</span>}
        {open && inactive && <span className="working">Partial reply</span>}</div>
      <div data-message={id} data-author={name}><Markdown text={text} /></div>
    </div>
  </article>
})
