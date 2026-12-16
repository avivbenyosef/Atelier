import type { ThreadChoice } from "../../../../packages/contracts/ts";
import { SelectField, TextField } from "../../../organization/ui/components";
import type { ProjectChoice } from "../types";

export type ThreadGroup = { project: string | null; threads: (ThreadChoice & { projects: string[] })[] };

/** One option per thread. Prefer a selected project for multi-project threads,
 * then Delta's project order. Preserve newest-first order inside each group. */
export function groupThreads(choices: ThreadChoice[], projects: ProjectChoice[] = [], selected: string[]): ThreadGroup[] {
  const preferred = new Set(selected);
  const ordered = [...projects].sort((a, b) => Number(preferred.has(b.name)) - Number(preferred.has(a.name)));
  const names = new Map<string, Set<string>>();
  const groups = new Map<string | null, ThreadGroup>();
  for (const { name, threadIds } of ordered) {
    groups.set(name, { project: name, threads: [] });
    for (const id of threadIds) {
      const membership = names.get(id) ?? new Set<string>();
      membership.add(name);
      names.set(id, membership);
    }
  }
  groups.set(null, { project: null, threads: [] });
  for (const thread of choices) {
    const projects = [...(names.get(thread.id) ?? [])];
    groups.get(projects[0] ?? null)?.threads.push({ ...thread, projects });
  }
  return [...groups.values()].filter(group => group.threads.length > 0);
}

interface Props {
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  groups: ThreadGroup[];
  /** Threads already used elsewhere in this initiative. */
  taken?: ReadonlySet<string>;
  error?: string;
  deltaAvailable: boolean;
}

/** Optional link to an existing Delta thread. With discovered threads it is a
 *  list; when Delta is unavailable it falls back to typing a thread ID. */
export function ThreadPicker(p: Props) {
  if (p.groups.length > 0) {
    const selected = p.groups.flatMap(g => g.threads).find(t => t.id === p.value);
    return (
      <SelectField
        name={p.name}
        label={p.label}
        value={p.value}
        onChange={p.onChange}
        error={p.error}
        hint={selected ? selected.projects.join(" · ") || "Project unavailable" : undefined}
        options={[{ value: "", label: "No thread yet" }]}
        groups={p.groups.map(group => ({
          label: group.project ?? "No known project",
          options: group.threads.map(t => ({
            value: t.id,
            label: [t.title.trim() || t.id, ...t.projects.slice(1)].join(" · "),
            disabled: p.taken?.has(t.id) && t.id !== p.value,
          })),
        }))}
      />
    );
  }
  return (
    <TextField
      name={p.name}
      label={p.label}
      value={p.value}
      onChange={p.onChange}
      error={p.error}
      placeholder="Delta thread ID"
      hint={p.deltaAvailable ? "No threads found to choose from. Paste a thread ID, or link one later." : "Paste a thread ID, or link one later."}
    />
  );
}
