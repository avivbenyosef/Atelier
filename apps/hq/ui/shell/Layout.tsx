import type { ReactNode } from "react";
import type { ShellMode } from "../../../../packages/contracts/ts";
import { paths } from "../../../../modules/initiatives/ui";

/** Page frame: skip link, mode banner, one <main> landmark. Fixture data is
 *  never silent: demo mode says so on every page. */
export function Layout({ mode, children }: { mode: ShellMode; children: ReactNode }) {
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-10 focus:bg-white focus:p-2 focus:text-black">
        Skip to content
      </a>
      <header className="mx-auto flex max-w-3xl items-center justify-between px-6 pt-6">
        <a href={paths.home()} className="text-sm font-semibold uppercase tracking-widest text-emerald-300 focus-visible:outline-2">Engineering HQ</a>
        {mode !== "normal" && <p role="note" data-testid="mode-banner" className="text-xs text-amber-300">{mode === "demo" ? "Demo data · read-only" : "Test mode"}</p>}
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-3xl px-6 py-8">{children}</main>
    </>
  );
}
