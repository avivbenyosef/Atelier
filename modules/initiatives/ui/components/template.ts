// The editable Feature template lives in the form, not in a store: the roles
// the page publishes (manager, architect, engineer) prefill rows on the client,
// and the user can change, drop or add rows before saving. Pure functions so
// the journey rules are unit-tested without a browser.
import type { FieldErrors, ID } from "../../../../packages/contracts/ts";
import type { Agent, Role } from "../../../organization/ui/types";
import type { CreateInitiativeInput } from "../types";

export interface RoleRow { key: string; role: Role; agentId: ID; threadId: string }
export interface CreateDraft {
  title: string;
  objective: string;
  serviceIds: ID[];
  projectNames: string[];
  rows: RoleRow[];
  nextKey: number;
}

/** One row per published role, each prefilled with the first unused agent whose
 *  default role matches. Rows may stay empty: an empty optional role is dropped. */
export function featureTemplate(roles: Role[], agents: Agent[]): { rows: RoleRow[]; nextKey: number } {
  const used = new Set<ID>();
  const rows = roles.map((role, i) => {
    const pick = agents.find(a => a.role === role && !used.has(a.id));
    if (pick) used.add(pick.id);
    return { key: `r${i + 1}`, role, agentId: pick?.id ?? "", threadId: "" };
  });
  return { rows, nextKey: rows.length + 1 };
}

export function initialDraft(roles: Role[], agents: Agent[]): CreateDraft {
  return { title: "", objective: "", serviceIds: [], projectNames: [], ...featureTemplate(roles, agents) };
}

/** Agents already chosen in another row (an agent holds one role per initiative). */
export function takenAgents(rows: RoleRow[], exceptKey: string): Set<ID> {
  return new Set(rows.filter(r => r.key !== exceptKey && r.agentId !== "").map(r => r.agentId));
}

/** Threads already chosen in another row (a thread links to one assignment). */
export function takenThreads(rows: RoleRow[], exceptKey: string): Set<string> {
  return new Set(rows.filter(r => r.key !== exceptKey && r.threadId.trim() !== "").map(r => r.threadId.trim()));
}

/** Agents shown for a row: those whose default role fits, the current choice,
 *  and everyone when the user asks to see all. */
export function candidates(agents: Agent[], row: RoleRow, showAll: boolean): Agent[] {
  return agents.filter(a => showAll || a.role === row.role || a.id === row.agentId);
}

export function toPayload(d: CreateDraft): CreateInitiativeInput {
  return {
    title: d.title.trim(),
    objective: d.objective.trim(),
    serviceIds: d.serviceIds,
    projectNames: d.projectNames,
    assignments: d.rows
      .filter(r => r.agentId !== "")
      .map(r => ({ agentId: r.agentId, role: r.role, threadId: r.threadId.trim() === "" ? null : r.threadId.trim() })),
  };
}

/** Cheap checks that spare a round trip. The server stays the authority. */
export function clientErrors(d: CreateDraft): FieldErrors {
  const errors: FieldErrors = {};
  const manager = d.rows.find(r => r.role === "manager");
  if (!manager || manager.agentId === "") errors.assignments = "Choose a manager.";
  return errors;
}

export function addRow(d: CreateDraft, role: Role): CreateDraft {
  return { ...d, rows: [...d.rows, { key: `r${d.nextKey}`, role, agentId: "", threadId: "" }], nextKey: d.nextKey + 1 };
}

/** The manager row is required and cannot be removed. */
export function removeRow(d: CreateDraft, key: string): CreateDraft {
  const row = d.rows.find(r => r.key === key);
  if (!row || row.role === "manager") return d;
  return { ...d, rows: d.rows.filter(r => r.key !== key) };
}
