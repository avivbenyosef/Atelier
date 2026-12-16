import type { InitiativesSlots } from "../../../../modules/initiatives/ui";

/** Every typed page slot, composed from the modules that own pages. A module
 *  fills its slots from modules/<name>/ui/screens/index.ts; see that module's
 *  slots.ts. */
export type PageSlots = InitiativesSlots;

export interface ScreensModule { screens?: Partial<PageSlots> }
