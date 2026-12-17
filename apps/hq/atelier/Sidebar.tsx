import { ArchiveIcon, ChevronDownIcon, Cross2Icon, MagnifyingGlassIcon, PlusIcon } from "@radix-ui/react-icons"
import { AnimatePresence, LayoutGroup, motion, useIsPresent, useReducedMotion } from "motion/react"
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { AgentAvatar, agentColor } from "./AgentProfile"
import { IconButton } from "./IconButton"
import { Mark } from "./Mark"
import { easeOut, Reveal, snap } from "./motion"
import type { Draft, Session, Specialist, Thread } from "./workspace"

export function Sidebar({ mobile, open, dismiss, busy, newConversation, query, setQuery, agents, sessions,
  archived, archiveError, collapsed, toggleAgent, draftAgent, threads, current, drafts, select,
  newAgent, showAgent, start, archiveSession }: {
  mobile: boolean
  open: boolean
  dismiss: () => void
  busy: boolean
  newConversation: () => void
  query: string
  setQuery: (query: string) => void
  agents: Specialist[]
  sessions: Session[]
  archived: Session[]
  archiveError: string
  collapsed: ReadonlySet<string>
  toggleAgent: (id: string) => void
  draftAgent?: string
  threads: Thread[]
  current?: string
  drafts: Record<string, Draft>
  select: (id: string) => void
  newAgent: () => void
  showAgent: (agent: Specialist) => void
  start: (agent: Specialist) => void
  archiveSession: (session: Session, archive: boolean) => void
}) {
  const close = useRef<HTMLButtonElement>(null)
  const reduced = useReducedMotion()
  const drawerOpen = mobile && open
  useLayoutEffect(() => {
    if (drawerOpen) close.current?.focus({ preventScroll: true })
  }, [drawerOpen])

  const search = query.trim().toLowerCase()
  const choices = search ? threads.filter(t => t.title.toLowerCase().includes(search)) : threads
  const shortcut = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ N" : "Ctrl N"
  const activeKey = draftAgent ? `agent:${draftAgent}` : current
  const [selection, setSelection] = useState({ key: activeKey, fade: false })
  if (selection.key !== activeKey) setSelection({ key: activeKey, fade: !selection.key })

  return <>
    {mobile && <motion.button type="button" className="live-shade" tabIndex={-1} aria-hidden="true"
      disabled={!drawerOpen} initial={false} animate={{ opacity: drawerOpen ? 1 : 0 }}
      transition={{ duration: drawerOpen ? .18 : .13, ease: easeOut }} onClick={dismiss} />}
    <motion.aside className="side" id="live-sidebar" role={mobile ? "dialog" : undefined}
      aria-label={mobile ? "Conversations" : undefined} aria-modal={drawerOpen || undefined}
      inert={mobile && !drawerOpen} initial={false}
      animate={mobile && !reduced ? { x: drawerOpen ? "0%" : "-100%", opacity: 1 } :
        { x: "0%", opacity: !mobile || drawerOpen ? 1 : 0 }}
      transition={{ x: snap, opacity: { duration: .13, ease: easeOut } }}
      onKeyDown={event => {
        if (!drawerOpen || event.key !== "Tab") return
        const items = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), input, [tabindex='0']")]
          .filter(item => !item.closest("[inert]"))
        const edge = event.shiftKey ? items[0] : items.at(-1)
        if (document.activeElement === edge) {
          event.preventDefault()
          const other = event.shiftKey ? items.at(-1) : items[0]
          other?.focus()
        }
      }}>
      <div className="brand">
        <Mark className="logo" /><strong>Atelier</strong>
        {mobile && <IconButton ref={close} className="drawer-close" label="Close" onClick={dismiss}><Cross2Icon /></IconButton>}
      </div>
      <button type="button" className="btn live-new" aria-label="New conversation"
        aria-keyshortcuts="Meta+n Control+n" disabled={busy} onClick={newConversation}>
        <PlusIcon /><span>New conversation</span><kbd aria-hidden="true">{shortcut}</kbd>
      </button>
      <label className="live-search">
        <MagnifyingGlassIcon />
        <input type="search" value={query} onChange={e => setQuery(e.target.value)}
          placeholder="Search" aria-label="Search recent threads" />
      </label>
      <LayoutGroup>
        <motion.nav className="nav" aria-label="Conversations" layoutScroll>
          <div className="agent-list-head">
            <h2 className="nav-heading">Agents</h2>
            <IconButton label="New agent" tip="New agent" disabled={busy} onClick={newAgent}><PlusIcon /></IconButton>
          </div>
          {agents.map(agent => <AgentGroup key={agent.id} fadeSelection={selection.fade}
            {...{ agent, sessions, search, busy, drafts, current, select, showAgent, start, archiveSession }}
            collapsed={collapsed.has(agent.id)} selected={draftAgent === agent.id} toggle={() => toggleAgent(agent.id)} />)}
          <SessionPanel show={!!archived.length}>
            <ArchivedSessions {...{ archived, busy, archiveSession }} />
          </SessionPanel>
          <h2 className="nav-heading conversation-heading">Conversations</h2>
          {choices.map(thread => <div key={thread.id} className="live-nav-row">
            <Selection selected={current === thread.id} fade={selection.fade} />
            <button type="button" className="conv" disabled={busy} title={thread.title}
              aria-current={current === thread.id ? "page" : undefined} onClick={() => select(thread.id)}>
              <span className="conv-name">{thread.title}</span><DraftMarker draft={drafts[thread.id]} />
            </button>
          </div>)}
          {!choices.length && <p className="hint nav-empty">{search ? "No matching conversations" : "No conversations yet"}</p>}
        </motion.nav>
      </LayoutGroup>
      <Reveal show={!!archiveError}><div role="alert" className="hint side-error">{archiveError}</div></Reveal>
      <footer className="live-side-foot hint">Drafts saved only in this browser</footer>
    </motion.aside>
  </>
}

