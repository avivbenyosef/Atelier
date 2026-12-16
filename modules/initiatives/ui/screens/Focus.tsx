// Focus: one initiative. On return you see where you left off (checkpoint and
// next action), the decision that holds it up, and one way into Delta.
// Everything else is quieter. Nothing here shows progress percentages,
// presence, or approves anything on your behalf.
import { Link } from "@inertiajs/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ui } from "../../../organization/ui/components";
import {
  DecisionCard, DeliverPanel, DeltaNote, OfflineNote, OpenManager, ProgressEditor, RaiseDecisionForm,
  Section, SquadList, StatusRegion, formatDate, useAssignmentStream,
} from "../components";
import { paths } from "../routes";
import type { InitiativeProps } from "../types";
import { splitDecisions } from "./decisions";
import { groupThreads } from "../components/ThreadPicker";
import { DeleteInitiative } from "../components/DeleteInitiative";
import { ManagerConversation } from "../components/ManagerConversation";

export function Initiative(p: InitiativeProps) {
  const i = p.initiative;
  const delivered = i.deliveredAt !== null;
  const { open, resolved } = useMemo(() => splitDecisions(p.decisions), [p.decisions]);
  const manager = p.squad.find(m => m.role === "manager");
  const conversation = p.shell.mode === "normal" && p.delta.available && manager?.threadId && manager.openUrl
    ? <ManagerConversation key={`${i.id}:${manager.threadId}`} page={p} manager={manager} /> : null;
  const serviceName = (id: string | null) => p.services.find(s => s.id === id)?.name ?? null;
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);

  // Only linked assignments on this visible page are streamed.
  const linked = p.squad.flatMap(m => (m.threadId !== null ? [{ assignmentId: m.assignmentId, threadId: m.threadId }] : []));
  const streams = useAssignmentStream(i.id, linked, p.delta.available);

  // Arriving from Home's "Review decision" (#decision-id): land on the decision.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    const el = id ? document.getElementById(id) : null;
    if (el) { el.focus(); el.scrollIntoView({ block: "start" }); }
  }, [i.id]);

  // After a user action, put focus on the page title and say what happened.
  // Stream updates never call this.
  const done = (message: string) => { setNotice(message); heading.current?.focus(); };

  const takenThreads = new Set(p.squad.flatMap(m => (m.threadId ? [m.threadId] : [])));
  const serverErrors = Object.fromEntries(Object.entries(p.errors ?? {}).filter(([k]) => k !== "form"));

  return (
    <div className="hq">
      <p><Link href={paths.home()} className={ui.quiet}>← Home</Link></p>
      <header className="mt-2">
        {delivered && <p className={ui.eyebrow}>Delivered {formatDate(i.deliveredAt)}</p>}
        <h1 ref={heading} tabIndex={-1} className={ui.h1}>{i.title}</h1>
        <p className={`${ui.body} mt-2`}>{i.objective}</p>
      </header>
      <div className="mt-4 space-y-2">
        <DeltaNote available={p.delta.available} />
        <OfflineNote />
        <StatusRegion>{notice}</StatusRegion>
      </div>

      {conversation}

      <section aria-label="Where you left off" className={`${ui.card} mt-6`}>
        {conversation && <p className={`${ui.muted} mb-3`}>Your HQ notes · separate from manager updates</p>}
        <dl className="space-y-4">
          <div>
            <dt className={ui.eyebrow}>Last checkpoint</dt>
            <dd className="mt-1 text-slate-200">{i.checkpoint || "No checkpoint yet."}</dd>
          </div>
          <div>
            <dt className={ui.eyebrow}>Next action</dt>
            <dd className="mt-1 text-lg font-medium text-slate-50">{i.nextAction || "Not set."}</dd>
          </div>
        </dl>
        <p className={`${ui.muted} mt-3`}>Updated {formatDate(i.updatedAt)}</p>
        {open.length === 0 && (!conversation || delivered) && (
          <div className="mt-4"><OpenManager manager={manager} delta={p.delta} primary={!delivered} /></div>
        )}
        {!delivered && (
          <div className="mt-3">
            <ProgressEditor key={i.updatedAt} initiative={i} serverErrors={serverErrors} onDone={done} />
          </div>
        )}
      </section>

      {open.map((d, n) => (
        <DecisionCard key={d.id} initiativeId={i.id} decision={d} serviceName={serviceName(d.serviceId)}
          serverError={serverErrors.outcome} onDone={done}>
          {n === 0 && !conversation ? <OpenManager manager={manager} delta={p.delta} primary={false} /> : null}
        </DecisionCard>
      ))}

      <Section title="Affected projects">
        {p.services.length === 0 ? <p className={ui.muted}>No projects selected.</p> : (
          <ul className="flex flex-wrap gap-2">
            {p.services.filter(s => i.serviceIds.includes(s.id)).map(s => (
              <li key={s.id} className="rounded-full border border-white/15 px-3 py-1 text-sm text-slate-200">{s.name}</li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Squad">
        <SquadList squad={p.squad} initiativeId={i.id} delta={p.delta}
          groups={groupThreads(p.threadChoices, p.projects, p.services.map(s => s.name))}
          taken={takenThreads} streams={streams} readOnly={delivered} serverErrors={serverErrors} onDone={done} />
      </Section>

      {!delivered && (
        <Section title="Decisions and delivery">
          <div className="space-y-4">
            <RaiseDecisionForm initiativeId={i.id} services={p.services} serverErrors={serverErrors} onDone={done} />
            <DeliverPanel initiativeId={i.id} openDecisions={open.length} onDone={done} />
          </div>
        </Section>
      )}

      <Section title="Decision history">
        {resolved.length === 0 ? <p className={ui.muted}>No resolved decisions yet.</p> : (
          <ul className="divide-y divide-white/10">
            {resolved.map(d => (
              <li key={d.id} className="py-3 first:pt-0">
                <p className="text-slate-100">{d.question}</p>
                <p className={`${ui.body} mt-0.5`}>Outcome: {d.outcome}</p>
                <p className={ui.muted}>Recorded in HQ {formatDate(d.resolvedAt)}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {p.shell.mode === "normal" && <DeleteInitiative key={i.id} initiative={i} />}
    </div>
  );
}
