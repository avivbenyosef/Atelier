import { Button } from "@ui-sdk/react/button"
import { createContext, useContext, useEffect, useReducer, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react"
import { agentIds, humans, patterns, people, quoteText, roomId, templates, type HumanId, type Id, type Msg, type Reply, type State } from "./data"
import { Markdown, MarkdownPreview } from "./Markdown"
import { AgentAvatar, useProfiles } from "./AgentProfile"
import { TaskForm, TaskPanel, TaskWorkspace, type View } from "./TaskWorkspace"
import {
  canRead, convById, convTitle, draftOf, inboxItems, initialState, isHuman, messagesOf, nameOf, nextAction,
  privacyLabel, reduce, replyOf, replySource, squadOf, visibleConvs, type Action,
} from "./store"

type Dialog =
  | { kind: "squad" }
  | { kind: "share" }
  | { kind: "leave" }
  | { kind: "task"; quote?: Reply }
  | { kind: "pattern"; messageId: Id; suggestionId?: Id }
type Dispatch = (a: Action) => void

const clock = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
const Profiles = createContext<ReturnType<typeof useProfiles> | null>(null)

export function App({ initial }: { initial?: State }) {
  const [s, dispatch] = useReducer(reduce, initial, i => i ?? initialState())
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const profiles = useProfiles()
  const [navOpen, setNavOpen] = useState(false)
  const [view, setView] = useState<View | "Inbox">("Chat")
  const composer = useRef<HTMLTextAreaElement>(null)
  const viewer = s.viewer
  const convId = s.selected[viewer]
  const conv = convById(s, convId)!
  const squad = squadOf(s, conv)

  const room = convById(s, roomId(conv.squadId))
  const inRoom = room && canRead(room, viewer)
  const inbox = inboxItems(s)
  const unread = inbox.filter(item => item.unread).length
  const running = Object.values(s.runs).some(run => !run.finished)
  useEffect(() => {
    if (!running) return
    const tick = () => dispatch({type: "tick", now: Date.now()})
    const timer = window.setInterval(tick, 1000)
    document.addEventListener("visibilitychange", tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", tick)
    }
  }, [running])
  const candidates = humans.filter(h => !canRead(conv, h.id))
  const go = (id: Id) => { dispatch({ type: "select", convId: id }); setNavOpen(false); setView("Chat") }
  const switchTo = (viewer: Id) => { dispatch({ type: "viewAs", viewer }); setNavOpen(false); setView("Chat") }

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (dialog || profiles.active) return
      const typing = (e.target as HTMLElement).matches?.("input, textarea, select")
      if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault()
        const order = orderedConvs(s, viewer)
        const i = order.findIndex(c => c.id === convId)
        const next = order[(i + (e.key === "ArrowDown" ? 1 : order.length - 1)) % order.length]
        if (next) go(next.id)
      } else if (e.key === "/" && !typing && !dialog) {
        e.preventDefault(); composer.current?.focus()
      } else if (e.altKey && e.code === "KeyP") {
        e.preventDefault(); switchTo(humans[(humans.findIndex(h => h.id === viewer) + 1) % humans.length].id)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  const next = nextAction(s, viewer)
  const sources = conv.kind === "room" ? messagesOf(s, convId).filter(m => m.kind === "text").reverse() : []
  const source = sources.find(m => m.authorId === viewer) ?? sources[0]

  return (
    <Profiles.Provider value={profiles}>
    <div className="app" data-viewer={viewer}>
      {profiles.dialog}
      <a className="skip" href="#composer">Skip to composer</a>
      <aside className="side" data-open={navOpen} aria-label="Squads and conversations">
        <div className="brand">
          <span className="logo" aria-hidden="true">◐</span>
          <strong>Atelier</strong>
          <span className="tag">Prototype</span>
        </div>
        <Perspective viewer={viewer} onChange={switchTo} />
        <button className="btn inbox-button" aria-pressed={view === "Inbox" || conv.kind === "direct"} onClick={() => { setNavOpen(false); setView("Inbox") }}>
          Inbox <span>{unread || ""}</span>
        </button>
        <NextCard next={next} current={convId} onGo={go} />
        <Sidebar s={s} viewer={viewer} selected={convId} onGo={go} />
        <div className="side-foot">
          <Button className="btn ghost wide" onClick={() => setDialog({ kind: "squad" })}>＋ New squad</Button>
          <p className="hint"><kbd>Alt</kbd>+<kbd>↑↓</kbd> switch · <kbd>/</kbd> write · <kbd>Alt</kbd>+<kbd>P</kbd> change viewer</p>
          <p className="hint">Post in a squad room, then switch perspectives to reply in the same chat.</p>
        </div>
      </aside>
      {navOpen && <button className="scrim" aria-label="Close menu" onClick={() => setNavOpen(false)} />}

      <main className="main">
        <div className="banner" role="note">
          <b>Prototype</b> · Fictional data, in memory only. Nothing here runs an agent, calls Delta or is saved.
        </div>
        <header className="head">
          <Button className="btn ghost menu" aria-label="Open squads and conversations" onClick={() => setNavOpen(true)}>☰</Button>
          <div className="head-title">
            <h1>{view === "Inbox" ? "Inbox" : `${squad?.name ?? "Private message"} · ${view === "Chat" ? convTitle(s, conv, viewer) : view}`}</h1>
            {view !== "Inbox" && <Context s={s} conv={view === "Chat" || !room ? conv : room} viewer={viewer} />}
            {view !== "Inbox" && <button className={`btn ghost ${conv.kind === "direct" ? "" : "inbox-shortcut"}`} onClick={() => setView("Inbox")}>Inbox {unread || ""}</button>}
            {view === "Inbox" && <button className="btn ghost" onClick={() => setView("Chat")}>← Back to chat</button>}
            {inRoom && view !== "Inbox" && <div className="task-tabs">
              {(["Chat", "Board", "Queue"] as const).map(tab =>
                <button key={tab} className="btn" aria-pressed={view === tab} onClick={() => setView(tab)}>{tab}</button>)}
              <button className="btn ghost" onClick={() => setDialog({kind:"task"})}>
                + {view === "Chat" && conv.kind === "task" ? "Subtask" : "New task"}
              </button>
            </div>}
            {view === "Chat" && source && (
              <Button className="btn" onClick={() => setDialog({ kind: "pattern", messageId: source.id })}>
                Plan agent work…
              </Button>
            )}
            {view === "Chat" && (conv.kind === "room" || conv.kind === "agent-dm") && candidates.length > 0 && (
              <Button className="btn ghost" onClick={() => setDialog({ kind: "share" })}>
                {conv.kind === "room" ? "Invite teammate" : "Share chat"}…
              </Button>
            )}
            {view === "Chat" && conv.kind === "room" && conv.participants.filter(isHuman).length > 1 && (
              <Button className="btn ghost" onClick={() => setDialog({ kind: "leave" })}>Leave room…</Button>
            )}
          </div>
        </header>
        {view === "Inbox" ? <div className="thread">
          <section className="inbox">
            <div className="task-line"><span className="muted">Private message</span>
              {humans.filter(h => h.id !== viewer).map(h =>
                <button key={h.id} className="btn" onClick={() => { dispatch({type:"direct", to:h.id}); setView("Chat") }}>{h.name}</button>)}
            </div>
            <p className="muted">Task questions open in the shared task chat. Private messages stay between participants.</p>
            {!inbox.length && <p>No messages yet.</p>}
            {inbox.map(({conv: chat, msg, question, unread}) =>
              <button key={chat.id} className="inbox-item" onClick={() => go(chat.id)}>
                <span className="eyebrow">{unread && "● "}{question ? "Needs input · shared task" : chat.sharedBy ? "Shared chat" : "Private"}
                  {chat.squadId && ` · ${squadOf(s, chat)?.name}`}</span>
                <strong>{convTitle(s, chat, viewer)}</strong>
                <span>{nameOf(msg.authorId)}: <MarkdownPreview text={msg.text.slice(0, 160)} /></span>
              </button>)}
          </section>
        </div> : view === "Chat" ? <>
          {conv.kind === "task" && <TaskPanel s={s} task={conv} dispatch={dispatch} go={go} />}
          <Thread s={s} convId={convId} viewer={viewer} dispatch={dispatch} setDialog={setDialog} />
          <Composer s={s} convId={convId} viewer={viewer} dispatch={dispatch} refEl={composer} />
        </> : <TaskWorkspace s={s} squadId={conv.squadId} view={view} dispatch={dispatch} go={go} />}
      </main>

      {dialog?.kind === "squad" && <SquadDialog onClose={() => setDialog(null)}
        onCreate={a => { dispatch({ type: "createSquad", ...a, at: clock() }); setDialog(null); setView("Chat"); setNavOpen(false) }} />}
      {dialog?.kind === "task" && room && <Modal title={view === "Chat" && conv.kind === "task" ? "New subtask" : "New task"} onClose={() => setDialog(null)}>
        <TaskForm s={s} conv={view === "Chat" ? conv : room} room={room} quote={dialog.quote} cancel={() => setDialog(null)}
          create={a => { dispatch(a); setDialog(null); setView("Chat") }} />
      </Modal>}
      {dialog?.kind === "share" && (
        <Modal title={conv.kind === "room" ? `Invite to ${squad?.name}` : "Share this chat"} onClose={() => setDialog(null)}>
          <p>{conv.kind === "room"
            ? "Teammates immediately see the room and its tasks, including past messages. They can participate and authorize a simulation."
            : `They’ll see the entire conversation with ${convTitle(s, conv, viewer)}, including past messages and future replies.`}
            {" "}Other chats and unsent drafts stay private.</p>
          <div className="modal-foot">
            <Button className="btn ghost" onClick={() => setDialog(null)}>Cancel</Button>
            {candidates.map(h => <Button key={h.id} className="btn primary" onClick={() => {
              dispatch({ type: "shareChat", convId, to: h.id, at: clock() })
              setDialog(null)
            }}>{conv.kind === "room" ? "Invite" : "Share with"} {h.name}</Button>)}
          </div>
        </Modal>
      )}
      {dialog?.kind === "leave" && (
        <Modal title={`Leave ${squad?.name}?`} onClose={() => setDialog(null)}>
          <p>Remaining members keep the tasks, agents and room history. You’ll need an invitation to return. Your separate chats stay available.</p>
          <div className="modal-foot">
            <Button className="btn ghost" onClick={() => setDialog(null)}>Stay</Button>
            <Button className="btn primary" onClick={() => {
              dispatch({ type: "leaveRoom", convId, at: clock() })
              setDialog(null)
            }}>Leave room</Button>
          </div>
        </Modal>
      )}
      {dialog?.kind === "pattern" && <PatternDialog s={s} sources={sources} messageId={dialog.messageId} suggestionId={dialog.suggestionId} onClose={() => setDialog(null)}
        onStart={p => {
          dispatch({ type: "startPattern", ...p, convId, suggestionId: dialog.suggestionId, customized: !!dialog.suggestionId, at: clock() })
          setDialog(null)
        }} />}
    </div>
    </Profiles.Provider>
  )
}

const rank = (c: { kind: string }) => (c.kind === "room" ? 0 : c.kind === "task" ? 1 : 2)

/** Same order the sidebar shows: room first, then specialists within each squad. */
function orderedConvs(s: State, viewer: HumanId) {
  const vis = visibleConvs(s, viewer)
  return s.squads.flatMap(q => vis.filter(c => c.squadId === q.id).sort((a, b) => rank(a) - rank(b)))
}

// ---------- sidebar ----------

function Perspective({ viewer, onChange }: { viewer: HumanId; onChange: (v: HumanId) => void }) {
  return (
    <div className="persp" role="group" aria-label="Prototype perspective">
      <span className="eyebrow">Viewing as</span>
      <div className="seg">
        {humans.map(({id:h}) => (
          <Button key={h} className="seg-btn" aria-pressed={viewer === h} onClick={() => onChange(h)}>{people[h].name}</Button>
        ))}
      </div>
    </div>
  )
}

function NextCard({ next, current, onGo }: { next: ReturnType<typeof nextAction>; current: Id; onGo: (id: Id) => void }) {
  const here = next.convId === current
  return (
    <section className="next" data-kind={next.kind} aria-label="Next action">
      <span className="eyebrow">Next</span>
      <strong>{next.title}</strong>
      <p>{next.detail}</p>
      {next.kind !== "none" && <Button className="btn primary" onClick={() => onGo(next.convId)}>{here ? "It's right here ↓" : "Take me there"}</Button>}
    </section>
  )
}

function Sidebar({ s, viewer, selected, onGo }: { s: State; viewer: HumanId; selected: Id; onGo: (id: Id) => void }) {
  const [closed, setClosed] = useState<Record<Id, boolean>>({})
  const vis = visibleConvs(s, viewer)
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-nav]")]
    const i = items.indexOf(document.activeElement as HTMLElement)
    const n = items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]
    if (n) { e.preventDefault(); n.focus() }
  }
  const item = (c: (typeof vis)[number]) => {
    const p = privacyLabel(c, viewer)
    const pending = s.suggestions.some(g => g.convId === c.id && g.status === "pending")
      || s.invites.some(i => i.convId === c.id && i.to === viewer && !i.seen)
    const agent = c.participants.find(x => !people[x].human)
    return (
      <li key={c.id}>
        <button data-nav className="conv" aria-current={c.id === selected ? "page" : undefined} onClick={() => onGo(c.id)}>
          {c.kind === "agent-dm" ? <Avatar id={agent!} size={22} /> : <span className="room-glyph" aria-hidden="true">{c.kind === "room" ? "#" : "↳"}</span>}
          <span className="conv-name">{convTitle(s, c, viewer)}</span>
          {c.kind === "task" && <span className="mini">{c.task.status}</span>}
          {c.sharedBy && c.sharedBy !== viewer && <span className="mini">shared</span>}
          {pending && <span className="dot" role="img" aria-label="needs you" />}
          <span className={`lock ${p.shared ? "open" : ""}`} title={p.long}>{p.shared ? "👥" : "🔒"}<span className="sr">{p.long}</span></span>
        </button>
      </li>
    )
  }
  return (
    <nav className="nav" onKeyDown={onKey} aria-label="Conversations">
      {s.squads.map(q => {
        const list = vis.filter(c => c.squadId === q.id).sort((a, b) => rank(a) - rank(b))
        if (!list.length) return null
        const open = !closed[q.id]
        return (
          <section key={q.id} className="squad-group">
            <button data-nav className="squad-head" aria-expanded={open} onClick={() => setClosed({ ...closed, [q.id]: open })}>
              <span aria-hidden="true">{open ? "▾" : "▸"}</span> {q.name}
            </button>
            {open && <ul>{list.map(item)}</ul>}
          </section>
        )
      })}
      <p className="hint priv">Other members’ private conversations with specialists are not listed unless shared.</p>
    </nav>
  )
}

