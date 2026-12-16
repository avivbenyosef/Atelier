import type { ReactNode } from "react";
import { ui } from "../../../organization/ui/components";
import { useReachable } from "./useAssignmentStream";

/** Delta availability is independent of records: say so once, plainly. */
export function DeltaNote({ available }: { available: boolean }) {
  if (available) return null;
  return (
    <p role="status" className="rounded-lg border border-amber-300/30 bg-amber-300/10 px-3 py-2 text-sm text-amber-100">
      Delta is unavailable. Records still work; links are hidden.
    </p>
  );
}

/** The browser lost the network. Saved records stay readable; writes will fail. */
export function OfflineNote() {
  const reachable = useReachable();
  if (reachable) return null;
  return (
    <p role="status" className="rounded-lg border border-amber-300/30 bg-amber-300/10 px-3 py-2 text-sm text-amber-100">
      You are offline. These records are the last ones loaded; changes cannot be saved until you reconnect.
    </p>
  );
}

/** Always mounted so assistive tech announces what changes inside it. */
export function StatusRegion({ children }: { children?: ReactNode }) {
  return (
    <div role="status" aria-live="polite" className={children ? "text-sm text-emerald-200" : "sr-only"}>
      {children}
    </div>
  );
}

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-10">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 className={ui.h3}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}
