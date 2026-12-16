import { describe, expect, it } from "vitest";
import { actions, attentionHref, paths } from "./index";

describe("routes", () => {
  it("maps every attention kind to a page", () => {
    expect(attentionHref({ kind: "create_initiative" })).toBe("/initiatives/new");
    expect(attentionHref({ kind: "resume_initiative", initiativeId: "a b" })).toBe("/initiatives/a%20b");
    expect(attentionHref({ kind: "review_decision", initiativeId: "i", decisionId: "d" })).toBe("/initiatives/i#d");
  });

  it("builds action URLs with methods the server registers", () => {
    expect(actions.resolveDecision.method).toBe("post");
    expect(actions.resolveDecision.url("i", "d")).toBe("/initiatives/i/decisions/d/resolution");
    expect(actions.linkThread.url("i", "a")).toBe("/initiatives/i/assignments/a/thread");
    expect(actions.unlinkThread.method).toBe("delete");
    expect(actions.updateProgress.method).toBe("patch");
    expect(paths.initiativeEvents("i")).toBe("/initiatives/i/events");
  });
});