// ---------- conversation ----------

function Avatar({ id, size = 28 }: { id: Id; size?: number }) {
  const p = people[id]
  return (
    <span className={`avatar ${p.human ? "human" : "agent"}`} style={{ width: size, height: size, fontSize: size * 0.45, ["--h" as string]: p.hue }} aria-hidden="true">
      {p.name[0]}
    </span>
  )
}

function Context({ s, conv, viewer }: { s: State; conv: NonNullable<ReturnType<typeof convById>>; viewer: HumanId }) {
  const profiles = useContext(Profiles)!
  const squad = squadOf(s, conv)
  const p = privacyLabel(conv, viewer)
  const agent = conv.participants.find(x => !people[x].human)
  return (
    <div className="ctx">
      <span className={`chip ${p.shared ? "" : "private"}`}>{p.shared ? "👥" : "🔒"} {p.long}</span>
      {squad && <span className="chip quiet">{s.runs[conv.squadId] && !s.runs[conv.squadId].finished ? "Simulated run · open Queue" : "Nothing running"}</span>}
      <span className="ctx-who" aria-label="Participants">
        {conv.participants.map(x => isHuman(x)
          ? <span key={x} className="who" title={nameOf(x)}><Avatar id={x} size={18} /><span className="sr">{nameOf(x)}</span></span>
          : <AgentAvatar key={x} name={profiles.appearance(x).nickname || nameOf(x)} color={profiles.appearance(x).color}
              onClick={() => profiles.open(people[x])} />)}
      </span>
      {squad && <span className="ctx-obj">Objective: {squad.objective}</span>}
      {conv.kind === "agent-dm" && agent && <span className="ctx-note">{nameOf(agent)}'s context here is this squad only. Nothing carries over from other squads.</span>}
    </div>
  )
}

interface Passage {
  reply: Reply
  x: number
  y: number
}

function selectedPassage(): Passage | undefined {
  const selection = window.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed) return
  const range = selection.getRangeAt(0)
  const node = range.commonAncestorContainer
  const body = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>("[data-message]")
  const messageId = body?.dataset.message
  const text = selection.toString()
  if (!messageId || !text.trim()) return
  const viewport = body?.closest(".thread")?.getBoundingClientRect()
  if (!viewport) return
  // Use the first visible line, not the bounding box of a wrapped selection.
  const line = Array.from(range.getClientRects()).find(rect =>
    rect.width > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom)
  if (!line) return
  return {
    reply: { messageId, selection: text },
    x: line.left + line.width / 2,
    y: line.top - 8,
  }
}

