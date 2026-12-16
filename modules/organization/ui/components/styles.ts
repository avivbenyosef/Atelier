// Shared class tokens for HQ's dark, quiet interface (F3). Tailwind scans
// this file. Contrast: slate-300/400 on the #101316 page is above 4.5:1; the
// focus ring is a scoped rule in modules/initiatives/ui/screens/screens.css.
export const ui = {
  card: "rounded-2xl border border-white/10 bg-white/[0.03] p-5",
  cardAccent: "rounded-2xl border border-emerald-300/40 bg-emerald-300/[0.06] p-5",
  eyebrow: "text-xs font-medium uppercase tracking-widest text-slate-400",
  h1: "text-2xl font-semibold tracking-tight text-slate-50",
  h2: "text-base font-semibold text-slate-100",
  h3: "text-sm font-semibold text-slate-200",
  body: "text-slate-300",
  muted: "text-sm text-slate-400",
  label: "mb-1 block text-sm font-medium text-slate-200",
  hint: "mt-1 text-sm text-slate-400",
  error: "mt-1 text-sm text-rose-300",
  input:
    "block w-full rounded-lg border border-white/20 bg-black/30 px-3 py-2 text-slate-100 placeholder:text-slate-400 aria-invalid:border-rose-400",
  select:
    "block w-full rounded-lg border border-white/20 bg-[#161a1e] px-3 py-2 text-slate-100 aria-invalid:border-rose-400",
  primary:
    "inline-flex min-h-10 cursor-pointer items-center justify-center rounded-lg bg-emerald-300 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-200 aria-disabled:cursor-not-allowed aria-disabled:opacity-60",
  secondary:
    "inline-flex min-h-10 cursor-pointer items-center justify-center rounded-lg border border-white/25 px-4 py-2 text-sm font-medium text-slate-100 hover:bg-white/10 aria-disabled:cursor-not-allowed aria-disabled:opacity-60",
  quiet:
    "inline-flex min-h-8 cursor-pointer items-center rounded-md px-2 py-1 text-sm text-slate-300 underline decoration-white/30 underline-offset-4 hover:text-white aria-disabled:opacity-60",
  link: "text-slate-100 underline decoration-white/30 underline-offset-4 hover:decoration-white",
  radioBox:
    "grid size-5 shrink-0 place-items-center rounded-full border border-white/40 bg-black/30 aria-checked:border-emerald-300",
  checkBox:
    "grid size-5 shrink-0 place-items-center rounded border border-white/40 bg-black/30 aria-checked:border-emerald-300 aria-checked:bg-emerald-300 aria-checked:text-slate-950",
} as const;
