import { useForm } from "@inertiajs/react";
import { Button } from "@ui-sdk/react/button";
import { useState } from "react";
import { FormError, errorOf, TextField, ui } from "../../../organization/ui/components";
import { actions } from "../routes";
import type { Initiative } from "../types";
import { Disclosure } from "./Disclosure";

/** Edit the checkpoint and next action: the two things to see on return. */
export function ProgressEditor(p: { initiative: Initiative; serverErrors: Record<string, string>; onDone: (notice: string) => void }) {
  const i = p.initiative;
  const [open, setOpen] = useState(false);
  const form = useForm({ checkpoint: i.checkpoint, nextAction: i.nextAction });
  const err = (k: string) => (form.errors as Record<string, string | undefined>)[k] ?? p.serverErrors[k];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    form.submit(actions.updateProgress.method, actions.updateProgress.url(i.id), {
      preserveState: true,
      preserveScroll: true,
      onSuccess: () => { setOpen(false); p.onDone("Checkpoint and next action saved."); },
    });
  };

  return (
    <Disclosure open={open} onOpenChange={setOpen} label="Update checkpoint and next action" triggerId="edit-progress">
      <form onSubmit={submit} noValidate className="mt-3 space-y-3">
        <TextField name="checkpoint" label="Last checkpoint" multiline rows={2} value={form.data.checkpoint}
          onChange={v => form.setData("checkpoint", v)} error={err("checkpoint")} />
        <TextField name="nextAction" label="Next action" value={form.data.nextAction}
          onChange={v => form.setData("nextAction", v)} error={err("nextAction")} />
        <FormError message={errorOf(form.errors, "form")} />
        <div className="flex gap-2">
          <Button type="submit" className={ui.secondary} aria-disabled={form.processing || undefined}>Save</Button>
          <Button className={ui.quiet} onClick={() => { form.reset(); setOpen(false); document.getElementById("edit-progress")?.focus(); }}>Cancel</Button>
        </div>
      </form>
    </Disclosure>
  );
}