function Quote({ s, convId, reply }: { s: State; convId: Id; reply: Reply }) {
  const source = replySource(s, convId, reply)
  if (!source) return null
  const jump = () => {
    const original = document.getElementById(`message-${source.id}`)
    original?.scrollIntoView({ block: "center" })
    original?.focus({ preventScroll: true })
  }
  return (
    <button type="button" className="quote" onClick={jump} title="Jump to original message">
      <b>↩ {nameOf(source.authorId)}</b>
      <span>{"selection" in reply ? reply.selection : <MarkdownPreview text={quoteText(source.text, reply)} />}</span>
    </button>
  )
}

function useSettledPassage() {
  const [passage, setPassage] = useState<Passage>()
  useEffect(() => {
    let dragging = false
    let timer: number | undefined
    const reposition = () => {
      if (!dragging && timer === undefined) setPassage(selectedPassage())
    }
    // Mouse drags can pause mid-word. Keyboard and touch selections may
    // change without a pointer event, so also wait for a short quiet period.
    const onSelectionChange = () => {
      window.clearTimeout(timer)
      timer = undefined
      setPassage(undefined)
      if (dragging || window.getSelection()?.isCollapsed) return
      timer = window.setTimeout(() => {
        timer = undefined
        reposition()
      }, 180)
    }
    const begin = (e: PointerEvent) => {
      if (e.button !== 0 || !(e.target instanceof Element) || !e.target.closest("[data-message]")) return
      dragging = true
      onSelectionChange()
    }
    const finish = () => {
      if (!dragging) return
      dragging = false
      onSelectionChange()
    }
    const dismiss = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && selectedPassage()) window.getSelection()?.removeAllRanges()
    }
    document.addEventListener("pointerdown", begin)
    window.addEventListener("pointerup", finish)
    window.addEventListener("pointercancel", finish)
    window.addEventListener("blur", finish)
    document.addEventListener("selectionchange", onSelectionChange)
    document.addEventListener("scroll", reposition, true)
    window.addEventListener("resize", reposition)
    window.addEventListener("keydown", dismiss)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener("pointerdown", begin)
      window.removeEventListener("pointerup", finish)
      window.removeEventListener("pointercancel", finish)
      window.removeEventListener("blur", finish)
      document.removeEventListener("selectionchange", onSelectionChange)
      document.removeEventListener("scroll", reposition, true)
      window.removeEventListener("resize", reposition)
      window.removeEventListener("keydown", dismiss)
    }
  }, [])
  return passage
}

