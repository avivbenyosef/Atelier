// Inline agent creation inside the initiative form. It posts to agents.store;
// the server redirects back to the creation page with flash `created`, and
// preserveState keeps the parent's draft. Rendered inside the parent <form>,
// so it never uses a nested <form>: Enter submits this panel, not the parent.
import { useForm } from "@inertiajs/react";
import { Button } from "@ui-sdk/react/button";
import type { KeyboardEvent } from "react";
import { actions } from "../routes";
import type { Created, CreateAgentInput, PageFlash, Role } from "../types";
import { FormError, TextField, errorOf } from "./fields";
import { ui } from "./styles";

/** Enter in a single-line field saves this panel (never the parent form);
 *  Escape closes it. Textareas keep Enter for new lines. */
export function panelKeys(submit: () => void, cancel: () => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      cancel();
    }
  };
}

interface Props {
  role: Role;
  onCreated: (created: Created) => void;
  onCancel: () => void;
}

export function InlineAgentForm({ role, onCreated, onCancel }: Props) {
  const form = useForm<CreateAgentInput>({ name: "", role, instructions: "" });

  const submit = () => {
    form.transform(d => ({ ...d, role }));
    form.submit(actions.createAgent.method, actions.createAgent.url(), {
      preserveState: true,
      preserveScroll: true,
      onSuccess: page => {
        const created = (page.flash as PageFlash | undefined)?.created;
        form.reset();
        if (created?.kind === "agent") onCreated(created);
      },
    });
  };

  return (
    <div
      role="group"
      aria-label={`New ${role} agent`}
      onKeyDown={panelKeys(submit, onCancel)}
      className="mt-3 space-y-3 rounded-xl border border-white/10 bg-black/20 p-4"
    >
      <TextField name="name" label="Agent name" value={form.data.name}
        onChange={v => form.setData("name", v)} error={form.errors.name} />
      <TextField name="instructions" label="Instructions (optional)" multiline rows={2}
        value={form.data.instructions} onChange={v => form.setData("instructions", v)}
        error={form.errors.instructions} hint={`Saved as a ${role}. Your form stays as it is.`} />
      <FormError message={errorOf(form.errors, "form") ?? errorOf(form.errors, "role")} />
      <div className="flex gap-2">
        <Button className={ui.secondary} onClick={submit} aria-disabled={form.processing || undefined}>
          Save agent
        </Button>
        <Button className={ui.quiet} onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
