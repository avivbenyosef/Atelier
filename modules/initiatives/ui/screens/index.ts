// F3's screens, loaded by the shell's glob of modules/*/ui/screens/index.ts.
import type { InitiativesSlots } from "../slots";
import { InitiativeCreate } from "./Create";
import { Initiative } from "./Focus";
import { Home } from "./Home";
import "./screens.css";

export const screens = { Home, Initiative, InitiativeCreate } satisfies Partial<InitiativesSlots>;