function Thread({ s, convId, viewer, dispatch, setDialog }: { s: State; convId: Id; viewer: HumanId; dispatch: Dispatch; setDialog: (d: Dialog) => void }) {
  const list = messagesOf(s, convId)
  const passage = useSettledPassage()
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView?.({ block: "end" }) }, [convId, list.length])
  const conv = convById(s, convId)!
  const agent = conv.participants.find(x => !people[x].human)
  return (
    <div className="thread" role="log" aria-label="Conversation" tabIndex={0}>
      {list.length === 0 && (
        <div className="empty">
          <p><b>No messages yet.</b></p>
          <p>{conv.kind === "agent-dm" && agent ? `A private line to ${nameOf(agent)}. Ask the first question.` : "Say what you want to work on."}</p>
        </div>
      )}
      {list.map(m => <MessageRow key={m.id} s={s} m={m} viewer={viewer} dispatch={dispatch} setDialog={setDialog}
        passage={passage?.reply.messageId === m.id ? passage : undefined} />)}
      <div ref={end} />
    </div>
  )
}

function MessageRow({ s, m, viewer, dispatch, setDialog, passage }: { s: State; m: Msg; viewer: HumanId; dispatch: Dispatch; setDialog: (d: Dialog) => void; passage?: Passage }) {
  const profiles = useContext(Profiles)!
  if (m.kind === "system") return <p className="sys">{m.text}</p>
  const author = people[m.authorId]
  const appearance = profiles.appearance(author.id)
  const source = convById(s, m.convId)!
  const room = convById(s, roomId(source.squadId))
  const reply = () => {
    dispatch({ type: "reply", convId: m.convId, reply: passage?.reply ?? { messageId: m.id, start: 0, end: m.text.length } })
    window.getSelection()?.removeAllRanges()
    document.querySelector<HTMLTextAreaElement>("#composer textarea")?.focus()
  }
  return (
    <article id={`message-${m.id}`} tabIndex={-1} className="msg" data-agent={!author.human}>
      {author.human ? <Avatar id={author.id} /> :
        <AgentAvatar name={appearance.nickname || author.name} color={appearance.color} onClick={() => profiles.open(author)} />}
      <div className="msg-body">
        <div className="msg-meta">
          <b>{appearance.nickname || author.name}</b>
          {!author.human && <span className="badge">Agent · {author.role}</span>}
          {m.scripted && <span className="badge sim" title="Written by the prototype. No model or agent ran.">scripted</span>}
          <time>{m.at}</time>
        </div>
        {m.reply && <Quote s={s} convId={m.convId} reply={m.reply} />}
        {m.kind === "text" && <div className="msg-text" data-message={m.id}><Markdown text={m.text} /></div>}
        {m.kind === "suggestion" && <SuggestionCard s={s} id={m.ref!} viewer={viewer} dispatch={dispatch} setDialog={setDialog} />}
        {m.kind === "pattern" && <PatternCard s={s} id={m.ref!} />}
      </div>
      {m.kind === "text" && (
        <div className="actions" data-selected={!!passage} role="group" aria-label="Message actions"
          style={passage ? { left: `clamp(126px, ${passage.x}px, 100vw - 126px)`, top: passage.y } : undefined}>
          <button className="act reply" onMouseDown={e => e.preventDefault()} onClick={reply}
            title="Select text to reply to just that passage">{passage ? "Reply to selection" : "Reply"}</button>
          {room && canRead(room, viewer) &&
            <button className="act" onMouseDown={e => e.preventDefault()} onClick={() => {
              setDialog({kind:"task", quote: passage?.reply ?? { messageId: m.id, start: 0, end: m.text.length }})
              window.getSelection()?.removeAllRanges()
            }}>Create task</button>}
        </div>
      )}
    </article>
  )
}

