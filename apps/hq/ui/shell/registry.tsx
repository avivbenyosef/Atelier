import type { ComponentType } from "react";
import { Layout } from "./Layout";
import type { SharedProps } from "../../../../packages/contracts/ts";
import { placeholders } from "../../../../modules/initiatives/ui";
import type { PageSlots, ScreensModule } from "./slots";

// Each module's ui/screens/index.ts(x) is F3's. They are optional: where one is
// absent the glob finds nothing and the module's placeholders stay.
const external = import.meta.glob<ScreensModule>("/modules/*/ui/screens/index.{ts,tsx}", { eager: true });

/** Placeholders overlaid with whatever the modules' ui/screens export. */
export function loadSlots(modules: ScreensModule[] = Object.values(external)): PageSlots {
  return Object.assign({}, placeholders, ...modules.map(m => m.screens ?? {})) as PageSlots;
}

type AnyPage = ComponentType<any>;
const framed = new WeakMap<AnyPage, AnyPage>();

/** One stable wrapper per slot component, so navigating within a page keeps state. */
function withLayout(Slot: AnyPage): AnyPage {
  let Framed = framed.get(Slot);
  if (!Framed) {
    Framed = (props: SharedProps) => (
      <Layout mode={props.shell?.mode ?? "normal"}><Slot {...props} /></Layout>
    );
    framed.set(Slot, Framed);
  }
  return Framed;
}

/** Inertia `resolve`. Unknown component names throw, so a typo fails loudly. */
export function resolvePage(name: string, slots: PageSlots = loadSlots()): AnyPage {
  const slot = (slots as unknown as Record<string, AnyPage | undefined>)[name];
  if (!slot) throw new Error(`Unknown Inertia page component: ${name}`);
  return withLayout(slot);
}
