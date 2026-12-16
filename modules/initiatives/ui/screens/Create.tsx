// Create initiative: title, objective, services, and a squad assembled from an
// editable Feature template (manager, architect, engineer) that is prefilled
// on the client. Inline agent/service creation posts to the organization
// module and redirects back with flash `created`; the draft stays in place.
import { Link, useForm } from "@inertiajs/react";
import { Button } from "@ui-sdk/react/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio";
import { useEffect, useRef, useState } from "react";
import {
  FormError, InlineAgentForm, InlineServiceForm, SelectField, TextField, ui,
} from "../../../organization/ui/components";
import type { Created, Role } from "../../../organization/ui/types";
import { DeltaNote, OfflineNote } from "../components/Notice";
import { Disclosure } from "../components/Disclosure";
import { label } from "../components/format";
import {
  addRow, candidates, clientErrors, initialDraft, removeRow, takenAgents, takenThreads,
  type CreateDraft, type RoleRow,
} from "../components/template";
import { groupThreads, ThreadPicker } from "../components/ThreadPicker";
import { toPayload } from "../components/template";
import { actions, paths } from "../routes";
import type { InitiativeCreateProps } from "../types";

type Open = { kind: "agent"; rowKey: string } | { kind: "service" } | null;

export function InitiativeCreate(p: InitiativeCreateProps) {
  // Remembered by Inertia: back/forward and failed saves keep the draft.
  const form = useForm<CreateDraft>("initiative-create", () => initialDraft(p.roles, p.agents));
  const draft = form.data;
  const err = form.errors as Record<string, string | undefined>;
  const [open, setOpen] = useState<Open>(null);
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});
  const [addRole, setAddRole] = useState<Role>(() => p.roles.find(r => r !== "manager") ?? "engineer");
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const set = (patch: Partial<CreateDraft>) => form.setData({ ...draft, ...patch });
  const setRow = (key: string, patch: Partial<RoleRow>) =>
    set({ rows: draft.rows.map(r => (r.key === key ? { ...r, ...patch } : r)) });

  // After an inline create, move focus to what was just selected.
  useEffect(() => {
    if (!focusTarget) return;
    root.current?.querySelector<HTMLElement>(`[data-focus-id="${CSS.escape(focusTarget)}"]`)?.focus();
    setFocusTarget(null);
  }, [focusTarget, p.agents, p.services]);

  // After a failed save, move focus to the first thing that needs fixing.
  const errorKey = Object.keys(form.errors).sort().join();
  useEffect(() => {
    if (errorKey) root.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-error-focus]')?.focus();
  }, [errorKey]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const local = clientErrors(draft);
    if (Object.keys(local).length > 0) {
      form.setError(local);
      return;
    }
    form.clearErrors();
    form.transform(d => toPayload(d as CreateDraft));
    form.submit(actions.createInitiative.method, actions.createInitiative.url(), {
      preserveState: true,
      preserveScroll: true,
    });
  };

  const agentCreated = (rowKey: string) => (c: Created) => {
    setRow(rowKey, { agentId: c.id });
    setOpen(null);
    setFocusTarget(`agent-${c.id}`);
  };
  const serviceCreated = (c: Created) => {
    set({ serviceIds: [...new Set([...draft.serviceIds, c.id])] });
    setOpen(null);
    setFocusTarget(`service-${c.id}`);
  };

  const [search, setSearch] = useState("");
  const discovered = new Map((p.projects ?? []).map(project => [project.name, project.threadIds]));
  const saved = new Set(p.services.map(s => s.name));
  const selectedIds = new Set(draft.serviceIds);
  const selectedNames = new Set(draft.projectNames);
  // Keep unsaved choices visible if Delta goes offline during an inline save.
  const pending = new Set([...discovered.keys(), ...(draft.projectNames ?? [])]);
  const projects = [
    ...p.services.map(s => ({ id: s.id, name: s.name, selected: selectedIds.has(s.id) || selectedNames.has(s.name) })),
    ...[...pending].filter(name => !saved.has(name)).map(name => ({
      id: null, name, selected: selectedNames.has(name),
    })),
  ];
  const matches = projects.filter(project => project.name.toLowerCase().includes(search.trim().toLowerCase()));
  const groups = groupThreads(p.threadChoices, p.projects, projects.filter(s => s.selected).map(s => s.name));

  const addable = p.roles.filter(r => r !== "manager");

  return (
    <div ref={root} className="hq">
      <p><Link href={paths.home()} className={ui.quiet}>← Home</Link></p>
      <h1 className={`${ui.h1} mt-2`}>Create initiative</h1>
      <p className={`${ui.muted} mt-1`}>Name the outcome, pick the projects it touches and assemble the squad. Nothing starts in Delta.</p>
      <div className="mt-4 space-y-2"><DeltaNote available={p.delta.available} /><OfflineNote /></div>

      <form onSubmit={submit} noValidate className="mt-6 space-y-8">
        <section aria-label="Basics" className={`${ui.card} space-y-4`}>
          <TextField name="title" label="Title" value={draft.title} onChange={v => set({ title: v })}
            error={err.title} placeholder="Team subscriptions" />
          <TextField name="objective" label="Objective" multiline rows={2} value={draft.objective}
            onChange={v => set({ objective: v })} error={err.objective}
            hint="One sentence on what is true when this is done." />
        </section>

        <section aria-labelledby="services-h" className={ui.card}>
          <h2 id="services-h" className={ui.h2}>Projects</h2>
          <p className={ui.muted}>Saved locally or found in Delta thread history. Select all that apply.</p>
          {projects.length > 0 && (
            <input type="search" className={`${ui.input} mt-3`} aria-label="Search projects"
              placeholder="Search projects" value={search} onChange={e => setSearch(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }} />
          )}
          {matches.length === 0 ? <p className={`${ui.body} mt-3`}>{projects.length ? "No matching projects." : "No projects yet. Add the first one."}</p> : (
            <ul className="mt-3 max-h-64 space-y-1 overflow-y-auto">
              {matches.map(s => (
                <li key={s.id ?? `delta:${s.name}`}>
                  <label className="flex min-h-9 cursor-pointer items-center gap-3 text-slate-100">
                    <Checkbox
                      data-focus-id={`service-${s.id}`}
                      checked={s.selected}
                      onCheckedChange={on => {
                        const ids = new Set(draft.serviceIds);
                        const names = new Set(draft.projectNames);
                        names.delete(s.name);
                        if (s.id) {
                          if (on === true) ids.add(s.id);
                          else ids.delete(s.id);
                        } else if (on === true) names.add(s.name);
                        set({ serviceIds: [...ids], projectNames: [...names] });
                      }}
                      className={ui.checkBox}
                    >
                      <CheckboxIndicator aria-hidden="true">✓</CheckboxIndicator>
                    </Checkbox>
                    <span>{s.name}</span>
                    {discovered.has(s.name) && <span aria-hidden="true" className={`${ui.muted} ml-auto`}>Delta</span>}
                  </label>
                </li>
              ))}
            </ul>
          )}
          <p className={ui.hint}>{projects.filter(s => s.selected).length} selected</p>
          <FormError message={err.serviceIds ?? err.projectNames} />
          <div className="mt-2">
            <Disclosure label="Add a project" triggerId="add-service" open={open?.kind === "service"}
              onOpenChange={o => setOpen(o ? { kind: "service" } : null)}>
              <InlineServiceForm onCreated={created => { setSearch(""); serviceCreated(created); }}
                onCancel={() => { setOpen(null); document.getElementById("add-service")?.focus(); }} />
            </Disclosure>
          </div>
        </section>

        <section aria-labelledby="squad-h" className={ui.card}>
          <h2 id="squad-h" tabIndex={-1} className={ui.h2}>Squad</h2>
          <p className={ui.muted}>
            Start from the Feature template and edit it. Assigning a role never starts an agent; link an existing
            Delta thread now or later.
          </p>
          <FormError message={err.assignments} />
          <ul className="mt-4 space-y-5">
            {draft.rows.map(row => {
              const list = candidates(p.agents, row, showAll[row.key] === true);
              const takenA = takenAgents(draft.rows, row.key);
              const agentOpen = open?.kind === "agent" && open.rowKey === row.key;
              const hidden = p.agents.length - list.length;
              return (
                <li key={row.key} className="rounded-xl border border-white/10 p-4">
                  <div className="flex items-baseline justify-between gap-3">
                    <h3 className={ui.h3}>{label(row.role)}</h3>
                    {row.role !== "manager" && (
                      <Button className={ui.quiet} aria-label={`Remove ${label(row.role).toLowerCase()} role`}
                        onClick={() => { set(removeRow(draft, row.key)); document.getElementById("squad-h")?.focus(); }}>
                        Remove role
                      </Button>
                    )}
                  </div>
                  {list.length === 0 ? (
                    <p className={`${ui.muted} mt-2`}>No {row.role} agent yet. Create one below.</p>
                  ) : (
                    <RadioGroup aria-label={`${label(row.role)} agent`} value={row.agentId}
                      onValueChange={v => setRow(row.key, { agentId: v ?? "" })} className="mt-2 space-y-1">
                      {list.map(a => (
                        <label key={a.id} className="flex min-h-9 cursor-pointer items-center gap-3 text-slate-100">
                          <Radio value={a.id} data-focus-id={`agent-${a.id}`} disabled={takenA.has(a.id)} className={ui.radioBox}>
                            <RadioIndicator className="block size-2.5 rounded-full bg-emerald-300" />
                          </Radio>
                          <span>{`${a.name} (${a.role})`}</span>
                        </label>
                      ))}
                    </RadioGroup>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {hidden > 0 && (
                      <Button className={ui.quiet} onClick={() => setShowAll({ ...showAll, [row.key]: true })}>
                        Show all agents
                      </Button>
                    )}
                    <Disclosure label="Create an agent" triggerId={`add-agent-${row.key}`} open={agentOpen}
                      onOpenChange={o => setOpen(o ? { kind: "agent", rowKey: row.key } : null)}>
                      <InlineAgentForm role={row.role} onCreated={agentCreated(row.key)}
                        onCancel={() => { setOpen(null); document.getElementById(`add-agent-${row.key}`)?.focus(); }} />
                    </Disclosure>
                  </div>
                  <div className="mt-3">
                    <ThreadPicker name={`thread-${row.key}`} label={`${label(row.role)} Delta thread (optional)`}
                      value={row.threadId} onChange={v => setRow(row.key, { threadId: v })}
                      groups={groups} taken={takenThreads(draft.rows, row.key)}
                      deltaAvailable={p.delta.available} />
                  </div>
                </li>
              );
            })}
          </ul>
          {addable.length > 0 && (
            <div className="mt-4 flex items-end gap-3">
              <div className="w-48">
                <SelectField name="add-role" label="Add a role" value={addRole}
                  onChange={v => setAddRole(v as Role)} options={addable.map(r => ({ value: r, label: label(r) }))} />
              </div>
              <Button className={ui.secondary} onClick={() => set(addRow(draft, addRole))}>Add role</Button>
            </div>
          )}
        </section>

        <div>
          <FormError message={err.form} />
          <div className="mt-3 flex items-center gap-4">
            <Button type="submit" className={ui.primary} aria-disabled={form.processing || undefined}>
              Create initiative
            </Button>
            <Link href={paths.home()} className={ui.quiet}>Cancel</Link>
          </div>
        </div>
      </form>
    </div>
  );
}
