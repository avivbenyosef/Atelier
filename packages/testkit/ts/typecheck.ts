// Compile-time checks only (run via tsc). Not shipped.
import type { StreamEvent } from "../../contracts/ts";
import type { Attention, HomePageProps } from "../../../modules/initiatives/ui/types";
import { homeFixture, homeEmptyFixture, initiativeFixture } from "./fixtures";

// Exhaustive narrowing on the Attention union.
export function attentionHref(a: Attention): string {
  switch (a.kind) {
    case "review_decision": return `/initiatives/${a.initiativeId}#${a.decisionId}`;
    case "resume_initiative": return `/initiatives/${a.initiativeId}`;
    case "create_initiative": return "/initiatives/new";
    default: { const _never: never = a; return _never; }
  }
}

const pages: HomePageProps[] = [homeFixture, homeEmptyFixture];
const ev: StreamEvent = { assignmentId: initiativeFixture.squad[0].assignmentId, connection: "connected", activity: "history" };
export { pages, ev };
