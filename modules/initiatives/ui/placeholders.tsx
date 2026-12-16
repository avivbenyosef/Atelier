// Bare default slots so both pages render before F3 lands. They show the
// props, nothing more: no forms, no streams, no styling decisions. F3
// replaces them through ui/screens/index.ts (see slots.ts).
import { Link } from "@inertiajs/react";
import { paths } from "./routes";
import type { InitiativesSlots } from "./slots";
import type { Attention, HomeProps, InitiativeCreateProps, InitiativeProps } from "./types";

export function attentionHref(a: Attention): string {
  switch (a.kind) {
    case "review_decision": return paths.decision(a.initiativeId, a.decisionId);
    case "resume_initiative": return paths.initiative(a.initiativeId);
    case "create_initiative": return paths.initiativeCreate();
    default: { const never: never = a; return never; }
  }
}

const attentionLabel: Record<Attention["kind"], string> = {
  review_decision: "Review decision",
  resume_initiative: "Resume initiative",
  create_initiative: "Create initiative",
};

function DeltaNote({ available }: { available: boolean }) {
  return available ? null : <p role="status">Delta is unavailable. Records still work; links are hidden.</p>;
}

export function HomePlaceholder(p: HomeProps) {
  return (
    <div data-slot="placeholder:Home">
      <h1 className="text-2xl font-semibold">Home</h1>
      <p className="my-4"><Link href={attentionHref(p.attention)}>{attentionLabel[p.attention.kind]}</Link></p>
      <DeltaNote available={p.delta.available} />
      <h2>Needs me</h2>
      <ul>{p.needsMe.map(n => <li key={n.decisionId}>{n.initiativeTitle}: {n.question}</li>)}</ul>
      <h2>In progress</h2>
      <ul>{p.inProgress.map(i => <li key={i.id}><Link href={paths.initiative(i.id)}>{i.title}</Link></li>)}</ul>
      <h2>Delivered</h2>
      <ul>{p.delivered.map(i => <li key={i.id}><Link href={paths.initiative(i.id)}>{i.title}</Link></li>)}</ul>
    </div>
  );
}

export function InitiativePlaceholder(p: InitiativeProps) {
  const i = p.initiative;
  return (
    <div data-slot="placeholder:Initiative">
      <h1 className="text-2xl font-semibold">{i.title}</h1>
      <p>{i.objective}</p>
      <DeltaNote available={p.delta.available} />
      <p>Checkpoint: {i.checkpoint}</p>
      <p>Next action: {i.nextAction}</p>
      <h2>Projects</h2>
      <ul>{p.services.map(s => <li key={s.id}>{s.name}</li>)}</ul>
      <h2>Squad</h2>
      <ul>
        {p.squad.map(m => (
          <li key={m.assignmentId}>
            {m.role}: {m.agent.name} ·{" "}
            {m.threadId === null ? "Not linked to a Delta thread"
              : m.openUrl ? <a href={m.openUrl}>Open in Delta</a> : "Linked · Delta unavailable"}
          </li>
        ))}
      </ul>
      <h2>Decisions</h2>
      <ul>
        {p.decisions.map(d => (
          <li key={d.id} id={d.id}>{d.question} · {d.outcome === null ? "Open" : `Resolved: ${d.outcome}`}</li>
        ))}
      </ul>
    </div>
  );
}

export function InitiativeCreatePlaceholder(p: InitiativeCreateProps) {
  return (
    <div data-slot="placeholder:InitiativeCreate">
      <h1 className="text-2xl font-semibold">Create initiative</h1>
      <DeltaNote available={p.delta.available} />
      <h2>Agents</h2>
      <ul>{p.agents.map(a => <li key={a.id}>{a.name} ({a.role})</li>)}</ul>
      <h2>Projects</h2>
      <ul>{p.services.map(s => <li key={s.id}>{s.name}</li>)}</ul>
    </div>
  );
}

export const placeholders: InitiativesSlots = {
  Home: HomePlaceholder,
  Initiative: InitiativePlaceholder,
  InitiativeCreate: InitiativeCreatePlaceholder,
};
