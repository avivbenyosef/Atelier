import { ExternalLinkIcon, HamburgerMenuIcon } from "@radix-ui/react-icons"
import { AnimatePresence, motion, useIsPresent } from "motion/react"
import type { Ref } from "react"
import { AgentAvatar, agentColor } from "./AgentProfile"
import { IconButton } from "./IconButton"
import { easeOut } from "./motion"
import type { Session, Specialist, Thread } from "./workspace"

export function Header({ busy, menuRef, sidebarOpen, openSidebar, current, binding, specialist, sessionFor, showAgent }: {
  busy: boolean
  menuRef: Ref<HTMLButtonElement>
  sidebarOpen: boolean
  openSidebar: () => void
  current?: Thread
  binding?: Session
  specialist?: Specialist
  sessionFor?: Specialist
  showAgent: (agent: Specialist) => void
}) {
  const title = sessionFor?.name ?? binding?.title ?? current?.title ?? "Atelier"
  const meta = sessionFor ? `${sessionFor.role} · New session` :
    binding && specialist ? `${specialist.name} · AGENT.md v${binding.version}` :
      current ? "Delta conversation" : "Workspace"
  const home = !sessionFor && !current

  return <header className={`head${home ? " home-head" : ""}`}>
    <IconButton ref={menuRef} className="menu" disabled={busy} onClick={openSidebar} label="Conversations"
      aria-haspopup="dialog" aria-expanded={sidebarOpen} aria-controls="live-sidebar"><HamburgerMenuIcon /></IconButton>
    {specialist && <AgentAvatar name={specialist.name} color={agentColor(specialist.id)} onClick={() => showAgent(specialist)} />}
    <div className="head-title">
      <AnimatePresence initial={false}>
        <HeaderText key={`${sessionFor?.id ?? current?.id ?? ""}:${title}`} title={title} meta={meta} home={home} />
      </AnimatePresence>
    </div>
    {current && <a className="btn ghost head-delta" href={`delta://thread/${current.id}`} aria-label="Open in Delta">
      <span>Open in Delta</span><ExternalLinkIcon aria-hidden="true" />
    </a>}
  </header>
}

function HeaderText({ title, meta, home }: { title: string; meta: string; home: boolean }) {
  const present = useIsPresent()
  return <motion.div className="head-copy" aria-hidden={!present || undefined}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
    transition={{ duration: present ? .16 : .1, ease: easeOut }}>
    {home ? <strong>{title}</strong> : <h1 title={title}>{title}</h1>}
    <p className="hint">{meta}</p>
  </motion.div>
}
