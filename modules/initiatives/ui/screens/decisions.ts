import type { Decision } from "../types";

const byId = (a: Decision, b: Decision) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Open decisions oldest first (the order Home uses); resolved newest first. */
export function splitDecisions(all: Decision[]): { open: Decision[]; resolved: Decision[] } {
  const open = all.filter(d => d.outcome === null).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || byId(a, b));
  const resolved = all
    .filter(d => d.outcome !== null)
    .sort((a, b) => (b.resolvedAt ?? "").localeCompare(a.resolvedAt ?? "") || byId(a, b));
  return { open, resolved };
}
