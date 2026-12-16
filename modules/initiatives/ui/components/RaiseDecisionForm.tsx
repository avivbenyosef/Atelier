import { useForm } from "@inertiajs/react";
import { Button } from "@ui-sdk/react/button";
import { useState } from "react";
import { FormError, errorOf, SelectField, TextField, ui } from "../../../organization/ui/components";
import type { Service } from "../../../organization/ui/types";
import { actions } from "../routes";
import { Disclosure } from "./Disclosure";

export function RaiseDecisionForm(p: { initiativeId: string; services: Service[]; serverErrors: Record<string, string>; onDone: (notice: string) => void }) {
  const [open, setOpen] = useState(false);
  const form = useForm({ question: "", recommendation: "", serviceId: "" });
  const err = (k: string) => (form.errors as Record<string, string | undefined>)[k] ?? p.serverErrors[k];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    form.transform(d => ({ question: d.question, recommendation: d.recommendation, serviceId: d.serviceId === "" ? null : d.serviceId }));
    form.submit(actions.raiseDecision.method, actions.raiseDecision.url(p.initiativeId), {
      preserveState: true,
      preserveScroll: true,
      onSuccess: () => { form.reset(); setOpen(false); p.onDone("Decision recorded. It now leads on Home."); },
    });
  };

  return (
    <Disclosure open={open} onOpenChange={setOpen} label="Raise a decision" triggerId="raise-decision">
      <form onSubmit={submit} noValidate className="mt-3 space-y-3">
        <TextField name="question" label="Question" value={form.data.question}
          onChange={v => form.setData("question", v)} error={err("question")} placeholder="When does billing begin?" />
        <TextField name="recommendation" label="Your recommendation" value={form.data.recommendation}
          onChange={v => form.setData("recommendation", v)} error={err("recommendation")} />
        <SelectField name="serviceId" label="Affected project (optional)" value={form.data.serviceId}
          onChange={v => form.setData("serviceId", v)} error={err("serviceId")}
          options={[{ value: "", label: "No specific project" }, ...p.services.map(s => ({ value: s.id, label: s.name }))]} />
        <FormError message={errorOf(form.errors, "form")} />
        <div className="flex gap-2">
          <Button type="submit" className={ui.secondary} aria-disabled={form.processing || undefined}>Record decision</Button>
          <Button className={ui.quiet} onClick={() => { setOpen(false); document.getElementById("raise-decision")?.focus(); }}>Cancel</Button>
        </div>
      </form>
    </Disclosure>
  );
}
