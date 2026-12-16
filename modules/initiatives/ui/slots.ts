import type { ComponentType } from "react";
import type { HomeProps, InitiativeCreateProps, InitiativeProps } from "./types";

/** The typed page slots this module fills. The screens (F3) export them from
 *  ui/screens/index.ts:
 *
 *   import type { InitiativesSlots } from "../slots";
 *   export const screens = { Home, Initiative, InitiativeCreate } satisfies Partial<InitiativesSlots>;
 *
 * The app shell loads every modules/*\/ui/screens/index.ts(x) with no edit and
 * keeps this module's placeholder for any slot left out. Keys are Inertia
 * component names. A slot receives its page props plus SharedProps; it renders
 * inside the shell layout (banner, landmark), so it must not add a second <main>.
 */
export interface InitiativesSlots {
  Home: ComponentType<HomeProps>;
  Initiative: ComponentType<InitiativeProps>;
  InitiativeCreate: ComponentType<InitiativeCreateProps>;
}

export interface ScreensModule { screens?: Partial<InitiativesSlots> }