function AgentGroup({ agent, sessions, search, collapsed, selected, fadeSelection, toggle, busy, drafts, current, select,
  showAgent, start, archiveSession }: {
  agent: Specialist
  sessions: Session[]
  search: string
  collapsed: boolean
  selected: boolean
  fadeSelection: boolean
  toggle: () => void
  busy: boolean
  drafts: Record<string, Draft>
  current?: string
  select: (id: string) => void
  showAgent: (agent: Specialist) => void
  start: (agent: Specialist) => void
  archiveSession: (session: Session, archive: boolean) => void
}) {
  const id = useId()
  const all = sessions.filter(session => session.agentId === agent.id)
  const nameMatches = agent.name.toLowerCase().includes(search)
  const matches = nameMatches ? all : all.filter(session => session.title.toLowerCase().includes(search))
  if (!nameMatches && !matches.length) return null
  const expanded = !!matches.length && (!!search || !collapsed)
  const scope = agent.personal ? "Personal" : "Org"
  return <div className="agent-group">
    <div className="live-nav-row agent-line">
      <Selection selected={selected} fade={fadeSelection} />
      <AgentAvatar name={agent.name} color={agentColor(agent.id)} onClick={() => showAgent(agent)} />
      <button type="button" className="conv" disabled={busy} aria-description={agent.personal ? "Personal agent" : "Organization agent"}
        aria-current={selected ? "page" : undefined} onClick={() => all.length ? select(all[0].threadId) : start(agent)}>
        <strong className="conv-name">{agent.name}</strong><span className="agent-scope row-action" aria-hidden="true">{scope}</span>
      </button>
      <div className="agent-actions row-action">
        {!!all.length && !search && <IconButton aria-expanded={expanded} aria-controls={expanded ? id : undefined}
          label={`Sessions with ${agent.name}`} onClick={toggle}><ChevronDownIcon className="session-chevron" /></IconButton>}
        <IconButton label={`New session with ${agent.name}`} tip="New session" disabled={busy} onClick={() => start(agent)}><PlusIcon /></IconButton>
      </div>
    </div>
    <SessionPanel key={search} show={expanded}>
      <div id={id}>
        <AnimatePresence initial={false}>
          {matches.map(session => <SessionRow key={session.threadId} {...{ session, busy, archiveSession }} select={select}
            selected={current === session.threadId} fadeSelection={fadeSelection} draft={drafts[session.threadId]} />)}
        </AnimatePresence>
      </div>
    </SessionPanel>
  </div>
}

