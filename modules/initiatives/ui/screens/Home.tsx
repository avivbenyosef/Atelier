// Home: one primary action, then quiet lists. No activity feed, no counts of
// agent work, nothing that competes with the decision.
import { Link } from "@inertiajs/react";
import type { ReactNode } from "react";
import { ui } from "../../../organization/ui/components";
import { formatDate } from "../components/format";
import { DeltaNote, OfflineNote, Section } from "../components/Notice";
import { paths } from "../routes";
import type { HomeProps, InitiativeSummary } from "../types";
import { heroFor } from "./attention";

function Empty({ children }: { children: ReactNode }) {
  return <p className={ui.muted}>{children}</p>;
}

function Row({ children }: { children: ReactNode }) {
  return <li className="border-t border-white/10 py-3 first:border-t-0">{children}</li>;
}

function Summary({ i, showDelivered }: { i: InitiativeSummary; showDelivered?: boolean }) {
  return (
    <Row>
      <Link href={paths.initiative(i.id)} className={ui.link}>{i.title}</Link>
      <p className={`${ui.muted} mt-0.5`}>
        {showDelivered
          ? `Delivered ${formatDate(i.deliveredAt)}`
          : [i.nextAction && `Next: ${i.nextAction}`, i.openDecisions > 0 && `${i.openDecisions} open ${i.openDecisions === 1 ? "decision" : "decisions"}`]
              .filter(Boolean).join(" · ")}
      </p>
    </Row>
  );
}

export function Home(p: HomeProps) {
  const hero = heroFor(p);
  const needsMe = p.needsMe.filter(n => n.decisionId !== hero.decisionId);
  const newInitiative = p.attention.kind !== "create_initiative";

  return (
    <div className="hq">
      <h1 className="sr-only">Home</h1>
      <div className="mb-4 space-y-2"><DeltaNote available={p.delta.available} /><OfflineNote /></div>

      <section aria-label="Next action" className={`${ui.cardAccent} p-6`}>
        <p className={ui.eyebrow}>{hero.eyebrow}</p>
        <p className="mt-2 text-xl font-semibold tracking-tight text-slate-50">{hero.title}</p>
        {hero.context && <p className={`${ui.body} mt-1`}>{hero.context}</p>}
        <p className="mt-5">
          <Link href={hero.href} className={ui.primary}>{hero.cta}</Link>
        </p>
      </section>

      <Section title="Needs me">
        {needsMe.length === 0 ? (
          <Empty>{hero.decisionId ? "Nothing else is waiting on you." : "Nothing is waiting on you."}</Empty>
        ) : (
          <ul>
            {needsMe.map(n => (
              <Row key={n.decisionId}>
                <Link href={paths.decision(n.initiativeId, n.decisionId)} className={ui.link}>{n.question}</Link>
                <p className={`${ui.muted} mt-0.5`}>{n.initiativeTitle} · asked {formatDate(n.createdAt)}</p>
              </Row>
            ))}
          </ul>
        )}
      </Section>

      <Section
        title="In progress"
        aside={newInitiative ? <Link href={paths.initiativeCreate()} className={ui.quiet}>New initiative</Link> : undefined}
      >
        {p.inProgress.length === 0 ? <Empty>No active initiatives.</Empty> : (
          <ul>{p.inProgress.map(i => <Summary key={i.id} i={i} />)}</ul>
        )}
      </Section>

      <Section title="Delivered">
        {p.delivered.length === 0 ? <Empty>Nothing delivered yet.</Empty> : (
          <ul>{p.delivered.map(i => <Summary key={i.id} i={i} showDelivered />)}</ul>
        )}
      </Section>
    </div>
  );
}
