import { useForm } from "@inertiajs/react";
import { Button } from "@ui-sdk/react/button";
import { useRef } from "react";
import { FormError, errorOf, ui } from "../../../organization/ui/components";
import { actions } from "../routes";
import type { Initiative } from "../types";

export function DeleteInitiative({ initiative }: { initiative: Initiative }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useForm({});
  const action = actions.deleteInitiative;

  return (
    <div className="mt-10 border-t border-white/10 pt-4">
      <Button className="cursor-pointer py-2 text-sm text-rose-300 hover:underline"
        onClick={() => dialog.current?.showModal()}>
        Delete initiative
      </Button>
      <dialog ref={dialog} aria-labelledby="delete-title" aria-describedby="delete-description"
        onCancel={e => { if (form.processing) e.preventDefault(); }}
        className="m-auto w-[90vw] max-w-md rounded-2xl border border-white/15 bg-[#161a1e] p-6 text-slate-100 backdrop:bg-black/70">
        <h2 id="delete-title" className="break-words text-lg font-semibold">Delete “{initiative.title}”?</h2>
        <p id="delete-description" className={`${ui.body} my-4`}>
          This permanently deletes the initiative, its decisions, checkpoints and assignments from HQ.
          Your agents, projects and Delta threads stay intact.
        </p>
        <FormError message={errorOf(form.errors, "form")} />
        <div className="flex flex-wrap justify-end gap-3">
          <Button className={ui.secondary} disabled={form.processing} onClick={() => dialog.current?.close()}>
            Cancel
          </Button>
          <Button className="cursor-pointer rounded-lg bg-rose-300 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-rose-200"
            disabled={form.processing}
            onClick={() => form.submit(action.method, action.url(initiative.id), { replace: true, preserveScroll: false })}>
            {form.processing ? "Deleting…" : "Delete permanently"}
          </Button>
        </div>
      </dialog>
    </div>
  );
}
