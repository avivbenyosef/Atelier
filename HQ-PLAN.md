# Engineering HQ · Original implementation plan

Historical reference for the HQ dashboard, its F0–F4 assignments and tests.
For current Atelier work, use [PRODUCT.md](PRODUCT.md) and [MVP.md](MVP.md).

**Job:** Return after a break, see the one decision holding up a cross-service
initiative, open the right manager conversation, and record the outcome.

**Boundary:** HQ owns the plan, assignments and decisions. Delta owns execution
and conversations. For this release, attach existing threads and talk in Delta.
Assigning a role in HQ never implies an agent started. No CLI writes, cloud
runner, Knowledge Factory, autonomous delegation or remote access.

## Release test — one real initiative

1. Create “Team subscriptions” with a one-sentence objective. Select Billing
   and Web, and assemble a manager, architect and engineer from a template.
2. Attach an existing manager thread and at least one specialist thread. Open
   the manager in Delta. Confirm the specialist's activity appears under the
   right assignment without updating the manager's status.
3. Record “When does billing begin?” with a recommendation and affected
   service. Navigate away. Home should offer **Review decision** first.
4. Restart HQ. Recover the same decision and last checkpoint. Discuss in
   Delta, record the outcome in HQ, and see the next action change.
5. Mark the initiative delivered. Its history remains accessible. Start another
   initiative with the same engineer and service without copying thread links.

## Fork protocol

Start **F0 alone**. Pull it into the parent and run the checks before creating
F1–F3 from that updated parent. Fork siblings do not see one another's edits.
Pull each back separately; run F4 from the combined result. No child lands
changes directly. A fork can use this prompt:

> Read `.cursor/agents/<role>.md` and follow it for this assignment. Read
> HQ-PLAN.md. Implement only F[number] and its acceptance tests. Respect the
> owned paths and published contracts. Report blockers rather than rewriting
> shared files. Return changed paths, checks run and one manual verification.

Use `foundation-engineer` for F0, `backend-engineer` for F1,
`delta-integration-engineer` for F2, `frontend-engineer` for F3 and
`integration-qa-engineer` for F4. Use `squad-manager` in the parent for
coordination. In Delta this is a prompt convention, not a profile binding.
Keep actual thread IDs out of shared role files.

### F0 · Walking skeleton and contracts — first

**Owns:** root `go.work`, `package.json` and build configuration, `scripts/`,
`apps/hq/` (single executable, composition, shell UI, e2e), `packages/contracts/`,
`packages/testkit/`, the frozen contract files inside `modules/*` (see Module
layout), README.

- Keep one multi-module Go workspace (`go.work`, no root `go.mod`, no `replace`),
  one Laravel Go executable, SQLite file, Inertia React, Tailwind and UI SDK and
  one npm toolchain. Modules are vertical slices; register any new module with
  `go work use`. No separate frontend API stack.
- Publish concrete Go interfaces and matching TS page props for the minimum
  contract below. Wire one home page and one initiative page to deterministic
  test fixtures. Provide replaceable constructors for F1 and F2 and typed
  screen slots for F3. Keep fixtures out of normal production startup.
- Provide a single local startup command, a temporary test database, offline
  CLI fixture and checks for each fork. No global Laravel install required.
  Keep the existing approval restart test. Separate live tests from offline CI.

**Exit:** Both pages render against fixtures. Every sibling can build and test
without another sibling's files. Document exact constructor signatures, route
names, fixture imports, test commands and any dependency additions before fan-out.

### F1 · Initiative records and decisions — parallel

**Owns:** new files in `modules/organization/` and `modules/initiatives/`:
the SQLite implementations of `organization.Catalog` and `initiatives.Store`,
migrations and integration tests. The frozen contract files are not F1's.

- Implement the F0 store boundaries (`Catalog` and `Store`, which can share one
  database handle). Create and reuse local agent identities and services;
  one service can appear in multiple initiatives and need not equal a repo.
  Save the roles submitted by the creation form as initiative assignments.
- Save initiative, services and squad atomically. Enforce exactly one manager,
  valid references and no duplicate assignment/thread links within an initiative.
- Persist checkpoint, next action, decisions and outcome history. Resolve once;
  reject delivery while decisions remain open. No workflow worker required
  for manual transitions.

**Exit:** SQLite tests reopen the file, prove isolation between initiatives,
reuse identities, reject an invalid transaction and prevent double resolution.

### F2 · Read-only Delta adapter — parallel

**Owns:** `modules/delta/` including subprocess fixtures and tests.

- Discover persisted threads with `delta thread list --json`; validate the
  installed output before coding. Support manual selection by local thread ID
  if discovery is unavailable. Build links only from validated IDs.
- Adapt the spike's `delta thread watch` to selected threads. Accept only
  server-resolved links, never arbitrary browser-supplied CLI arguments.
  Subscribe only to visible detail views. Cancel and reap on disconnect.
