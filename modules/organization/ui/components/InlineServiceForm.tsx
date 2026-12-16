// Inline service creation; same contract as InlineAgentForm (services.store).
import { useForm } from "@inertiajs/react";
import { Button } from "@ui-sdk/react/button";
import { actions } from "../routes";
import type { Created, PageFlash } from "../types";
import { FormError, TextField, errorOf } from "./fields";
import { panelKeys } from "./InlineAgentForm";
import { ui } from "./styles";

interface Draft { name: string; repository: string }

interface Props {
  onCreated: (created: Created) => void;
  onCancel: () => void;
}

export function InlineServiceForm({ onCreated, onCancel }: Props) {
  const form = useForm<Draft>({ name: "", repository: "" });

  const submit = () => {
    // CreateServiceInput.repository is optional: blank becomes null.
    form.transform(d => ({ name: d.name, repository: d.repository.trim() === "" ? null : d.repository.trim() }));
    form.submit(actions.createService.method, actions.createService.url(), {
      preserveState: true,
      preserveScroll: true,
      onSuccess: page => {
        const created = (page.flash as PageFlash | undefined)?.created;
        form.reset();
        if (created?.kind === "service") onCreated(created);
      },
    });
  };

  return (
    <div
      role="group"
      aria-label="New project"
      onKeyDown={panelKeys(submit, onCancel)}
      className="mt-3 space-y-3 rounded-xl border border-white/10 bg-black/20 p-4"
    >
      <TextField name="name" label="Project name" value={form.data.name}
        onChange={v => form.setData("name", v)} error={form.errors.name} />
      <TextField name="repository" label="Repository (optional)" value={form.data.repository}
        onChange={v => form.setData("repository", v)} error={form.errors.repository}
        hint="This project is saved in HQ only." />
      <FormError message={errorOf(form.errors, "form")} />
      <div className="flex gap-2">
        <Button className={ui.secondary} onClick={submit} aria-disabled={form.processing || undefined}>
          Save project
        </Button>
        <Button className={ui.quiet} onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
