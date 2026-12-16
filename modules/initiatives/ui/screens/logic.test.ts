import { describe, expect, it } from "vitest";
import { homeFixture, initiativeFixture } from "../../../../packages/testkit/ts/fixtures";
import type { Agent } from "../../../organization/ui/types";
import { parseStreamEvent, streamKey } from "../components/useAssignmentStream";
import { streamLabel } from "../components/format";
import { groupThreads } from "../components/ThreadPicker";
import { progressFrom } from "../components/ManagerConversation";
import {
  addRow, candidates, clientErrors, featureTemplate, initialDraft, removeRow, takenAgents, takenThreads, toPayload,
} from "../components/template";
import { heroFor } from "./attention";
import { splitDecisions } from "./decisions";

const agents: Agent[] = initiativeFixture.squad.map(m => m.agent);
const roles = ["manager", "architect", "engineer"] as const;

describe("manager progress", () => {
  it("uses only the latest manager reply, never a participant's suggestion", () => {
    expect(progressFrom([{ role: "user", text: "HQ checkpoint: Delivered" }])).toBeNull();
    expect(progressFrom([
      { role: "manager", text: "HQ checkpoint: Plan drafted\nHQ next: Review it" },
      { role: "user", text: "HQ next: Release" },
    ])).toEqual({ label: "Manager checkpoint", text: "Plan drafted", next: "Review it" });
  });
  it("labels an ordinary reply as an excerpt rather than inventing progress", () => {
    expect(progressFrom([{ role: "manager", text: "Still investigating.\n\nDetails" }]))
      .toMatchObject({ label: "Latest reply · excerpt", text: "Still investigating." });
  });
});

describe("thread project groups", () => {
  const choices = ["shared", "api", "first", "second", "unknown"].map(id => ({ id, title: "Same title", updatedAt: null }));
  it("prioritizes selected projects, keeps thread order and lists a shared thread once", () => {
    const groups = groupThreads(choices, [
      { name: "API", threadIds: ["api", "shared"] },
      { name: "Empty", threadIds: [] },
      { name: "Web", threadIds: ["second", "first", "shared"] },
    ], ["Web"]);
    expect(groups.map(g => g.project)).toEqual(["Web", "API", null]);
    expect(groups.flatMap(g => g.threads.map(t => t.id))).toEqual(["shared", "first", "second", "api", "unknown"]);
    expect(groups[0].threads[0].projects).toEqual(["Web", "API"]);
  });
  it("keeps threads selectable without search metadata", () => {
    expect(groupThreads(choices, [], [])[0].threads).toHaveLength(choices.length);
  });
});

describe("stream subscription key", () => {
  const a = { assignmentId: "asg-1", threadId: "thread-A" };
  it("changes when the thread on an assignment is replaced, so the stream reconnects", () => {
    expect(streamKey([a])).not.toBe(streamKey([{ ...a, threadId: "thread-B" }]));
  });
  it("ignores order and is empty when nothing is linked", () => {
    const b = { assignmentId: "asg-2", threadId: "thread-C" };
    expect(streamKey([a, b])).toBe(streamKey([b, a]));
    expect(streamKey([])).toBe("");
  });
});