function Card({ tone, title, children, foot }: { tone?: string; title: ReactNode; children: ReactNode; foot?: ReactNode }) {
  return <div className="card" data-tone={tone}><div className="card-title">{title}</div>{children}{foot && <div className="card-foot">{foot}</div>}</div>
}

function SuggestionCard({ s, id, viewer, dispatch, setDialog }: { s: State; id: Id; viewer: HumanId; dispatch: Dispatch; setDialog: (d: Dialog) => void }) {
  const g = s.suggestions.find(x => x.id === id)!
  const pat = patterns.find(p => p.id === g.patternId)!
  const src = s.messages.find(m => m.id === g.sourceMessageId)!
  const pending = g.status === "pending"
  return (
    <Card tone={g.status} title={<>Suggestion · {pat.name}</>}
      foot={pending ? (<>
        <Button className="btn primary" onClick={() => dispatch({ type: "startPattern", convId: g.convId, sourceMessageId: g.sourceMessageId, patternId: g.patternId, agentIds: g.agentIds, guidance: "", suggestionId: g.id, at: clock() })}>Accept</Button>
        <Button className="btn" onClick={() => setDialog({ kind: "pattern", messageId: g.sourceMessageId, suggestionId: g.id })}>Customize…</Button>
        <Button className="btn ghost" onClick={() => dispatch({ type: "decideSuggestion", suggestionId: g.id, dismiss: true })}>Dismiss</Button>
        <span className="muted small">You can also keep chatting without choosing.</span>
      </>) : <span className="muted">
        {g.status === "dismissed" ? `Dismissed by ${nameOf(g.decidedBy!)}. Nothing started.` : `${g.status === "customized" ? "Customized and set up" : "Accepted"} by ${nameOf(g.decidedBy!)}. Prototype: nothing is running.`}
      </span>}>
      <p>{g.reason}</p>
      <dl>
        <dt>Scope</dt><dd>{g.scope}</dd>
        <dt>Would involve</dt><dd>{g.agentIds.map(nameOf).join(", ")}</dd>
        <dt>From</dt><dd>“{src.text}” · {nameOf(src.authorId)}</dd>
      </dl>
      {pending && <p className="muted small">A suggestion never starts work, and it never blocks the conversation.</p>}
    </Card>
  )
}

