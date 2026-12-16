import type { Activity, Connection } from "../../../../packages/contracts/ts";
import type { Role } from "../../../organization/ui/types";

const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

/** "Mar 2, 2026". Absolute on purpose: no clock, no guessing, no urgency. */
export function formatDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : date.format(d);
}

export const roleLabel: Record<Role, string> = {
  manager: "Manager",
  architect: "Architect",
  engineer: "Engineer",
};

export function label(role: string): string {
  return roleLabel[role as Role] ?? role;
}

export interface StreamPart { connection: Connection; activity: Activity }

/** Connection wording only. Replay is never "Working"; silence is never "done". */
export function streamLabel(s: StreamPart | undefined): string {
  if (!s || s.connection === "connecting") return "Connecting…";
  if (s.connection === "disconnected") return "Disconnected";
  if (s.activity === "history") return "Connected · includes history";
  if (s.activity === "live") return "Connected · activity seen";
  return "Connected";
}
