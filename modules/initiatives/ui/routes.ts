// Route names, URL patterns and typed action helpers. Mirrors routes.go;
// TestRoutesMatchTypeScript fails if a name or pattern drifts. Use `paths`
// for links and `actions` for Inertia forms:
//
//   const form = useForm<CreateInitiativeInput>(...)
//   form.submit(actions.createInitiative.method, actions.createInitiative.url())
//
// Action bodies are the input types in ./types (field names key the
// field errors). Success redirects to the page noted; failure redirects back
// with `errors` and the draft intact.
import type { Action, ID } from "../../../packages/contracts/ts";

export const routeNames = {
  home: "home",
  initiativeCreate: "initiatives.create",
  initiativeShow: "initiatives.show",
  initiativeDelete: "initiatives.delete",
  initiativeStore: "initiatives.store",
  progressUpdate: "initiatives.progress",
  deliver: "initiatives.deliver",
  threadLink: "assignments.link",
  threadUnlink: "assignments.unlink",
  decisionStore: "decisions.store",
  decisionResolve: "decisions.resolve",
} as const;

export const patterns = {
  home: "/",
  initiativeCreate: "/initiatives/new",
  initiativeShow: "/initiatives/{initiative}",
  initiativeStore: "/initiatives",
  progressUpdate: "/initiatives/{initiative}/progress",
  deliver: "/initiatives/{initiative}/delivery",
  threadLink: "/initiatives/{initiative}/assignments/{assignment}/thread",
  decisionStore: "/initiatives/{initiative}/decisions",
  decisionResolve: "/initiatives/{initiative}/decisions/{decision}/resolution",
  // SSE, GET only, same-origin. Not an Inertia visit: use EventSource.
  initiativeEvents: "/initiatives/{initiative}/events",
  managerConversation: "/initiatives/{initiative}/manager/conversation",
} as const;

const e = encodeURIComponent;

/** Page URLs (GET, Inertia visits). */
export const paths = {
  home: () => "/",
  initiativeCreate: () => "/initiatives/new",
  initiative: (id: ID) => `/initiatives/${e(id)}`,
  /** Opens the initiative at a decision (the id is the element id to focus). */
  decision: (initiativeId: ID, decisionId: ID) => `/initiatives/${e(initiativeId)}#${e(decisionId)}`,
  /** SSE stream of the initiative's linked assignments. */
  initiativeEvents: (id: ID) => `/initiatives/${e(id)}/events`,
  managerConversation: (id: ID) => `/initiatives/${e(id)}/manager/conversation`,
};

/** Write actions. Body types are noted; IDs in the URL override body IDs. */
export const actions = {
  deleteInitiative: { name: routeNames.initiativeDelete, method: "delete", url: paths.initiative } as Action<[ID]>,
  /** body CreateInitiativeInput -> initiatives.show (new id) */
  createInitiative: { name: routeNames.initiativeStore, method: "post", url: () => "/initiatives" } as Action<[]>,
  /** body UpdateProgressInput (initiativeId from URL) -> initiatives.show */
  updateProgress: { name: routeNames.progressUpdate, method: "patch", url: (i: ID) => `/initiatives/${e(i)}/progress` } as Action<[ID]>,
  /** no body -> initiatives.show. Conflict (form error) while decisions are open. */
  markDelivered: { name: routeNames.deliver, method: "post", url: (i: ID) => `/initiatives/${e(i)}/delivery` } as Action<[ID]>,
  /** body { threadId } (LinkAssignmentInput; IDs from URL) -> initiatives.show */
  linkThread: { name: routeNames.threadLink, method: "put", url: (i: ID, a: ID) => `/initiatives/${e(i)}/assignments/${e(a)}/thread` } as Action<[ID, ID]>,
  /** no body -> initiatives.show */
  unlinkThread: { name: routeNames.threadUnlink, method: "delete", url: (i: ID, a: ID) => `/initiatives/${e(i)}/assignments/${e(a)}/thread` } as Action<[ID, ID]>,
  /** body RaiseDecisionInput (initiativeId from URL) -> initiatives.show */
  raiseDecision: { name: routeNames.decisionStore, method: "post", url: (i: ID) => `/initiatives/${e(i)}/decisions` } as Action<[ID]>,
  /** body { outcome } (ResolveDecisionInput; decisionId from URL). Records in HQ only; never messages Delta. */
  resolveDecision: { name: routeNames.decisionResolve, method: "post", url: (i: ID, d: ID) => `/initiatives/${e(i)}/decisions/${e(d)}/resolution` } as Action<[ID, ID]>,
};
