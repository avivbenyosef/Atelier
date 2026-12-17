import { PlusIcon } from "@radix-ui/react-icons"
import { agentColor } from "./AgentProfile"
import { Mark } from "./Mark"
import type { Specialist } from "./workspace"

export function Home({ agents, busy, newConversation, start }: {
  agents: Specialist[]
  busy: boolean
  newConversation: () => void
  start: (agent: Specialist) => void
}) {
  return <section className="live-start">
    <Mark className="logo" />
    <h1>What are we working on?</h1>
    <div className="home-actions">
      {!!agents.length && <ul className="home-agents" aria-label="Start a session">
        {agents.map(agent => <li key={agent.id}>
          <button type="button" className="home-agent" onClick={() => start(agent)} disabled={busy}>
            <span className="profile-avatar" data-color={agentColor(agent.id)} aria-hidden="true">
              {agent.name.trim().charAt(0).toUpperCase() || "A"}
            </span>
            <span className="home-agent-copy"><strong>{agent.name}</strong><span className="hint">{agent.role}</span></span>
          </button>
        </li>)}
      </ul>}
      <button type="button" className="btn ghost home-agent home-new" onClick={newConversation} disabled={busy}>
        <PlusIcon />Start a conversation
      </button>
    </div>
  </section>
}
