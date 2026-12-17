import { ChevronRightIcon, ExternalLinkIcon } from "@radix-ui/react-icons"
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react"
import { memo, useEffect, useId, useState, type RefObject } from "react"
import { AgentAvatar, agentColor, type Agent } from "./AgentProfile"
import { Mark } from "./Mark"
import { MessageMarkdown } from "./MessageMarkdown"
import { AtelierMemoryReply, type MemoryReply } from "./MemoryChat"
import { easeOut, Reveal } from "./motion"
import { OutgoingMessage } from "./OutgoingMessage"
import { TranscriptViewport } from "./TranscriptViewport"
import { sessionMessage, type Message, type Outgoing, type Snapshot, type Specialist } from "./workspace"

const labels = { user_message: "Person", agent_message: "Agent", cross_agent_message: "Forwarded by agent" }

type SendView = { previous?: Outgoing["previous"]; serial: number; echoes: ReadonlyMap<string, string> }
type VisibleKind = keyof typeof labels
type Row = { key: string; steps: Message[] } | { key: string; message: Message; kind: VisibleKind; continued: boolean }

function groupMessages(messages: Message[], priorTools = new Map<string, string>()) {
  const rows: Row[] = []
  const toolKeys = new Map<string, string>()
  const groupKeys = new Set<string>()
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i]
    const prior = messages[i - 1]
    if (message.kind !== "tool_call") {
      const continued = message.kind === "agent_message" && prior?.kind === "agent_message" && prior.author === message.author
      rows.push({ key: message.id, message, kind: message.kind, continued })
      continue
    }
    const start = i
    while (messages[i + 1]?.kind === "tool_call") i++
    const steps = messages.slice(start, i + 1)
    // The watch can trim steps off the front of its bounded history.
    const key = steps.map(step => priorTools.get(step.id)).find(key => key && !groupKeys.has(key)) ?? `tools:${message.id}`
    groupKeys.add(key)
    for (const step of steps) toolKeys.set(step.id, key)
    rows.push({ key, steps })
  }
  return { messages, rows, toolKeys }
}

export function Transcript({ snapshot, connection, outgoing, echoed, sentIDs, memoryReply, specialist,
  sessionVersion, thread, waiting, pinned, sendOrigin, activity, appearance, showProfile, showSpecialist }: {
  snapshot: Snapshot
  connection: string
  outgoing?: Outgoing
  echoed?: string
  sentIDs: string[]
  memoryReply?: { request: string; result: MemoryReply }
  specialist?: Specialist
  sessionVersion?: number
  thread: string
  waiting: boolean
  pinned: RefObject<boolean>
  sendOrigin: RefObject<number | undefined>
  activity: string
  appearance: (id: string) => { nickname: string; color: string }
  showProfile: (agent: Agent) => void
  showSpecialist: (agent: Specialist) => void
}) {
  const connected = connection === "Connected"
  const running = connected && snapshot.running === true
  const { messages } = snapshot
  const last = messages.at(-1)
  const [groups, setGroups] = useState(() => groupMessages(messages))
  if (groups.messages !== messages) setGroups(groupMessages(messages, groups.toolKeys))
  const [sendView, setSendView] = useState<SendView>(() => ({ serial: 0, echoes: new Map() }))
  const [landed, setLanded] = useState("")
  const newSend = outgoing && outgoing.previous !== sendView.previous
  const sendKey = `send:${sendView.serial + (newSend ? 1 : 0)}`
  // The optimistic row adopts the relay ID without changing its React key.
  if (newSend || (echoed && !sendView.echoes.has(echoed))) {
    const echoes = echoed ? new Map(sendView.echoes).set(echoed, sendKey) : sendView.echoes
    setSendView({ previous: outgoing?.previous, serial: sendView.serial + (newSend ? 1 : 0), echoes })
  }
  const hasEcho = [...sendView.echoes.values()].includes(sendKey)
  const flying = landed !== sendKey && (!!outgoing || hasEcho)

  const [reply, setReply] = useState<{ turn?: string; id: string }>()
  const hasReply = last?.kind === "agent_message" && !!last.text.trim() &&
    (last.open || (reply?.id === last.id && reply.turn === snapshot.turnId))
  if (running && hasReply && last.open && (reply?.id !== last.id || reply.turn !== snapshot.turnId)) {
    setReply({ turn: snapshot.turnId, id: last.id })
  } else if (!running && reply) {
    setReply(undefined)
  }
  useEffect(() => {
    if (!running || !hasReply || last?.open || !reply) return
    const timer = window.setTimeout(() => setReply(undefined), 400)
    return () => window.clearTimeout(timer)
  }, [running, hasReply, last?.open, reply])

  const inactive = !connected || snapshot.running === false
  const rows = groups.rows.map((row, i) => {
    if ("steps" in row) return <ToolSteps key={row.key} steps={row.steps}
      active={running && i === groups.rows.length - 1} />
    const { message, continued } = row
    const mine = message.kind === "cross_agent_message" && message.author === "Atelier" &&
      (message.id === echoed || sentIDs.includes(message.id))
    const text = sessionVersion && message.kind === "cross_agent_message"
      ? sessionMessage(message.text, sessionVersion) : message.text
    if (mine) {
      const key = sendView.echoes.get(message.id) ?? message.id
      return <OutgoingMessage key={key} id={message.id} text={text}
        accepted={key === sendKey} flight={key === sendKey ? key : undefined} origin={sendOrigin} land={setLanded} />
    }
    return <MessageRow key={row.key} id={message.id} kind={row.kind} author={message.author} open={message.open}
      text={text} {...appearance(message.author)}
      continued={continued} specialist={specialist} showSpecialist={showSpecialist}
      showProfile={showProfile} inactive={message.open && inactive} />
  })
  if (outgoing && !echoed) rows.push(<OutgoingMessage key={sendKey} text={outgoing.request ?? outgoing.text}
    accepted={outgoing.accepted} flight={sendKey} origin={sendOrigin} land={setLanded} />)

  const working = running && !hasReply && !flying
  const writing = last?.kind === "agent_message" && last.open
  return <TranscriptViewport connected={connected} alreadyVisible={!!outgoing} latest={last} pinned={pinned}>
    {!messages.length && !outgoing && !running && !memoryReply && <TranscriptEmpty connection={connection} />}
    <AnimatePresence initial={false} presenceAffectsLayout={false}>{rows}</AnimatePresence>
    {!hasReply && <Reveal show={working}>
      <WorkingRow writing={writing} activity={writing ? "Writing…" : last?.kind === "tool_call" ? "Running tools…" : activity || "Thinking…"}
        continued={last?.kind === "agent_message" && !last.open} />
    </Reveal>}
    {waiting && last && <WaitingForTurn key={last.id} agent={specialist?.name ?? "the agent"} thread={thread} />}
    {memoryReply && <div className="transcript-memory"><AtelierMemoryReply {...memoryReply} /></div>}
  </TranscriptViewport>
}

