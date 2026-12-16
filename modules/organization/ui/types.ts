// Wire shapes owned by modules/organization. Mirrors types.go.
import type { ID } from "../../../packages/contracts/ts";

export type Role = "manager" | "architect" | "engineer";

export interface Agent { id: ID; name: string; role: Role; instructions: string }
export interface Service { id: ID; name: string; repository: string | null }

// Write payloads (Inertia form bodies). Field names key FieldErrors.
export interface CreateAgentInput { name: string; role: Role; instructions: string }
export interface CreateServiceInput { name: string; repository: string | null }

/** Flash sent by agents.store / services.store (read it from the Inertia
 *  page's `flash`): select the new record in the form without losing drafts. */
export interface Created { kind: "agent" | "service"; id: ID }
export interface PageFlash { created?: Created }