function PatternCard({ s, id }: { s: State; id: Id }) {
  const r = s.patternRuns.find(x => x.id === id)!
  const pat = patterns.find(p => p.id === r.patternId)!
  return (
    <Card tone="planned" title={<>{pat.name} · planned</>} foot={<span className="muted">Prototype only. No agent was started and nothing is running.</span>}>
      <p className="muted small">Verbatim from {nameOf(r.quoteBy)}</p>
      <blockquote>“{r.quote}”</blockquote>
      {r.guidance && <><p className="muted small">Additional guidance from {nameOf(r.by)}, kept separate</p><p>{r.guidance}</p></>}
      <dl><dt>Specialists</dt><dd>{r.agentIds.map(nameOf).join(", ")}</dd><dt>Started by</dt><dd>{nameOf(r.by)}</dd></dl>
    </Card>
  )
}

function Composer({ s, convId, viewer, dispatch, refEl }: { s: State; convId: Id; viewer: HumanId; dispatch: Dispatch; refEl: RefObject<HTMLTextAreaElement | null> }) {
  const conv = convById(s, convId)!
  const draft = draftOf(s, convId)
  const reply = replyOf(s, convId)
  const cancelReply = () => {
    dispatch({ type: "reply", convId })
    refEl.current?.focus()
  }
  const send = () => dispatch({ type: "send", convId, at: clock() })
  const agent = conv.participants.find(x => !people[x].human)
  const answering = conv.kind === "task" && conv.task.status === "Needs input" && (!reply || reply.messageId === conv.task.questionId)
  const target = conv.kind === "direct" ? convTitle(s,conv,viewer) : conv.kind === "agent-dm" && agent ? nameOf(agent) : conv.kind === "task" ? "the task team" : "the squad"
  const hint = conv.kind === "direct" ? "Private message · Markdown supported." : conv.kind !== "agent-dm" ? "Markdown supported. Hover or select text → Create task."
    : `Only ${conv.participants.filter(p => people[p].human).map(nameOf).join(" and ")} can read this. Replies are scripted.`
  return (
    <form className="composer" id="composer" onSubmit={e => { e.preventDefault(); send() }}>
      {answering && <div className="answer-hint">Reply to {agent && nameOf(agent)}: {conv.task.question} Your answer is shared with the task team and requeues the task.</div>}
      {draft.trim() && <details className="preview"><summary>Preview Markdown</summary><Markdown text={draft} /></details>}
      {reply && <div className="reply-preview" role="group" aria-label="Replying to">
        <Quote s={s} convId={convId} reply={reply} />
        <button type="button" className="act" onClick={cancelReply} aria-label="Cancel reply">×</button>
      </div>}
      <textarea ref={refEl} rows={2} value={draft} placeholder={answering ? "Reply to the question…" : `Message ${target} as ${nameOf(viewer)}…`} aria-label={`Message ${target}`}
        onChange={e => dispatch({ type: "draft", convId, text: e.target.value })}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === "Escape" && reply) cancelReply()
          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send() }
        }} />
      <div className="composer-row">
        <span className="hint">{hint} Drafts are kept per person and conversation.</span>
        <Button type="submit" className="btn primary" disabled={!draft.trim()}>Send</Button>
      </div>
    </form>
  )
}