function WorkingRow({ writing, activity, continued }: { writing: boolean; activity: string; continued: boolean }) {
  const present = useIsPresent()
  return <div className="transcript-working" data-continued={continued} aria-hidden="true">
    <Mark state={present ? writing ? "writing" : "thinking" : "rest"} />
    <span>{activity}</span>
  </div>
}

function TranscriptEmpty({ connection }: { connection: string }) {
  const [delayed, setDelayed] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setDelayed(true), 150)
    return () => window.clearTimeout(timer)
  }, [])
  if (connection === "Connected") return <p className="empty">No messages yet.</p>
  if (connection === "Unavailable") return <p className="empty">Messages unavailable.</p>
  return delayed ? <div className="transcript-skeleton" aria-hidden="true"><i /><i /><i /></div> : null
}

function WaitingForTurn({ agent, thread }: { agent: string; thread: string }) {
  const [delayed, setDelayed] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setDelayed(true), 10000)
    return () => window.clearTimeout(timer)
  }, [])
  // Keep the old link text searchable while the icon supplies the visual affordance.
  return <Reveal show={delayed}>
    <div className="next warning transcript-waiting" role="status">
      <strong>Message delivered, but {agent} hasn’t started a turn.</strong>
      <p>Check the agent and model in Delta. If the thread is still idle, ask it to answer the last message there. Don’t resend the original.</p>
      <a href={`delta://thread/${thread}`}>Open this session in Delta<span className="sr" aria-hidden="true"> ↗</span><ExternalLinkIcon aria-hidden="true" /></a>
    </div>
  </Reveal>
}

function ToolSteps({ steps, active }: { steps: Message[]; active: boolean }) {
  const [open, setOpen] = useState(false)
  const panel = useId()
  const reduced = useReducedMotion()
  const incomplete = !active && steps.some(step => step.open)
  const latest = steps[steps.length - 1]
  const title = active ? latest.text : `${steps.length} ${steps.length === 1 ? "step" : "steps"}${incomplete ? " · incomplete" : ""}`
  return <div className="transcript-tools">
    <button type="button" className="tool-trigger" aria-expanded={open} aria-controls={panel} aria-label={title}
      title={active ? title : undefined} onClick={() => setOpen(!open)}>
      <ChevronRightIcon aria-hidden="true" />
      <span className="tool-step" aria-hidden="true">
        <AnimatePresence initial={false}>
          <motion.span key={title} initial={{ opacity: 0, y: reduced ? 0 : 5 }} animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduced ? 0 : -5 }} transition={{ duration: .13, ease: easeOut }}>
            {title}
          </motion.span>
        </AnimatePresence>
      </span>
    </button>
    <div id={panel}><Reveal show={open}>
      <ol>{steps.map(step => <li key={step.id}>
        {!active && step.open ? `${step.text.split(" (")[0]} · incomplete` : step.text}
      </li>)}</ol>
    </Reveal></div>
  </div>
}

const MessageRow = memo(function MessageRow({ id, kind, text, author, open, inactive, nickname, color,
  continued, showProfile, specialist, showSpecialist }: Pick<Message, "id" | "text" | "author" | "open"> & {
  kind: VisibleKind
  continued: boolean
  inactive: boolean; nickname: string; color: string; showProfile: (agent: Agent) => void
  specialist?: Specialist; showSpecialist: (profile: Specialist) => void
}) {
  const agent = kind === "agent_message"
  const name = (agent && (specialist?.name || nickname)) || author || labels[kind]
  const label = agent && specialist ? author : labels[kind]
  return <article className="msg" data-agent={agent} data-continued={continued} hidden={agent && open && !inactive && !text.trim()}>
    {agent && !continued && <AgentAvatar name={name} color={specialist ? agentColor(specialist.id) : color}
      onClick={() => specialist ? showSpecialist(specialist) : showProfile({ id: author, name: author || "Agent", role: "Delta agent" })} />}
    <div className="msg-body">
      {(!continued || inactive) && <div className="msg-meta">
        {!continued && <><strong>{name}</strong>{label && label !== name && <span className="badge">{label}</span>}</>}
        {inactive && <span className="working">Partial reply</span>}
      </div>}
      <div data-message={id} data-author={name}><MessageMarkdown text={text} streaming={agent && open && !inactive} /></div>
    </div>
  </article>
})
