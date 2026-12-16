// Route names, URL patterns and typed action helpers for inline creation.
// Mirrors http.go; TestRoutesMatchTypeScript fails if a name or pattern drifts.
// Both actions return to the creation form with flash `created`.
import type { Action } from "../../../packages/contracts/ts";

export const routeNames = {
  agentStore: "agents.store",
  serviceStore: "services.store",
} as const;

export const patterns = {
  agentStore: "/agents",
  serviceStore: "/services",
} as const;

export const actions = {
  /** body CreateAgentInput -> initiatives.create with flash {created:{kind:"agent",id}} */
  createAgent: { name: routeNames.agentStore, method: "post", url: () => "/agents" } as Action<[]>,
  /** body CreateServiceInput -> initiatives.create with flash {created:{kind:"service",id}} */
  createService: { name: routeNames.serviceStore, method: "post", url: () => "/services" } as Action<[]>,
};
