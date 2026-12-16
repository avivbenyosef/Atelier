import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SharedProps } from "../../../../packages/contracts/ts";
import {
  homeEmptyFixture, homeFixture, initiativeDeltaDownFixture, initiativeFixture,
} from "../../../../packages/testkit/ts/fixtures";
import { paths, type InitiativeCreateProps } from "../../../../modules/initiatives/ui";
import { loadSlots, resolvePage, type PageSlots } from "./index";

const shared = (mode: SharedProps["shell"]["mode"] = "demo"): SharedProps => ({ shell: { mode }, errors: {} });

function render(name: string, props: object, slots?: PageSlots) {
  const Page = resolvePage(name, slots);
  return renderToStaticMarkup(<Page {...props} />);
}

describe("Home slot", () => {
  it("offers Review decision first when a decision is open", () => {
    const html = render("Home", { ...homeFixture, ...shared() });
    const first = html.indexOf("Review decision");
    expect(first).toBeGreaterThan(-1);
    expect(first).toBeLessThan(html.indexOf("Needs me"));
    expect(html).toContain(`href="${paths.decision("init-subscriptions", "dec-billing-start")}"`);
    expect(html).toContain("When does billing begin?");
  });

  it("offers Create initiative when empty, and says Delta is unavailable", () => {
    const html = render("Home", { ...homeEmptyFixture, ...shared("normal") });
    expect(html).toContain("Create initiative");
    expect(html).toContain("Delta is unavailable");
    expect(html).not.toContain("mode-banner");
  });

  it("labels fixture data on every page in demo mode", () => {
    expect(render("Home", { ...homeFixture, ...shared("demo") })).toContain("Demo data · read-only");
  });
});

describe("Initiative slot", () => {
  it("labels an unlinked role and links a linked one", () => {
    const html = render("Initiative", { ...initiativeFixture, ...shared() });
    expect(html).toContain("Not linked to a Delta thread");
    expect(html).toContain("Open in Delta");
    expect(html).toContain("Settle when billing begins.");
    expect(html).not.toMatch(/\d+%|online|idle/i); // no fake progress or presence
  });

  it("keeps the record visible and hides links when Delta is down", () => {
    const html = render("Initiative", { ...initiativeDeltaDownFixture, ...shared() });
    expect(html).toContain("Delta is unavailable");
    expect(html).toContain("Linked · Delta unavailable");
    expect(html).not.toContain("Open in Delta");
    expect(html).toContain("Seat model drafted.");
  });
});

describe("InitiativeCreate slot", () => {
  it("receives agent and service choices from page props", () => {
    const props: InitiativeCreateProps = {
      ...shared(),
      agents: initiativeFixture.squad.map(m => m.agent),
      services: initiativeFixture.services,
      threadChoices: initiativeFixture.threadChoices,
      roles: ["manager", "architect", "engineer"],
      delta: { available: true },
    };
    const html = render("InitiativeCreate", props);
    expect(html).toContain("Create initiative");
    expect(html).toContain("Maya (manager)");
    expect(html).toContain("Billing");
  });
});

describe("slot registry", () => {
  const Custom = () => <p>custom home</p>;

  it("lets ui/screens replace one slot and keeps placeholders for the rest", () => {
    const slots = loadSlots([{ screens: { Home: Custom } }]);
    expect(render("Home", { ...homeFixture, ...shared() }, slots)).toContain("custom home");
    expect(render("Initiative", { ...initiativeFixture, ...shared() }, slots)).toContain("placeholder:Initiative");
  });

  it("wraps a slot in the layout once, with one main landmark", () => {
    const html = render("Home", { ...homeFixture, ...shared() }, loadSlots([{ screens: { Home: Custom } }]));
    expect(html.match(/<main /g)).toHaveLength(1);
    expect(html).toContain('href="#main"');
  });

  it("keeps one wrapper per slot so navigation does not remount", () => {
    expect(resolvePage("Home")).toBe(resolvePage("Home"));
  });

  it("fails loudly on an unknown component (the spike monitor is gone)", () => {
    expect(() => resolvePage("Nope")).toThrow(/Unknown Inertia page/);
    expect(() => resolvePage("Monitor")).toThrow(/Unknown Inertia page/);
  });
});
