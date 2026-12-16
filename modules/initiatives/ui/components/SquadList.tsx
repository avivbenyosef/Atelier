import { useForm } from "@inertiajs/react";
import { Button } from "@ui-sdk/react/button";
import { useState } from "react";
import type { DeltaStatus } from "../../../../packages/contracts/ts";
import { FormError, errorOf, ui } from "../../../organization/ui/components";
import { actions } from "../routes";
import type { SquadMember } from "../types";
import { Disclosure } from "./Disclosure";
import { label, streamLabel } from "./format";
import { ThreadPicker, type ThreadGroup } from "./ThreadPicker";
import type { StreamStates } from "./useAssignmentStream";

interface Common {
  initiativeId: string;
  delta: DeltaStatus;
  groups: ThreadGroup[];
  taken: ReadonlySet<string>;
  streams: StreamStates;
  readOnly: boolean;
  serverErrors: Record<string, string>;
  onDone: (notice: string) => void;
}

/** What this row says about its thread: the link and connection only. Never
 *  progress, never "idle", never "working" from replayed history. */
function Status({ m, delta, streams }: { m: SquadMember; delta: DeltaStatus; streams: StreamStates }) {
  if (m.threadId === null) return <p className={ui.body}>Not linked to a Delta thread</p>;
  if (!delta.available) return <p className={ui.body}>Linked · Delta unavailable</p>;
  return (
    <p className="flex flex-wrap items-center gap-x-3 text-slate-300">
      <span data-testid={`stream-${m.assignmentId}`}>{streamLabel(streams[m.assignmentId])}</span>
      {m.openUrl ? <a href={m.openUrl} className={ui.link}>Open in Delta</a> : <span>Link unavailable</span>}
    </p>
  );
}

function Member({ m, c }: { m: SquadMember; c: Common }) {
  const [open, setOpen] = useState(false);
  const link = useForm({ threadId: "" });
  const unlink = useForm({});
  const linkError = link.errors.threadId ?? c.serverErrors.threadId;
  const linked = m.threadId && c.groups.flatMap(g => g.threads).find(t => t.id === m.threadId);

  const doLink = (e: React.FormEvent) => {
    e.preventDefault();
    link.submit(actions.linkThread.method, actions.linkThread.url(c.initiativeId, m.assignmentId), {
      preserveState: true,
      preserveScroll: true,
      onSuccess: () => { link.reset(); setOpen(false); c.onDone(`${label(m.role)} linked to a Delta thread.`); },
    });
  };
  const doUnlink = () =>
    unlink.submit(actions.unlinkThread.method, actions.unlinkThread.url(c.initiativeId, m.assignmentId), {
      preserveState: true,
      preserveScroll: true,
      onSuccess: () => c.onDone(`${label(m.role)} unlinked. The thread itself is untouched.`),
    });

  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1">
        <div>
          <p className={ui.eyebrow}>{label(m.role)}</p>
          <p className="font-medium text-slate-100">{m.agent.name}</p>
          {linked && <p className={`${ui.muted} break-words`}>{[...linked.projects, linked.title].join(" · ")}</p>}
        </div>
        <Status m={m} delta={c.delta} streams={c.streams} />
      </div>
      {!c.readOnly && m.threadId === null && (
        <div className="mt-1">
          <Disclosure open={open} onOpenChange={setOpen} label={`Link a thread to ${label(m.role).toLowerCase()}`}>
            <form onSubmit={doLink} noValidate className="mt-2 max-w-md space-y-3">
              <ThreadPicker name="threadId" label="Delta thread" value={link.data.threadId}
                onChange={v => link.setData("threadId", v)} groups={c.groups} taken={c.taken}
                error={linkError} deltaAvailable={c.delta.available} />
              <FormError message={errorOf(link.errors, "form")} />
              <div className="flex gap-2">
                <Button type="submit" className={ui.secondary} aria-disabled={link.processing || undefined}>Link</Button>
                <Button className={ui.quiet} onClick={() => setOpen(false)}>Cancel</Button>
              </div>
            </form>
          </Disclosure>
        </div>
      )}
      {!c.readOnly && m.threadId !== null && (
        <div className="mt-1">
          <Button className={ui.quiet} onClick={doUnlink} aria-label={`Unlink ${label(m.role).toLowerCase()} thread`}
            aria-disabled={unlink.processing || undefined}>Unlink</Button>
          <FormError message={errorOf(unlink.errors, "form")} />
        </div>
      )}
    </li>
  );
}

export function SquadList(p: Common & { squad: SquadMember[] }) {
  return (
    <ul className={`${ui.card} divide-y divide-white/10`}>
      {p.squad.map(m => <Member key={m.assignmentId} m={m} c={p} />)}
    </ul>
  );
}
