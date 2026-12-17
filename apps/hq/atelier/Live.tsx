import { AnimatePresence, motion } from "motion/react"
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { Conversation, useConversationSend } from "./Conversation"
import { Header } from "./Header"
import { Home } from "./Home"
import { AgentReference } from "./Markdown"
import { easeOut, Motion, Reveal } from "./motion"
import { NewConversation } from "./NewConversation"
import { Sidebar } from "./Sidebar"
import { SpecialistDialog } from "./SpecialistDialog"
import { get, post, save, saved, type Draft, type Session, type Specialist, type Thread, type Workspace } from "./workspace"

export function Live() {
  const [workspace, setWorkspace] = useState<Workspace>()
  const [error, setError] = useState("")
  const [showSkeleton, setShowSkeleton] = useState(false)
  useEffect(() => {
    document.title = "Atelier · Delta"
    const controller = new AbortController()
    const timer = window.setTimeout(() => setShowSkeleton(true), 150)
    get<Workspace>("threads", controller.signal).then(setWorkspace)
      .catch(err => { if (!controller.signal.aborted) setError(err.message || "Could not load the workspace.") })
      .finally(() => window.clearTimeout(timer))
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [])

  return <Motion>
    {workspace ? <Desk {...workspace} /> : error ? <main className="live-error">
      <section className="live-start" role="alert">
        <h2>Delta unavailable</h2>
        <p>{error}</p>
        <button type="button" className="btn" onClick={() => location.reload()}>Reload</button>
      </section>
    </main> : <span role="status" className="sr">Finding conversations…</span>}
    <AnimatePresence>{!workspace && !error && showSkeleton && <WorkspaceSkeleton />}</AnimatePresence>
  </Motion>
}

function WorkspaceSkeleton() {
  return <motion.div className="app live-skeleton" aria-hidden="true"
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
    transition={{ duration: .16, ease: easeOut }}>
    <div className="side">
      <div className="skeleton-brand"><i /><i /></div>
      <i className="skeleton-control" /><i className="skeleton-control" />
      <div className="skeleton-rows">
        <i /><i /><i /><i /><i /><i />
      </div>
    </div>
    <div className="head"><i className="skeleton-menu" /><div className="skeleton-title"><i /><i /></div></div>
  </motion.div>
}

const mobileQuery = "(max-width: 820px)"
function subscribeMobile(change: () => void) {
  const media = matchMedia(mobileQuery)
  media.addEventListener("change", change)
  return () => media.removeEventListener("change", change)
}

function Desk({ scope, threads: initial, models, agents: initialAgents, sessions: initialSessions, archivedSessions }: Workspace) {
  const [threads, setThreads] = useState(initial)
  const [agents, setAgents] = useState(initialAgents ?? [])
  const [sessions, setSessions] = useState(initialSessions ?? [])
  const [archived, setArchived] = useState(archivedSessions ?? [])
  const [archiveError, setArchiveError] = useState("")
  const [profile, setProfile] = useState<Specialist | "new">()
  const [draftAgent, setDraftAgent] = useState<string>()
  const pendingSession = useRef<string>(undefined)
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState(() => saved(`${scope}.thread`, ""))
  const [open, setOpen] = useState(false)
  const mobile = useSyncExternalStore(subscribeMobile, () => matchMedia(mobileQuery).matches, () => false)
  const menu = useRef<HTMLButtonElement>(null)
  const drawerWasOpen = useRef(false)
  const [creating, setCreating] = useState(false)
  const [focusThread, setFocusThread] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [storageError, setStorageError] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries([...initial.map(t => t.id), ...(archivedSessions ?? []).map(s => s.threadId)]
      .map(id => [id, saved(`${scope}.draft.${id}`, { text: "" })])))
  const sendState = useConversationSend(scope, setBusy, writeDraft)
  const templates = new Set(agents.map(a => a.template))
  const bound = new Map(sessions.map(s => [s.threadId, s]))
  const sessionFor = agents.find(a => a.id === draftAgent)
  const selectedThread = threads.find(t => t.id === selected && !templates.has(t.id))
  const current = sessionFor ? undefined : selectedThread
  const binding = current && bound.get(current.id)
  const specialist = sessionFor ?? agents.find(a => a.id === binding?.agentId)
  const ordinary = threads.filter(t => !templates.has(t.id) && !bound.has(t.id))
  const agentReference = useMemo(() => ({
    has: (id: string) => agents.some(a => a.id === id),
    open: (id: string) => { const agent = agents.find(a => a.id === id); if (agent) setProfile(agent) },
  }), [agents])
  const mentionThread = selectedThread?.id

  useLayoutEffect(() => {
    if (!mobile && open) setOpen(false)
    if (mobile && !open && drawerWasOpen.current) menu.current?.focus({ preventScroll: true })
    drawerWasOpen.current = mobile && open
  }, [mobile, open])

  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.defaultPrevented) return
      if (e.key === "Escape" && open && !document.querySelector("dialog[open]")) setOpen(false)
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n" && !busy &&
          !document.querySelector('dialog[open]:not(.new-conversation[data-state="closing"])')) {
        e.preventDefault()
        setCreating(true)
      }
    }
    window.addEventListener("keydown", shortcut)
    return () => window.removeEventListener("keydown", shortcut)
  }, [busy, open])

  function select(id: string) {
    sendState.reset()
    setFocusThread(undefined)
    setDraftAgent(undefined)
    save(`${scope}.thread`, id)
    setSelected(id)
    setOpen(false)
  }

  function writeDraft(id: string, draft: Draft, recovery?: Draft) {
    const stored = recovery ?? (draft.text || draft.handoff || draft.quote || draft.brief ? draft : null)
    setStorageError(!save(`${scope}.draft.${id}`, stored))
    setDrafts(prev => ({ ...prev, [id]: draft }))
  }

  function edit(id: string, draft: Draft) {
    writeDraft(id, draft)
    sendState.setNotice("")
  }

  function expandAgent(id: string) {
    setCollapsed(prev => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }

  function toggleAgent(id: string) {
    setCollapsed(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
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
        expandAgent(session.agentId)
        setQuery("")
        select(id)
      }
    } catch {
      setArchiveError("Lost contact. Check Delta before trying again.")
    } finally {
      setBusy(false)
    }
  }

  function start(agent: Specialist) {
    if (busy) return
    setOpen(false)
    sendState.setNotice("")
    if (profile) {
      // The new composer's autofocus must wait until the dialog releases the page.
      pendingSession.current = agent.id
      setProfile(undefined)
    } else {
      setDraftAgent(agent.id)
    }
  }

  function created(thread: Thread, prompt: string, handoff?: string, session?: Session, brief?: Specialist) {
    if (session) {
      setSessions(prev => [session, ...prev])
      expandAgent(session.agentId)
    }
    setThreads(prev => [thread, ...prev.filter(t => t.id !== thread.id)])
    setQuery("")
    setCreating(false)
    select(thread.id)
    if (session) setFocusThread(thread.id)
    if (handoff) edit(thread.id, { text: prompt, handoff })
    else if (prompt.trim()) void sendState.send(thread.id, { text: prompt, brief }, bound.has(thread.id))
  }

  return <AgentReference.Provider value={agentReference}><div className="app live">
    <AnimatePresence mode="wait" onExitComplete={() => {
      if (!pendingSession.current) return
      setDraftAgent(pendingSession.current)
      pendingSession.current = undefined
    }}>
      {profile && <SpecialistDialog key={profile === "new" ? "new" : `${profile.id}:${profile.version}`}
        scope={scope} profile={profile === "new" ? undefined : profile} threads={ordinary} models={models ?? []}
        close={() => setProfile(undefined)} start={start} saved={next => {
          setAgents(prev => [next, ...prev.filter(a => a.id !== next.id)])
          setProfile(next)
        }} />}
    </AnimatePresence>
    <AnimatePresence>
      {creating && <NewConversation scope={scope} mentionThread={mentionThread}
        catalog={models ?? []} created={created} close={() => setCreating(false)} />}
    </AnimatePresence>
    <Sidebar mobile={mobile} open={open} dismiss={() => setOpen(false)} busy={busy} newConversation={() => setCreating(true)}
      query={query} setQuery={setQuery} agents={agents} sessions={sessions} archived={archived}
      archiveError={archiveError} collapsed={collapsed} toggleAgent={toggleAgent} draftAgent={sessionFor?.id}
      threads={ordinary} current={current?.id} drafts={drafts} select={select}
      newAgent={() => setProfile("new")} showAgent={setProfile} start={start} archiveSession={archiveSession} />
    <main className="main" inert={mobile && open}>
      <Header busy={busy} menuRef={menu} sidebarOpen={open} openSidebar={() => setOpen(true)} current={current} binding={binding} specialist={specialist}
        sessionFor={sessionFor} showAgent={setProfile} />
      <Reveal show={storageError}>
        <div className="banner">Browser storage unavailable. Keep this page open to preserve your draft.</div>
      </Reveal>
      <div className="desk-view">
        {sessionFor ? <NewConversation key={sessionFor.id} scope={scope} mentionThread={mentionThread} specialist={sessionFor}
          replaced={next => setAgents(prev => prev.map(a => a.id === next.id ? next : a))}
          setBusy={setBusy} created={created} close={() => {
            setDraftAgent(undefined)
            setFocusThread(selectedThread?.id)
          }} /> :
          current ? <Conversation key={current.id} scope={scope} thread={current} specialist={specialist} showSpecialist={setProfile}
            focusOnEntry={focusThread === current.id}
            session={binding} draft={drafts[current.id] ?? { text: "" }} busy={busy} setBusy={setBusy}
            edit={draft => edit(current.id, draft)} sendState={sendState} /> :
            <Home agents={agents} busy={busy} newConversation={() => setCreating(true)} start={start} />}
      </div>
    </main>
  </div></AgentReference.Provider>
}
