import { useForm } from "@inertiajs/react";
import { Button } from "@ui-sdk/react/button";
import type { ReactNode } from "react";
import { FormError, errorOf, TextField, ui } from "../../../organization/ui/components";
import { actions } from "../routes";
import type { Decision } from "../types";
import { formatDate } from "./format";

/** One open decision and its resolution form. The element id is the decision
 *  id, so Home's link (#decision-id) lands here with focus. */
export function DecisionCard(p: {
  initiativeId: string;
  decision: Decision;
  serviceName: string | null;
  serverError?: string;
  onDone: (notice: string) => void;
  children?: ReactNode;
}) {
  const d = p.decision;
  const form = useForm({ outcome: "" });
  const error = form.errors.outcome ?? p.serverError;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    form.submit(actions.resolveDecision.method, actions.resolveDecision.url(p.initiativeId, d.id), {
      preserveState: true,
      preserveScroll: true,
      onSuccess: () => { form.reset(); p.onDone("Outcome recorded in HQ. Delta was not messaged."); },
    });
  };

  return (
    <section id={d.id} tabIndex={-1} aria-labelledby={`${d.id}-q`} className={`${ui.cardAccent} mt-6`}>
      <p className={ui.eyebrow}>Decision waiting</p>
      <h2 id={`${d.id}-q`} className="mt-2 text-xl font-semibold tracking-tight text-slate-50">{d.question}</h2>
      <p className={`${ui.body} mt-2`}>Recommended: {d.recommendation}</p>
      <p className={`${ui.muted} mt-1`}>
        {[p.serviceName && `Affects ${p.serviceName}`, `Asked ${formatDate(d.createdAt)}`].filter(Boolean).join(" · ")}
      </p>
      <form onSubmit={submit} noValidate className="mt-5 space-y-3">
        <TextField name="outcome" label="Outcome" multiline rows={2} value={form.data.outcome}
          onChange={v => form.setData("outcome", v)} error={error}
          hint="Talk it through in Delta, then record what was decided. Saving here does not message Delta." />
        <FormError message={errorOf(form.errors, "form")} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" className={ui.primary} aria-disabled={form.processing || undefined}>Record outcome</Button>
          <Button className={ui.quiet} onClick={() => form.setData("outcome", d.recommendation)}>Use the recommendation</Button>
        </div>
      </form>
      {p.children && <div className="mt-4 border-t border-white/10 pt-4">{p.children}</div>}
    </section>
  );
}