// ---------- dialogs ----------

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal?.() }, [])
  return (
    <dialog ref={ref} className="modal" aria-labelledby="modal-title" onClose={onClose} onClick={e => { if (e.target === ref.current) onClose() }}>
      <div className="modal-in">
        <h2 id="modal-title">{title}</h2>
        {children}
      </div>
    </dialog>
  )
}

function PatternDialog({ s, sources, messageId, suggestionId, onClose, onStart }: {
  s: State; sources: Msg[]; messageId: Id; suggestionId?: Id; onClose: () => void
  onStart: (p: { sourceMessageId: Id; patternId: Id; agentIds: Id[]; guidance: string }) => void
}) {
  const [sourceMessageId, setSource] = useState(messageId)
  const m = s.messages.find(x => x.id === sourceMessageId)!
  const conv = convById(s, m.convId)!
  const sg = s.suggestions.find(x => x.id === suggestionId)
  const squadAgents = conv.participants.filter(x => !people[x].human)
  const [patternId, setPattern] = useState(sg?.patternId ?? "builder-verifier")
  const [picked, setPicked] = useState<Id[]>(sg?.agentIds ?? squadAgents.slice(0, 2))
  const [guidance, setGuidance] = useState("")
  const toggle = (a: Id) => setPicked(p => (p.includes(a) ? p.filter(x => x !== a) : [...p, a]))
  return (
    <Modal title={sg ? "Customize suggestion" : "Plan agent work"} onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); onStart({ sourceMessageId, patternId, agentIds: picked, guidance }) }}>
        {!sg && <label>Which message should the squad work from?
          <select value={sourceMessageId} onChange={e => setSource(e.target.value)}>
            {sources.map(msg =>
              <option key={msg.id} value={msg.id}>{nameOf(msg.authorId)} · {msg.text.slice(0, 80)}</option>
            )}
          </select>
        </label>}
        <p className="muted small">Verbatim from {nameOf(m.authorId)}. The original words are passed along unchanged.</p>
        <blockquote>“{m.text}”</blockquote>
        <fieldset><legend>How should the agents work?</legend>
          {patterns.map(p => (
            <label key={p.id} className="opt"><input type="radio" name="pattern" checked={patternId === p.id} onChange={() => setPattern(p.id)} />
              <span><b>{p.name}</b><br /><span className="muted small">{p.blurb}</span></span></label>
          ))}
        </fieldset>
        <fieldset><legend>Specialists</legend>
          {squadAgents.map(a => <label key={a} className="opt inline"><input type="checkbox" checked={picked.includes(a)} onChange={() => toggle(a)} /> {nameOf(a)} <span className="muted small">{people[a].role}</span></label>)}
        </fieldset>
        <label>Additional guidance <span className="muted small">(labelled separately from the original words)</span>
          <input value={guidance} onChange={e => setGuidance(e.target.value)} placeholder="Optional" /></label>
        <p className="muted small">Prototype: this records the plan in the conversation. No agent starts.</p>
        <div className="modal-foot"><Button className="btn ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" className="btn primary" disabled={!picked.length}>{sg ? "Save changes" : "Share plan"}</Button></div>
      </form>
    </Modal>
  )
}

function SquadDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (a: { objective: string; templateId?: Id; agentIds?: Id[] }) => void }) {
  const [objective, setObjective] = useState("")
  const [mode, setMode] = useState<"template" | "pick">("template")
  const [tpl, setTpl] = useState(templates[0].id)
  const [picked, setPicked] = useState<Id[]>(["echo"])
  const toggle = (a: Id) => setPicked(p => (p.includes(a) ? p.filter(x => x !== a) : [...p, a]))
  const ok = !!objective.trim() && (mode === "template" || picked.length > 0)
  return (
    <Modal title="New squad" onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); if (ok) onCreate(mode === "template" ? { objective, templateId: tpl } : { objective, agentIds: picked }) }}>
        <label>What is this squad for? <input autoFocus value={objective} onChange={e => setObjective(e.target.value)} placeholder="e.g. Cut signup time in half" /></label>
        <div className="seg" role="group" aria-label="How to choose teammates">
          <Button className="seg-btn" type="button" aria-pressed={mode === "template"} onClick={() => setMode("template")}>From a template</Button>
          <Button className="seg-btn" type="button" aria-pressed={mode === "pick"} onClick={() => setMode("pick")}>Choose specialists</Button>
        </div>
        {mode === "template" ? (
          <fieldset><legend>Template</legend>
            {templates.map(t => (
              <label key={t.id} className="opt"><input type="radio" name="tpl" checked={tpl === t.id} onChange={() => setTpl(t.id)} />
                <span><b>{t.name}</b> <span className="muted small">{t.agents.map(nameOf).join(", ")}</span><br /><span className="muted small">{t.blurb}</span></span></label>
            ))}
          </fieldset>
        ) : (
          <fieldset><legend>Specialists</legend>
            {agentIds.map(a => <label key={a} className="opt inline"><input type="checkbox" checked={picked.includes(a)} onChange={() => toggle(a)} /> {nameOf(a)} <span className="muted small">{people[a].role}</span></label>)}
          </fieldset>
        )}
        <p className="muted small">Start with your agents. You can invite a teammate from the squad room at any time.</p>
        <div className="modal-foot"><Button className="btn ghost" onClick={onClose}>Cancel</Button><Button type="submit" className="btn primary" disabled={!ok}>Create squad</Button></div>
      </form>
    </Modal>
  )
}
