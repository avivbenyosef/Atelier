// Wire vocabulary every module shares. Mirrors packages/contracts (Go). Domain
// types live with their owners: modules/organization/ui and modules/initiatives/ui.
// Timestamps are UTC RFC 3339.

export type ID = string;
/** Keys field errors by input JSON name. Also the Inertia `errors` shape. */
export type FieldErrors = Record<string, string>;

/** Form-level error key for failures that belong to no single field
 *  (conflicts, read-only demo data). Matches contracts.FormErrorKey. */
export const FORM_ERROR_KEY = "form";

export interface ThreadChoice { id: string; title: string; updatedAt: string | null }
export type Connection = "connecting" | "connected" | "disconnected";
// "history" means replayed history: show "Connected · includes history", never "Working".
export type Activity = "unknown" | "history" | "live";
// SSE payload. Nothing else leaves the server.
export interface StreamEvent { assignmentId: ID; connection: Connection; activity: Activity }

export interface DeltaStatus { available: boolean }

export type ShellMode = "normal" | "demo" | "test";

/** Present on every Inertia page. `errors` is the failed-write field errors
 *  of the previous request (shared by the Inertia middleware); keep drafts. */
export interface SharedProps {
  shell: { mode: ShellMode };
  errors: FieldErrors;
}

/** A write route: Inertia `form.submit(action.method, action.url(...))`. */
export type Method = "post" | "put" | "patch" | "delete";
export interface Action<A extends unknown[]> { name: string; method: Method; url: (...args: A) => string }