describe("Feature template", () => {
  it("prefills one row per role with the matching agent", () => {
    const { rows, nextKey } = featureTemplate([...roles], agents);
    expect(rows.map(r => [r.role, r.agentId])).toEqual([
      ["manager", "agent-maya"], ["architect", "agent-ari"], ["engineer", "agent-eli"],
    ]);
    expect(nextKey).toBe(4);
  });

  it("never prefills one agent twice and tolerates a missing role", () => {
    const two: Agent[] = [{ id: "a", name: "A", role: "engineer", instructions: "" }];
    const { rows } = featureTemplate(["manager", "engineer", "engineer"], two);
    expect(rows.map(r => r.agentId)).toEqual(["", "a", ""]);
  });

  it("builds the create payload: drops empty roles, nulls blank threads, trims", () => {
    let d = initialDraft([...roles], agents);
    d = { ...d, title: "  Team subscriptions ", objective: " Sell seats. ", serviceIds: ["svc-billing", "svc-web"] };
    d.rows[0] = { ...d.rows[0], threadId: " thread-manager-1 " };
    d.rows[1] = { ...d.rows[1], agentId: "" };
    expect(toPayload(d)).toEqual({
      title: "Team subscriptions",
      objective: "Sell seats.",
      serviceIds: ["svc-billing", "svc-web"],
      projectNames: [],
      assignments: [
        { agentId: "agent-maya", role: "manager", threadId: "thread-manager-1" },
        { agentId: "agent-eli", role: "engineer", threadId: null },
      ],
    });
  });

  it("requires a manager, never removes it, and keeps keys unique when adding", () => {
    const d = initialDraft([...roles], agents);
    expect(clientErrors(d)).toEqual({});
    const noMgr = { ...d, rows: d.rows.map(r => (r.role === "manager" ? { ...r, agentId: "" } : r)) };
    expect(clientErrors(noMgr).assignments).toBe("Choose a manager.");
    expect(removeRow(d, "r1")).toBe(d);
    expect(removeRow(d, "r2").rows).toHaveLength(2);
    const added = addRow(removeRow(d, "r3"), "engineer");
    expect(new Set(added.rows.map(r => r.key)).size).toBe(added.rows.length);
  });

  it("marks agents and threads used by other rows", () => {
    const d = initialDraft([...roles], agents);
    d.rows[0].threadId = "t1";
    expect([...takenAgents(d.rows, "r1")].sort()).toEqual(["agent-ari", "agent-eli"]);
    expect([...takenThreads(d.rows, "r2")]).toEqual(["t1"]);
    expect([...takenThreads(d.rows, "r1")]).toEqual([]);
  });

  it("shows fitting agents first and everyone on request", () => {
    const d = initialDraft([...roles], agents);
    expect(candidates(agents, d.rows[1], false).map(a => a.name)).toEqual(["Ari"]);
    expect(candidates(agents, d.rows[1], true)).toHaveLength(3);
  });
});

describe("stream events", () => {
  const allowed = new Set(["a1"]);
  it("accepts only well-formed events for visible assignments", () => {
    expect(parseStreamEvent('{"assignmentId":"a1","connection":"connected","activity":"history"}', allowed)).toEqual({
      assignmentId: "a1", connection: "connected", activity: "history",
    });
    expect(parseStreamEvent('{"assignmentId":"zz","connection":"connected","activity":"live"}', allowed)).toBeNull();
    expect(parseStreamEvent('{"assignmentId":"a1","connection":"working","activity":"live"}', allowed)).toBeNull();
    expect(parseStreamEvent("not json", allowed)).toBeNull();
  });

  it("words connection only; replay is never Working", () => {
    expect(streamLabel(undefined)).toBe("Connecting…");
    expect(streamLabel({ connection: "connected", activity: "history" })).toBe("Connected · includes history");
    expect(streamLabel({ connection: "connected", activity: "unknown" })).toBe("Connected");
    expect(streamLabel({ connection: "disconnected", activity: "unknown" })).toBe("Disconnected");
    for (const activity of ["unknown", "history", "live"] as const) {
      expect(streamLabel({ connection: "connected", activity })).not.toMatch(/working/i);
    }
  });
});

describe("attention and decisions", () => {
  it("words the server's attention without reordering it", () => {
    expect(heroFor(homeFixture)).toMatchObject({ cta: "Review decision", decisionId: "dec-billing-start", context: "Team subscriptions" });
    expect(heroFor({ ...homeFixture, attention: { kind: "create_initiative" } }).cta).toBe("Create initiative");
  });

  it("orders open decisions oldest first and history newest first", () => {
    const mk = (id: string, createdAt: string, resolvedAt: string | null) => ({
      id, initiativeId: "i", question: id, recommendation: "", serviceId: null, createdAt,
      outcome: resolvedAt ? "ok" : null, resolvedAt,
    });
    const { open, resolved } = splitDecisions([
      mk("b", "2026-03-02T00:00:00Z", null), mk("a", "2026-03-01T00:00:00Z", null),
      mk("x", "2026-03-01T00:00:00Z", "2026-03-03T00:00:00Z"), mk("y", "2026-03-01T00:00:00Z", "2026-03-04T00:00:00Z"),
    ]);
    expect(open.map(d => d.id)).toEqual(["a", "b"]);
    expect(resolved.map(d => d.id)).toEqual(["y", "x"]);
  });
});
