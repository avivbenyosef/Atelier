// Home's one primary action, derived from the attention the server published.
// Pure so the "one thing" rule is testable. The server owns priority; this only
// words it. Stream events never reach this file.
import { attentionHref } from "../placeholders";
import type { HomeProps } from "../types";

export interface Hero {
  eyebrow: string;
  title: string;
  context: string;
  cta: string;
  href: string;
  /** Decision the hero already shows; the Needs me list leaves it out. */
  decisionId: string | null;
}

export function heroFor(p: Pick<HomeProps, "attention" | "needsMe" | "inProgress" | "delivered">): Hero {
  const a = p.attention;
  const href = attentionHref(a);
  switch (a.kind) {
    case "review_decision": {
      const d = p.needsMe.find(n => n.decisionId === a.decisionId);
      return {
        eyebrow: "Decision waiting",
        title: d?.question ?? "A decision is waiting",
        context: d?.initiativeTitle ?? "",
        cta: "Review decision",
        href,
        decisionId: a.decisionId,
      };
    }
    case "resume_initiative": {
      const i = p.inProgress.find(x => x.id === a.initiativeId);
      return {
        eyebrow: "Pick up where you left off",
        title: i?.title ?? "Your active initiative",
        context: i?.nextAction ? `Next: ${i.nextAction}` : "",
        cta: "Resume initiative",
        href,
        decisionId: null,
      };
    }
    case "create_initiative": {
      const any = p.inProgress.length + p.delivered.length > 0;
      return {
        eyebrow: any ? "Nothing needs you" : "Start here",
        title: any ? "Start the next initiative" : "Create your first initiative",
        context: "Name the outcome, pick the projects it touches and assemble a squad.",
        cta: "Create initiative",
        href,
        decisionId: null,
      };
    }
  }
}