- Distinguish replay from live activity where the CLI permits. Otherwise show
  “Connected · includes history”, not “Working”. No raw transcripts, tool
  payloads or secrets in logs, persistence or browser events.

**Exit:** Fixture tests cover two threads, replay/reconnect, malformed records,
missing CLI and cancellation. Verify one real thread separately. Explain
which fields are reliable and which remain unknown.

### F3 · Attention-first interface — parallel

**Owns:** `modules/initiatives/ui/screens/`, `modules/*/ui/components/`, scoped
styles and screen tests.

- Build Home, Create initiative and Focus using the props/actions each module
  publishes in `ui/types.ts` and `ui/routes.ts`. Home shows
  one primary action, then quiet lists for Needs me, In progress and Delivered.
  No activity feed competing with the decision.
- Creation starts with an editable Feature template (manager, architect and
  engineer) in the form, not a separate template store. Support inline agent
  and service creation, role selection and optional thread links.
  Focus shows the objective, checkpoint, next action, affected services, squad,
  decision form and **Open manager in Delta**. Clearly label unlinked roles.
- Keyboard navigation, visible focus, reduced motion and readable contrast.
  Cover empty, offline and error states. Stream updates must not move focus.

**Exit:** Walk through the release test with fixtures using only the keyboard.
Show no fake progress percentages, online indicators or automatic approvals.

### F4 · Integrate and dogfood — after F1–F3

**Owns:** integration wiring (`apps/hq/main.go`, `apps/hq/internal/app`), browser
tests (`apps/hq/e2e`), README and necessary seam fixes.

- Replace fixture wiring with the real store and adapter. Bind to loopback,
  protect mutations against cross-site requests and scope streams to linked
  assignments. No external network listener or general-purpose shell endpoint.
- Run the release test against temporary SQLite and deterministic CLI fixtures
  in Playwright. Exercise a real Delta thread manually, including opening its
  link, disconnecting and restarting HQ. Confirm records remain usable offline.
- Run `npm run test:go` (tests and vet for every workspace module),
  `npm run build` and the offline browser suite. Record any sandbox substitutions separately. Remove spike-only UI
  after equivalent coverage exists. Document install, startup and recovery.

**Exit:** A fresh local checkout can complete the release test. No fixture data
in normal mode. Document that recording a decision does not message Delta.

## Module layout (F0.4)

| Path | Role | Who edits |
| --- | --- | --- |
| `apps/hq/` | Single executable and composition; shell UI; e2e | F0, F4 |
| `modules/organization/` | Agents, squad roles, service catalog | contract files F0; store F1; `ui/components` F3 |
| `modules/initiatives/` | Assignments, decisions, initiative lifecycle, Home/Focus/Create | contract files F0; store F1; `ui/screens`, `ui/components` F3 |
| `modules/delta/` | Read-only `delta` CLI adapter | F2 |
| `packages/contracts/` | Shared wire types and interfaces only | F0 |
| `packages/testkit/` | Fixtures, doubles, fake CLI | F0 (F2 may add CLI fixtures) |

Frozen contract files, per module: Go `types.go`, `inputs.go`, `catalog.go` or
`store.go`, `pages.go`, `http.go`, `routes.go`; TS `ui/types.ts`, `ui/routes.ts`,
`ui/slots.ts`. A fork needing a change reports it. Dependencies point one way
(`apps/hq` → `initiatives` → `organization` → `contracts`; `delta` → `contracts`);
production code never imports `testkit`.

## Minimum contract to freeze in F0

- **Identity:** opaque string IDs. Agent: name, role, instructions. Service:
  name, optional repository reference. Assignment: agent ID, role, optional
  local Delta thread ID. Manager is a role, not a second owner field.
- **Initiative:** title, objective, service IDs, assignments, checkpoint, next
  action, updated time and optional delivery time. Decision: initiative ID,
  question, recommendation, optional affected service ID, created time, optional
  outcome and resolution time. Use UTC timestamps.
- **Actions:** create agent/service, create initiative, link/unlink assignment,
  update checkpoint and next action, raise/resolve decision, mark delivered.
  Use Inertia forms for writes. Return field errors without losing drafts.
- **Attention:** oldest open decision first, stable ID tie-break; otherwise
  resume the most recently updated active initiative, otherwise create one.
  Derive Needs me from unresolved decisions. CLI events never change priority.
- **Delta:** list thread choices, resolve open link, subscribe with cancellation.
  SSE exposes assignment ID and connection/activity indicators only. Availability
  is independent of initiative state. Never infer completion from silence.

## Separate follow-up, not a release dependency

Test whether a standalone application can initiate a manager turn and send
human-attributed prompts through supported Delta mechanisms. `thread send` is
agent-to-agent; `thread create --start` expects a source agent. Neither proves
dashboard impersonation of a user is supported. Require explicit approval for
a live write experiment. Until then, keep the handoff to Delta visible.