function ArchivedSessions({ archived, busy, archiveSession }: {
  archived: Session[]
  busy: boolean
  archiveSession: (session: Session, archive: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return <>
    <button type="button" className="conv session-archive" aria-expanded={open}
      aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
      <ChevronDownIcon className="session-chevron" /><span>Archived sessions · {archived.length}</span>
    </button>
    <SessionPanel show={open}>
      <div id={id}>
        <AnimatePresence initial={false}>
          {archived.map(session => <SessionRow key={session.threadId} {...{ session, busy, archiveSession }} archived />)}
        </AnimatePresence>
      </div>
    </SessionPanel>
  </>
}

function SessionPanel({ show, children }: { show: boolean; children: ReactNode }) {
  return <AnimatePresence initial={false}>{show && <SessionHeight>{children}</SessionHeight>}</AnimatePresence>
}

function SessionHeight({ children }: { children: ReactNode }) {
  const present = useIsPresent()
  const reduced = useReducedMotion()
  const hidden = reduced ? { opacity: 0 } : { opacity: 0, height: 0, overflow: "clip" }
  return <motion.div inert={!present} initial={hidden}
    animate={reduced ? { opacity: 1 } : { opacity: 1, height: "auto", transitionEnd: { overflow: "visible" } }}
    exit={hidden} transition={{ duration: present ? .18 : .13, ease: easeOut }}>
    {children}
  </motion.div>
}

function SessionRow({ session, busy, archiveSession, archived, select, selected, fadeSelection, draft }: {
  session: Session
  busy: boolean
  archiveSession: (session: Session, archive: boolean) => void
  archived?: boolean
  select?: (id: string) => void
  selected?: boolean
  fadeSelection?: boolean
  draft?: Draft
}) {
  return <SessionHeight>
    <div className="live-nav-row session-line">
      {archived ? <>
        <span className="conv-name archived-title" title={session.title}>{session.title}</span>
        <button className="act restore-session" type="button" disabled={busy} aria-label={`Restore ${session.title}`}
          onClick={() => archiveSession(session, false)}>Restore</button>
      </> : <>
        <Selection selected={!!selected} fade={!!fadeSelection} />
        <button type="button" className="conv agent-session" disabled={busy} title={session.title}
          aria-current={selected ? "page" : undefined} onClick={() => select?.(session.threadId)}>
          <span className="conv-name">{session.title}</span><DraftMarker draft={draft} />
        </button>
        <IconButton className="archive-session row-action" disabled={busy}
          label={`Archive ${session.title}`} tip="Archive session in Delta" onClick={() => archiveSession(session, true)}>
          <ArchiveIcon />
        </IconButton>
      </>}
    </div>
  </SessionHeight>
}

function Selection({ selected, fade }: { selected: boolean; fade: boolean }) {
  return <AnimatePresence initial={false}>{selected && <SelectionSurface fade={fade} />}</AnimatePresence>
}

function SelectionSurface({ fade }: { fade: boolean }) {
  const reduced = useReducedMotion()
  return <motion.span aria-hidden="true" className="nav-selection" layoutId={reduced ? undefined : "sidebar-selection"}
    layoutCrossfade={false} initial={fade || reduced ? { opacity: 0 } : false} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
    transition={{ layout: { duration: .2, ease: easeOut }, opacity: { duration: .12, ease: easeOut } }} />
}

function DraftMarker({ draft }: { draft?: Draft }) {
  if (!draft?.text) return null
  return <span className={draft.uncertain ? "draft-marker warning" : "draft-marker"}>{draft.uncertain ? "Check" : "Draft"}</span>
}
