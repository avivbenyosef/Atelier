import { Button } from "@ui-sdk/react/button";
import { useEffect, useRef, useState } from "react";
import { TextField, ui } from "../../../organization/ui/components";
import { paths } from "../routes";
import type { InitiativeProps, SquadMember } from "../types";

type Message = { role: "user" | "manager"; text: string };

// A reported checkpoint is distinct from an excerpt, and neither changes
// local decisions or user-authored notes.
export function progressFrom(messages: Message[]) {
  const latest = [...messages].reverse().find(m => m.role === "manager");
  if (!latest) return null;
  const checkpoint = /^HQ checkpoint:[ \t]*(.+)$/im.exec(latest.text)?.[1]?.trim();
  const next = /^HQ next:[ \t]*(.+)$/im.exec(latest.text)?.[1]?.trim();
  const excerpt = latest.text.split(/\n\s*\n/)[0];
  return {
    label: checkpoint ? "Manager checkpoint" : "Latest reply · excerpt",
    text: checkpoint || (excerpt.length > 260 ? `${excerpt.slice(0, 260)}…` : excerpt),
    next,
  };
}

function brief(page: InitiativeProps, manager: SquadMember) {
  const { initiative, services, decisions, squad } = page;
  return [
    `Act as ${manager.agent.name}, manager for “${initiative.title}”.`,
    manager.agent.instructions,
    `Objective: ${initiative.objective}`,
    `Projects: ${services.map(s => s.name).join(", ") || "None selected"}`,
    `Squad: ${squad.map(m => `${m.agent.name} (${m.role})`).join(", ")}`,
    initiative.checkpoint && `Saved checkpoint: ${initiative.checkpoint}`,
    initiative.nextAction && `Planned next action: ${initiative.nextAction}`,
    ...decisions.map(d => d.outcome === null
      ? `Open question: ${d.question} Recommendation: ${d.recommendation}`
      : `Decision: ${d.question} Outcome: ${d.outcome}`),
    "Report verified progress and flag what needs my input. Do not start work without my approval.",
    "End each progress update with these two plain lines:\nHQ checkpoint: <what changed>\nHQ next: <one next action>",
  ].filter(Boolean).join("\n");
}

function RecentMessages({ id, name }: { id: string; name: string }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [status, setStatus] = useState("Connecting…");
  useEffect(() => {
    const stream = new EventSource(paths.managerConversation(id));
    stream.onmessage = event => {
      try {
        const items: Message[] = JSON.parse(event.data);
        if (!Array.isArray(items) || !items.every(m => typeof m?.text === "string" &&
          (m.role === "user" || m.role === "manager"))) throw new Error();
        setMessages(items);
        setStatus(items.length ? "Connected · completed messages only" : "Connected · no completed messages yet");
      } catch {
        setStatus("Could not read the conversation.");
      }
    };
    stream.onerror = () => {
      setMessages([]);
      setStatus(stream.readyState === EventSource.CLOSED ? "Unavailable. Reopen to retry." : "Reconnecting…");
    };
    stream.addEventListener("unavailable", () => {
      stream.close();
      setMessages([]);
      setStatus("Manager link changed or unavailable. Refresh this page.");
    });
    return () => stream.close();
  }, [id]);

  const progress = progressFrom(messages);
  return (
    <div className="space-y-3">
      <p className={ui.muted}>{status}</p>
      {progress && <div className="border-l-2 border-emerald-300 pl-3 break-words">
        <p className={ui.eyebrow}>{progress.label}</p>
        <p className="mt-1">{progress.text}</p>
        {progress.next && <p className="mt-2 text-emerald-200">Next: {progress.next}</p>}
      </div>}
      {!!messages.length && <ol className="max-h-80 space-y-3 overflow-y-auto" aria-label="Latest messages first" tabIndex={0}>
        {[...messages].reverse().map((m, index) => (
          <li key={messages.length - index} className="rounded-lg bg-black/20 p-3">
            <p className={ui.eyebrow}>{m.role === "manager" ? name : "Participant"}</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-200">{m.text}</p>
          </li>
        ))}
      </ol>}
    </div>
  );
}

export function ManagerConversation({ page, manager }: { page: InitiativeProps; manager: SquadMember }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState("");
  const revision = useRef(0);
  const edit = (value: string) => { revision.current++; setDraft(value); setNotice(""); };
  const copy = async () => {
    const current = revision.current;
    try {
      await navigator.clipboard.writeText(draft);
      if (current === revision.current) setNotice("Copied, not sent. Open Delta, paste and send.");
    } catch {
      setNotice("Clipboard unavailable. Select the draft and copy it manually.");
    }
  };

  return (
    <section aria-label="Manager conversation" className={`${ui.card} mt-6 space-y-3`}>
      <h2 className={ui.h2}>Talk to {manager.agent.name} · Manager</h2>
      <p className={ui.muted}>See up to 12 recent messages, newest first. This may include earlier work in the same thread. HQ doesn’t save the transcript.</p>
      <Button className={ui.secondary} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide conversation" : "Show conversation"}
      </Button>
      {open && <RecentMessages id={page.initiative.id} name={manager.agent.name} />}
      {!page.initiative.deliveredAt && <>
        <TextField name="manager-draft" label="Draft a message" multiline rows={draft ? 6 : 2}
          placeholder="What’s changed? What needs my input?" value={draft} onChange={edit}
          hint="Send in Delta. Closing this page discards the draft." />
        <div className="flex flex-wrap items-center gap-3">
          {!draft.trim() ? <Button className={ui.secondary} onClick={() => edit(brief(page, manager))}>
            Prepare manager briefing
          </Button> : <Button className={ui.primary} onClick={copy}>Copy draft</Button>}
          <a className={ui.link} href={manager.openUrl!}>Open manager in Delta</a>
        </div>
        <p role="status" className={ui.muted}>{notice}</p>
      </>}
    </section>
  );
}
