// Wire shapes owned by modules/initiatives: the Home, Initiative and
// InitiativeCreate page props and the writes. Mirrors types.go and pages.go.
// packages/testkit/ts/fixtures.generated.ts is produced from Go and typed
// against this file, so `npm run check:contracts` fails if the two drift.
import type { DeltaStatus, FieldErrors, ID, SharedProps, ThreadChoice } from "../../../packages/contracts/ts";
import type { Agent, Role, Service } from "../../organization/ui/types";

export interface Assignment { id: ID; agentId: ID; role: Role; threadId: string | null }
export interface Initiative {
  id: ID; title: string; objective: string;
  serviceIds: ID[]; assignments: Assignment[];
  checkpoint: string; nextAction: string;
  updatedAt: string; deliveredAt: string | null;
}
export interface Decision {
  id: ID; initiativeId: ID; question: string; recommendation: string;
  serviceId: ID | null; createdAt: string;
  outcome: string | null; resolvedAt: string | null;
}

export type Attention =
  | { kind: "review_decision"; initiativeId: ID; decisionId: ID }
  | { kind: "resume_initiative"; initiativeId: ID }
  | { kind: "create_initiative" };

export interface NeedsMeItem {
  decisionId: ID; initiativeId: ID; initiativeTitle: string;
  question: string; createdAt: string;
}
export interface InitiativeSummary {
  id: ID; title: string; nextAction: string;
  updatedAt: string; deliveredAt: string | null; openDecisions: number;
}

export interface HomePageProps {
  attention: Attention;
  needsMe: NeedsMeItem[];
  inProgress: InitiativeSummary[];
  delivered: InitiativeSummary[];
  delta: DeltaStatus;
}

export interface SquadMember {
  assignmentId: ID; role: Role; agent: Agent;
  threadId: string | null;
  openUrl: string | null; // null = role not linked to a Delta thread
}
export interface ProjectChoice { name: string; threadIds: string[] }

export interface InitiativePageProps {
  projects?: ProjectChoice[];
  initiative: Initiative;
  services: Service[];
  squad: SquadMember[];
  decisions: Decision[];
  threadChoices: ThreadChoice[];
  delta: DeltaStatus;
  errors: FieldErrors; // failed-write field errors; keep the user's draft
}

/** Create-initiative page. This is how the form gets its choices: the page
 *  carries them, there is no separate API. See pages.go. */
export interface InitiativeCreatePageProps {
  projects?: ProjectChoice[];
  /** Every local identity; each has a default role. */
  agents: Agent[];
  services: Service[];
  /** Empty when Delta is unavailable: fall back to typing a thread ID. */
  threadChoices: ThreadChoice[];
  /** Selectable roles, manager first. Exactly one manager per initiative. */
  roles: Role[];
  delta: DeltaStatus;
}

// Inertia component names.
export const PAGE_HOME = "Home";
export const PAGE_INITIATIVE = "Initiative";
export const PAGE_INITIATIVE_CREATE = "InitiativeCreate";

/** Props each slot component receives: its page props plus shared props. */
export type HomeProps = HomePageProps & SharedProps;
export type InitiativeProps = InitiativePageProps & SharedProps;
export type InitiativeCreateProps = InitiativeCreatePageProps & SharedProps;

// Write payloads (Inertia form bodies). Field names key FieldErrors.
export interface AssignmentInput { agentId: ID; role: Role; threadId: string | null }
export interface CreateInitiativeInput {
  projectNames: string[];
  title: string; objective: string; serviceIds: ID[]; assignments: AssignmentInput[];
}
export interface LinkAssignmentInput { initiativeId: ID; assignmentId: ID; threadId: string }
export interface UnlinkAssignmentInput { initiativeId: ID; assignmentId: ID }
export interface UpdateProgressInput { initiativeId: ID; checkpoint: string; nextAction: string }
export interface RaiseDecisionInput {
  initiativeId: ID; question: string; recommendation: string; serviceId: ID | null;
}
export interface ResolveDecisionInput { decisionId: ID; outcome: string }
