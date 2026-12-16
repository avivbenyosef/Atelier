import { useForm } from "@inertiajs/react";
import { Button } from "@ui-sdk/react/button";
import { useEffect, useRef, useState } from "react";
import { FormError, errorOf, ui } from "../../../organization/ui/components";
import { actions } from "../routes";

/** Delivery is deliberate: ask once, and refuse while decisions are open. */
export function DeliverPanel(p: { initiativeId: string; openDecisions: number; onDone: (notice: string) => void }) {
  const form = useForm({});
  const [confirming, setConfirming] = useState(false);
  const confirm = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (confirming) confirm.current?.focus(); }, [confirming]);

  const deliver = () =>
    form.submit(actions.markDelivered.method, actions.markDelivered.url(p.initiativeId), {
      preserveState: true,
      preserveScroll: true,
      onSuccess: () => { setConfirming(false); p.onDone("Marked delivered. The history stays here."); },
    });

  if (p.openDecisions > 0) {
    return <p className={ui.muted}>Resolve {p.openDecisions === 1 ? "the open decision" : "the open decisions"} before marking this delivered.</p>;
  }
  return (
    <div>
      {!confirming ? (
        <Button id="mark-delivered" className={ui.secondary} onClick={() => setConfirming(true)}>Mark delivered</Button>
      ) : (
        <div role="group" aria-label="Confirm delivery" className="space-y-3">
          <p className={ui.body}>Mark this initiative delivered? Its history stays available.</p>
          <div className="flex gap-2">
            <Button ref={confirm} className={ui.primary} onClick={deliver} aria-disabled={form.processing || undefined}>Confirm delivery</Button>
            <Button className={ui.quiet} onClick={() => { setConfirming(false); document.getElementById("mark-delivered")?.focus(); }}>Cancel</Button>
          </div>
        </div>
      )}
      <FormError message={errorOf(form.errors, "form")} />
    </div>
  );
}
