import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SharedProps } from "../../../../packages/contracts/ts";
import {
  homeEmptyFixture, homeFixture, initiativeDeltaDownFixture, initiativeFixture, initiativeWithErrorsFixture,
} from "../../../../packages/testkit/ts/fixtures";
import { paths } from "../routes";
import type { HomeProps, InitiativeCreateProps, InitiativeProps } from "../types";
import { InitiativeCreate } from "./Create";
import { Initiative } from "./Focus";
import { Home } from "./Home";
import { screens } from "./index";

const shared: SharedProps = { shell: { mode: "normal" }, errors: {} };
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const fake = /\d+%|online|idle|working|approved/i; // no fake progress, presence or approvals

const home = (p: Partial<HomeProps> = {}) => html(<Home {...homeFixture} {...shared} {...p} />);
const focus = (p: Partial<InitiativeProps> = {}) => html(<Initiative {...initiativeFixture} {...shared} {...p} />);
const create = (p: Partial<InitiativeCreateProps> = {}) =>
  html(<InitiativeCreate {...shared} agents={initiativeFixture.squad.map(m => m.agent)} services={initiativeFixture.services}
    threadChoices={initiativeFixture.threadChoices} roles={["manager", "architect", "engineer"]} delta={{ available: true }} {...p} />);

describe("screens module", () => {
  it("fills all three typed slots", () => {
    expect(Object.keys(screens).sort()).toEqual(["Home", "Initiative", "InitiativeCreate"]);
  });
});

describe("Home", () => {
  it("leads with exactly one primary action, before any list", () => {
    const out = home();
    expect(out.match(/Review decision/g)).toHaveLength(1);
    expect(out).toContain(`href="${paths.decision("init-subscriptions", "dec-billing-start")}"`);
    expect(out.indexOf("Review decision")).toBeLessThan(out.indexOf("Needs me"));
    expect(out.indexOf("Needs me")).toBeLessThan(out.indexOf("In progress"));
    expect(out.indexOf("In progress")).toBeLessThan(out.indexOf("Delivered"));
  });

  it("does not repeat the primary decision in Needs me", () => {
    const out = home();
    expect(out.match(/When does billing begin\?/g)).toHaveLength(1);
    expect(out).toContain("Nothing else is waiting on you.");
  });

  it("lists other open decisions quietly under Needs me", () => {
    const extra = { decisionId: "d2", initiativeId: "init-search", initiativeTitle: "Search relevance", question: "Ship ranking v2?", createdAt: "2026-03-03T09:00:00Z" };
    const out = home({ needsMe: [...homeFixture.needsMe, extra] });
    expect(out).toContain("Ship ranking v2?");
    expect(out).toContain(`href="${paths.decision("init-search", "d2")}"`);
  });

  it("resumes the active initiative when nothing is open", () => {
    const out = home({
      attention: { kind: "resume_initiative", initiativeId: "init-search" },
      needsMe: [],
    });
    expect(out).toContain("Resume initiative");
    expect(out).toContain('href="/initiatives/init-search"');
    expect(out).toContain("Nothing is waiting on you.");
  });

  it("offers Create initiative when empty and keeps empty lists calm", () => {
    const out = home({ ...homeEmptyFixture });
    expect(out).toContain("Create initiative");
    expect(out).toContain("Delta is unavailable");
    expect(out).toContain("No active initiatives.");
    expect(out).toContain("Nothing delivered yet.");
    expect(out).not.toContain("New initiative");
  });

  it("shows no fake status", () => {
    expect(home()).not.toMatch(fake);
    expect(home({ ...homeEmptyFixture })).not.toMatch(fake);
  });
});

