import { ui } from "../../../organization/ui/components";
import type { DeltaStatus } from "../../../../packages/contracts/ts";
import type { SquadMember } from "../types";

/** The one handoff to Delta. HQ never starts or messages an agent: it opens the
 *  linked thread, and says so when it cannot. */
export function OpenManager({ manager, delta, primary }: { manager: SquadMember | undefined; delta: DeltaStatus; primary: boolean }) {
  const note = (text: string) => <p className={ui.muted}>{text}</p>;
  if (!manager) return note("This initiative has no manager role.");
  if (manager.threadId === null) return note("Link the manager's Delta thread in the squad list to open it from here.");
  if (!delta.available) return note("Opening the manager is paused while Delta is down.");
  if (manager.openUrl === null) return note("Delta could not find the manager's linked thread.");
  return (
    <a href={manager.openUrl} className={primary ? ui.primary : ui.secondary}>Open manager in Delta</a>
  );
}