describe("Focus", () => {
  it("shows objective, checkpoint, next action, services and squad", () => {
    const out = focus();
    for (const t of ["Team subscriptions", "Let teams buy and manage shared seats.", "Seat model drafted.", "Settle when billing begins.", "Billing", "Web", "Maya", "Ari", "Eli"]) {
      expect(out).toContain(t);
    }
  });

  it("puts the open decision on its own id with an outcome form and the Delta handoff", () => {
    const out = focus();
    expect(out).toContain('id="dec-billing-start"');
    expect(out).toContain("When does billing begin?");
    expect(out).toContain("Record outcome");
    expect(out).toContain("Saving here does not message Delta.");
    expect(out.match(/Open manager in Delta/g)).toHaveLength(1);
    expect(out).toContain('href="delta://thread/thread-manager-1"');
    expect(out.indexOf("Last checkpoint")).toBeLessThan(out.indexOf("Record outcome"));
  });

  it("keeps the linked project and thread visible on the squad", () => {
    const out = focus({ projects: [{ name: "Billing", threadIds: ["thread-manager-1"] }] });
    expect(out).toContain("Billing · Subscriptions manager");
  });

  it("labels the unlinked role and keeps connection wording honest", () => {
    const out = focus();
    expect(out.match(/Not linked to a Delta thread/g)).toHaveLength(1);
    expect(out).toContain("Connecting…");
    expect(out).toContain("Open in Delta");
    expect(out).not.toMatch(fake);
  });

  it("keeps records and hides links when Delta is down", () => {
    const out = focus({ ...initiativeDeltaDownFixture });
    expect(out).toContain("Delta is unavailable");
    expect(out).toContain("Linked · Delta unavailable");
    expect(out).not.toContain("Open in Delta");
    expect(out).not.toContain("Open manager in Delta");
    expect(out).toContain("Opening the manager is paused");
    expect(out).toContain("Seat model drafted.");
  });

  it("explains an unlinked manager instead of showing a dead button", () => {
    const squad = initiativeFixture.squad.map(m => (m.role === "manager" ? { ...m, threadId: null, openUrl: null } : m));
    const out = focus({ squad });
    expect(out).not.toContain("Open manager in Delta");
    expect(out).toContain("Link the manager");
  });

  it("offers manager handoff as the primary action when nothing is open", () => {
    const decisions = initiativeFixture.decisions.filter(d => d.outcome !== null);
    const out = focus({ decisions });
    expect(out).not.toContain("Record outcome");
    expect(out).toContain("Open manager in Delta");
    expect(out).toContain("Mark delivered");
  });

  it("blocks delivery while a decision is open", () => {
    const out = focus();
    expect(out).toContain("Resolve the open decision before marking this delivered.");
    expect(out).not.toContain(">Mark delivered<");
  });

  it("offers explicit deletion only outside the read-only demo", () => {
    expect(focus()).toContain("Delete initiative");
    expect(focus({ shell: { mode: "demo" } })).not.toContain("Delete initiative");
  });

  it("keeps history readable and drops write forms once delivered", () => {
    const initiative = { ...initiativeFixture.initiative, deliveredAt: "2026-03-05T09:00:00Z" };
    const decisions = initiativeFixture.decisions.filter(d => d.outcome !== null);
    const out = focus({ initiative, decisions });
    expect(out).toContain("Delivered");
    expect(out).toContain("Cap seats per team?");
    expect(out).toContain("Outcome: No cap at launch.");
    expect(out).toContain("Delete initiative");
    expect(out).not.toContain("Record outcome");
    expect(out).not.toContain("Raise a decision");
    expect(out).not.toContain("Unlink");
    expect(out).toContain("Open in Delta");
  });

  it("shows page-level field errors on the matching form", () => {
    expect(focus({ ...initiativeWithErrorsFixture })).toContain("Outcome is required");
  });
});

describe("Create", () => {
  it("prefills the editable Feature template from the published roles", () => {
    const out = create();
    for (const r of ["Manager", "Architect", "Engineer"]) expect(out).toContain(`>${r}<`);
    for (const a of ["Maya (manager)", "Ari (architect)", "Eli (engineer)"]) expect(out.match(new RegExp(a.replace(/[()]/g, "\\$&"), "g"))).toHaveLength(1);
    expect(out).toContain("Remove role");
    expect(out.match(/Remove role/g)).toHaveLength(2); // the manager cannot be removed
    expect(out).toContain("Add role");
  });

  it("supports inline agent and service creation without a nested form", () => {
    const out = create();
    expect(out).toContain("Add a project");
    expect(out.match(/Create an agent/g)).toHaveLength(3);
    expect(out.match(/<form/g)).toHaveLength(1);
  });

  it("groups the thread picker for each role, retaining unmapped choices", () => {
    const out = create({ projects: [{ name: "Billing", threadIds: ["thread-manager-1"] }] });
    expect(out.match(/<optgroup label="Billing">/g)).toHaveLength(3);
    expect(out.match(/<optgroup label="No known project">/g)).toHaveLength(3);
  });

  it("makes thread links optional and falls back to typing when Delta is down", () => {
    expect(create()).toContain("No thread yet");
    const down = create({ threadChoices: [], delta: { available: false } });
    expect(down).toContain("Delta thread ID");
    expect(down).toContain("Paste a thread ID, or link one later.");
    expect(down).toContain("Delta is unavailable");
  });

  it("offers Delta projects without duplicating saved names", () => {
    const out = create({ projects: [{ name: "Billing", threadIds: [] }, { name: "Engineering", threadIds: [] }] });
    expect(out.match(/>Billing</g)).toHaveLength(1);
    expect(out).toContain(">Engineering<");
    expect(out).toContain("Search projects");
  });

  it("explains the empty catalog", () => {
    const out = create({ agents: [], services: [] });
    expect(out).toContain("No projects yet.");
    expect(out).toContain("No manager agent yet.");
  });

  it("states that assigning a role starts nothing", () => {
    expect(create()).toContain("Assigning a role never starts an agent");
  });
});
