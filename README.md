# Atelier

**Between agentic engineering and a software factory: you can pair with one agent and bring in a team when the work calls for it.**

Atelier is a conversation-first workspace built on Delta. Read
[PRODUCT.md](PRODUCT.md) for the experience we're designing and
[MVP.md](MVP.md) for the first release: send and continue one real conversation.
Next: [Milestone 2](MILESTONE-2.md) covers persistent agent identities,
[memory privacy and skill assignments](AGENT_DESIGN.md).

## Try Atelier

From the repository root with Node 26, Go 1.27.5+ and a signed-in Delta CLI:

```sh
npm ci
npm run atelier:live
```

Open **http://127.0.0.1:7411**. Choose a recent thread or **New conversation**.
Set `ATELIER_PROJECTS_DIR` to scan a directory other than `~/Projects`.
`HQ_ADDR` can override the loopback address.

- **Create.** Enter a title. Leave **No repository** selected for a plain
  chat or choose a local project for an isolated worktree at its committed HEAD. A first
  message is optional. **Create & send** can start a billable turn.
- **Model and runner.** Search the imported catalog by provider, name or
  `provider/model-id`. You can still use Delta's default or enter a custom
  ID. Delta CLI 0.32.3 has no Personal Runner selector for
  `thread create` or `thread send`. To choose one, create without sending,
  open the thread in Delta and use its runner menu.
- **Mention.** Type `@` or use the `@` button in a first message or reply.
  Search by title, ID or type, then use ↑/↓ and Enter or click to insert.
  Escape dismisses suggestions. Threads and sessions open in Delta; agent
  profiles open in Atelier. Subthread and subagent labels come from the
  current thread tree. Results use the local Delta list, not the organization
  search index. The selected name and link are visible to everyone in the
  destination. A reference does not copy a transcript, notify anyone, grant
  access or start another agent.
- **Reply.** Highlight text within a message and type, or choose **Reply to
  selection**. Escape removes the quote without clearing your draft. The
  selected passage is sent as a Markdown quote, visible to thread participants.
- **Send** or **⌘/Ctrl + Enter** forwards immediately. The message appears
  while sending; the live turn shows **Thinking** or **Writing** as it runs.
  Sending or retrying a reply returns you to the latest messages.
  A failed send restores the draft. The private Atelier relay forwards as an agent, not as
  your human account. Thread participants can see it. A receipt confirms
  delivery, not execution. Check Delta before retrying any uncertain write.
  After delivery, the relay records idle in the background and keeps one
  read-only producer watch warm for two minutes. The next send waits for
  cleanup and rechecks access; no prompts or permissions are cached.
  Atelier stores a random relay producer ID per account and organization in
  SQLite. Delta reuses that binding after a restart, not an arbitrary thread
  named `Atelier`. Pre-upgrade relays have no saved binding.
  Inspect `Server-Timing` on the message POST for workspace, target, relay,
  access and delivery times in milliseconds.
- **Watch and stop.** The selected thread shows recent messages, partial
  replies and limited tool activity from `thread watch`. **Stop…** targets
  the current turn for everyone. Confirming cannot undo completed edits.
- **Diagrams.** Closed `mermaid` fences render on demand in the system color
  scheme. Incomplete blocks stay as code; invalid diagrams retain their source.
- **Resume.** The browser stores plaintext drafts, the last thread, recent
  model choices, recent matched relay message IDs for “You” labels,
  and unfinished creation forms locally per account and
  organization. Don't paste secrets. Clear site data to remove local copies.
  Reopening a thread rebuilds its view from Delta without resending text.

### Try a persistent agent

1. Choose **Agents → New agent**. Select **Personal** (default, only your
   signed-in account within this organization) or **Organization** (members
   using the same Atelier database). Visibility is fixed after creation.
   Give Dex a role and short `AGENT.md`,
   e.g. “Review the evidence first. Ask before changing files.”
2. Choose **New template** or **Use existing**. For the latter, select a
   dedicated, empty top-level Delta thread with no drafts, projects,
   subthreads or previous work.
   Review the identity, then choose **Edit** to make changes or **Approve & save**.
   Atelier checks the CLI's worktree inventory and conversation replay on registration and
   before each fork. These checks cannot detect drafts hidden by Delta;
   verify the composer is empty and don't edit the template during setup.
3. Open **Configure in Delta**. Set the agent and model once, without
   sending any messages. Keep the template private and empty. Once linked,
   it can stay active or archived in Delta. Atelier does not unarchive the
   template to create a session. Delta may restore ancestors when you
   unarchive a session.
4. Click **New session with Dex** to open a draft chat. Optionally pick a
   project, write your first message and expand **View instructions** to review the
   briefing. Atelier shows just your request in chat; the full briefing is
   still visible in Delta. Focus moves to **Follow-up** when the session opens.
   Only **Send** creates the session and starts a real turn. New templates and
   forks are named `Atelier · Dex`
   in Delta; Atelier labels new sessions with the agent name and time so
   a private memory request never becomes a shared picker label. Sessions
   default to native Delta subthreads (`thread fork --subthread`) under the
   template. Atelier verifies the parent and the new empty child before
   attaching a project or sending a prompt. Older top-level chats stay put.
   If Delta rejects the fork, Atelier won't silently create a separate chat.
5. Click Dex to reopen his newest session, or his avatar for **Overview**,
   **Settings** and version history. Approving a new identity applies to
   future sessions only. The original Delta author remains on each reply.
   **Settings → Model** can override the template with a native Delta model.
   Delta only supports `--model` on create, so this starts fresh threads with
   the approved briefing, not the template agent or its configuration. Choose
   **Use template** to resume forking, including for external agents.
6. Click the archive icon beside a session to archive its thread in Delta.
   Choose **Archived sessions → Restore** to reopen it. Archiving preserves
   the session binding, memory history and browser draft. It does not stop
   a running turn or delete work.

**Sharing:** Delta subthreads inherit the template's sharing. Sharing that
tree can expose multiple sessions. Use separate templates if the audience
must differ. Do not put conversation text into a template.

**Unreconciled history:** If Delta refuses to fork the template, expand
**Replace template** in the session composer. Confirm **Create and link blank
template**, then open the new root in Delta and select the agent and model
without sending a message. Return to Atelier, confirm configuration and send
the preserved draft. This keeps the same agent, memory, approved version and
old sessions. The old template stays reserved and its sharing is unchanged.

**Personal agent limits:** Atelier requires local-only templates and fresh forks.
Once bound, a session can also be read and written after syncing if Delta
confirms private visibility and ownership. A private thread can still have
invitees, and the CLI cannot prove otherwise. Atelier checks the fork before
attaching a checkout and checks the destination again before sending.
Sharing or inviting people later can expose earlier messages, including the
briefing. Atelier cannot revoke history or prevent changes inside Delta.
Organization visibility does not publish Delta threads or grant template access.

Profiles, approved Markdown versions and session bindings are stored in the
local `HQ_DB` SQLite file under the active Delta organization. They do not
sync across machines. The local app records approvals against the signed-in
account; it cannot authenticate a person separately from other processes on
the machine. The briefing is visible conversation text, not a system prompt
or security boundary. Do not put secrets or private memories in it.
If agent setup fails after a thread is created, use **Check created thread in Delta**
in the error footer before retrying.
For an empty template fork, **Use existing session and send** rechecks the
parent, child, access and project before linking it. It won't fork again.
Delta's closed `created` and `forked-from` markers are not chat messages.
Atelier never automatically deletes partial threads or retries delivery.

### Try private memory

1. Start a new local session and say `Remember that I prefer short summaries`.
2. In another new local session with the same agent, ask `What do you remember?`
3. Open the avatar → **Memory settings and history** to pause, review or undo.
   `Forget my response preference` removes that lesson from future recall,
   not the audit history. Undo cannot retract earlier messages.

These explicit requests are answered by Atelier. Saved lessons stay in the
local SQLite database; they are not injected into the model, the Delta
transcript, or `@` suggestions. They are specific to an agent, account and
organization, even for organization agents. Learning and recall require a
verified local-only session created by that account after the memory upgrade.
Synced, shared and older sessions can still chat but cannot use memory.

Clear standalone preferences like `I prefer short summaries` and conventions
like `Our convention is small commits` are ordinary messages sent to Delta.
After confirmed delivery they can update the corresponding lesson. Include
`Don't remember this` to skip learning. Quotes, mentions, code and transcript
replay don't teach the agent. Don't put secrets in messages or lessons.

**Refresh models.** The CLI's `factory models` command is for service
accounts, not the desktop picker. Ask a Delta agent to refresh Atelier's
catalog: use `delta_settings` with `op: models` and include the
`/model_picker/hidden_models` array as `hidden_models` alongside `providers`.
Pipe that JSON to `npm run atelier:models`, then reload the page. The
import stores only IDs, display names and provider labels in the ignored
`apps/hq/.atelier-models/` directory for the active account and organization.
This is a snapshot, not a live availability check.

**Other Agents.** Import external choices separately with the same command:
pass `{"agents":[...]}` containing the `agent`, `agent_name`, `model` and
`name` entries from Delta's `list_subagent_models` for the requested agent.
Omitting `providers` or `agents` preserves that part of the snapshot.
`thread create --model` selects provider models, not external agents.
For Claude Agent in **New conversation**, Atelier creates an empty thread and keeps the first prompt
as a local draft. Open that thread in Delta, select **Other Agents → Claude
Agent** and the desired model, then confirm in Atelier to enable sending.

For the **offline design prototype** run `npm run atelier` with Node alone
after `npm ci`. Open **http://127.0.0.1:7410**. Try a private conversation, quote a passage
to create a task, or switch perspectives to see what a teammate can see.
This React prototype uses in-memory data, scripted replies and simulated
task runs. Refreshing resets it. It doesn't connect to Delta.

Outside a bound agent session, click an agent's avatar for display settings.
Nickname and color are display preferences, not changes to Delta. The live
app remembers them per thread and author label in this browser; the offline
prototype resets on reload. Agent memory is not connected.

## What works today

Three entry points demonstrate different parts of the product:

- **Atelier live** (`apps/hq/atelier/Live.tsx`, `apps/hq/atelier.go`) connects
  one conversation at a time to Delta. It creates threads, not repositories.
- **Atelier prototype** (`apps/hq/atelier/App.tsx`) is the interaction prototype. Its
  `store.ts` and `tasks.ts` simulate conversations and work.
- **Engineering HQ** (`apps/hq`) is the earlier initiative dashboard. It
  persists local records in SQLite and can read real Delta threads through
  `modules/delta`. It does not send prompts. Its required manager and manual
  thread links are specific to HQ.

See [the relay evidence](MVP.md#what-we-verified) for what has been tested
against real Delta rather than fixtures.

## Repository layout

HQ uses one Go executable (Laravel Go, Inertia React, Tailwind, UI SDK) and
one SQLite file. `go.work` joins the modules; there is no root `go.mod`,
`replace` directive or separate frontend API. No global Laravel install or
external database is needed.

| Directory | Module path | Owns | Depends on |
| --- | --- | --- | --- |
| `apps/hq/` | `engineering.local/apps/hq` | The one executable: `main.go`, composition (`internal/app`), demo wiring (`internal/demo`), shell UI (`ui/shell`), Inertia root view, e2e specs | all modules, `testkit` (demo and tests only) |
| `modules/organization/` | `engineering.local/modules/organization` | Agents, squad roles, service catalog; `Catalog` boundary, inline create handlers, `ui/` | `contracts` |
| `modules/initiatives/` | `engineering.local/modules/initiatives` | Initiatives, assignments, decisions; `Store` boundary, attention and page logic, Home/Initiative/Create handlers, SSE, `ui/` | `organization`, `contracts` |
| `modules/delta/` | `engineering.local/modules/delta` | Read-only `delta` CLI adapter and separate experimental Atelier relay | `contracts` (tests: `testkit/clifixture`) |
| `packages/contracts/` | `engineering.local/packages/contracts` | Shared vocabulary only: `ID`, errors, `FieldErrors`, `Delta` interface and wire types; `ts/` mirror | none |
| `packages/testkit/` | `engineering.local/packages/testkit` | Deterministic fixtures and store/Delta doubles (`fixtures/`), the fake `delta` CLI (`clifixture/`), generated TS fixtures (`ts/`) | `organization`, `initiatives`, `contracts` |

Dependencies point one way: `apps/hq` → `initiatives` → `organization` → `contracts`;
`delta` and the domain modules never import each other or `testkit` in production
code. A guard test (`TestProductionPackagesDoNotImportTestkit`) enforces it, and
`scripts/go-modules.mjs` fails if a `go.mod` exists that `go.work` does not list.
Cross-module wiring happens only in `apps/hq/internal/app`.

Module `go.mod` files list only external requirements; sibling modules resolve
through `go.work`. Add a module with `go work use ./path`. `go mod tidy` cannot run
per module (siblings are not published), so keep each `go.mod`'s external
requirements by hand.

One npm toolchain lives at the repo root (`package.json`, Vite, Vitest, tsc,
Playwright). Feature UI sits with its module under `modules/<name>/ui/`; the
shell loads every `modules/*/ui/screens/index.ts(x)` by glob.

## Run Engineering HQ

Requires Go 1.27.5+ and the Node dependencies above. Run either command
from the repository root. A signed-in Delta CLI enables the live reader.

```sh
npm run build && (cd apps/hq && go run .)    # normal mode: http://127.0.0.1:7381
npm run demo                                  # explicit demo mode: http://127.0.0.1:7390
```

**Normal mode** uses the real SQLite stores
(`initiatives.OpenSQLite`) and the read-only `delta` CLI adapter (`delta.New`);
it never touches fixtures. The binary serves `./dist`, so run it from `apps/hq`.

- **Data.** `HQ_DB` is the SQLite file. Default: `engineering-hq/hq.sqlite` in
  your user config directory (macOS `~/Library/Application Support`, Linux
  `~/.config`), created private (0700) and kept across restarts and rebuilds. To
  start clean, stop HQ and delete that file (and its `-wal`/`-shm` siblings).
- **Address.** `HQ_ADDR` (default `127.0.0.1:7381`) must be loopback; anything
  else refuses to start. Requests with a non-loopback `Host` header are refused.
  There is no other listener and no shell endpoint.
- **Projects.** Create initiative combines saved projects with repository names
  from `delta thread search --local -n all`. This is thread history, not a
  complete project registry. Exact names are grouped; use distinct manual names
  for same-named repositories. Related threads sort first. Selected names are
  saved with the initiative, using existing `services` records for compatibility.
  You can also add a local project manually without Delta.
- **Delta.** HQ also runs `delta thread list --json` (3 s per discovery command)
  and `delta thread watch <id>` for threads
  linked on the initiative page you are looking at. If the CLI is missing,
  signed out or slow, every record stays usable, links and activity are hidden,
  and thread IDs can be pasted by hand (validated: 1–128 of `A-Za-z0-9_-`, not
  starting with `-`). Browsers never choose CLI arguments.
- **Manager conversation (normal mode).** On an initiative with a linked manager,
  choose **Show conversation** to read up to 12 recent completed user and
  agent messages (16 KiB per message) over a separate same-origin stream.
  The whole linked thread may predate this initiative. Close the panel to stop
  watching. No transcript is stored in SQLite. Tool calls and thoughts are excluded.
  **Prepare manager briefing** creates an editable draft with the objective,
  manager instructions, assignments, notes and decisions. Review it before copying,
  especially for shared threads. Paste and send in Delta: the CLI has no user-send
  operation for an existing thread. Lines starting `HQ checkpoint:` and `HQ next:`
  in the latest manager reply supply a live progress summary while the panel is
  open. Otherwise HQ labels the first paragraph as an excerpt. Neither changes
  saved notes, decisions or assignments.
- **Activity stream.** Only `{assignmentId, connection, activity}` over the
  default SSE channel. Thread pickers receive IDs and titles, including unlinked choices.
  "Connected · includes history" is
  not "working"; silence never means done.
- **Writes** are Inertia forms protected by the framework's CSRF token (a POST
  without it is refused with 403). The event streams answer same-origin
  requests only. **Recording a decision outcome records it in HQ; it does not
  message Delta.** Open the manager with **Open manager in Delta** and talk there.
- **Recovery.** Stop HQ with Ctrl-C (it closes the database and kills its
  `delta watch` children). After a crash or reboot just start it again; SQLite
  recovers its WAL. If port 7381 is taken, set `HQ_ADDR`. After `npm run build`
  reload the page: assets are served `no-store`, so no stale UI.
- **Demo** (`HQ_MODE=demo`) is explicit, offline and read-only: deterministic
  fixtures, banner "Demo data · read-only", throwaway `HQ_DB` (ignored).
  `HQ_DEMO_DELTA=down` simulates a missing CLI.

## Test commands

For the Atelier prototype alone, run `npm run test:ui -- apps/hq/atelier`.
For HQ browser tests, install Chromium once with
`npx playwright install chromium --only-shell`.

Go commands cover **every** workspace module through `scripts/go-modules.mjs`
(plain `./...` only reaches one module). Run it directly for anything else:
`node scripts/go-modules.mjs test|vet|build|list [flags]`.

| Command | What | Needs Delta? |
| --- | --- | --- |
| `npm run check:contracts` | Go tests for `packages/*`, organization, initiatives and app wiring (route/TS drift, fixture drift) + `tsc -p packages/testkit/ts/tsconfig.json` | no |
| `npm run test:go` | `go test -count=1` and `go vet` over all six modules (includes the approval restart test and normal-mode wiring tests) | no |
| `npm run test:ui` | vitest on `{apps,modules,packages}/**/*.test.ts(x)` | no |
| `npm run build` | `tsc --noEmit` + vite build to `apps/hq/dist/` | no |
| `npm test` | builds, then Playwright projects (`apps/hq/e2e`): `demo` (7391; keyboard journey on fixtures), `demo-delta-down` (7393), `release` (7394; normal mode, temporary real SQLite, fake CLI, HQ restarted three times) | no |
| `npm run test:offline` | all of the above, in order | no |
| `npm run test:live` | read-only `TestLiveDesignatedThread` against the real CLI | **yes, opt-in** |

`npm run test:live` needs a signed-in Delta CLI and `DELTA_CURRENT_THREAD_ID`
(the one designated thread; nothing else is ever opened). It runs
`thread list --json` and `thread watch` and logs counts and indicators only.
It sends nothing and is never part of offline CI. Offline browser tests put the
CLI fixture first on `PATH`. Sandbox note: if unpacking `go-humanize`'s `.envrc`
is blocked, run `go mod download github.com/dustin/go-humanize@v1.1.0` in a normal terminal.

The `release` project covers the [original HQ workflow](HQ-PLAN.md), not
Atelier message delivery: create "Team subscriptions"
inline on an empty database, link manager and specialist threads, raise a
decision, restart HQ, record the outcome, restart with no `delta` on `PATH`,
validate a manual thread ID, deliver, restart again, and start a second
initiative that reuses the engineer and service without copying thread links.

### Offline CLI fixture

`packages/testkit/clifixture` is a fake `delta` (`bin/delta`, POSIX sh, synthetic
data, deterministic). Supports only `delta thread list --json` (two threads, the
installed CLI's field names) and `delta thread watch <id>` (JSONL: `ready`, then
`FIXTURE_ITEMS` items, default 2, then stays open until killed;
`FIXTURE_WATCH_EXIT=1` drops after the items). Anything else exits 2. Every item
carries `clifixture.Canary`, which must never reach a browser, log or database.

```go
import "engineering.local/packages/testkit/clifixture"

clifixture.Install(t) // fixture `delta` first on PATH for this test
```

It is a fixture, not validation of the installed CLI's output.
Tests only; production code must not import it.

## Handoff for F1–F3

Historical reference for the [Engineering HQ plan](HQ-PLAN.md) and its
`.cursor/agents` roles. These assignments do not govern the Atelier MVP.

Details: `packages/contracts/NOTES.md`. Run `npm run check:contracts` before and
after any change. Siblings touch disjoint directories and need none of each
other's files. Files marked *frozen* are F0's published contract: report a needed
change instead of editing them.

**Constructors** (`apps/hq/internal/app/app.go`). The app depends only on the
module boundaries:

```go
type Stores struct {
    Organization organization.Catalog // modules/organization/catalog.go
    Initiatives  initiatives.Store    // modules/initiatives/store.go
    Closer       io.Closer            // optional: the shared database handle
}
type StoreConstructor func(ctx context.Context, cfg app.Config) (app.Stores, error)
type DeltaConstructor func(ctx context.Context, cfg app.Config) (contracts.Delta, error)
type Constructors struct{ Store StoreConstructor; Delta DeltaConstructor }
func New(ctx context.Context, cfg app.Config, ctors app.Constructors) (*app.Server, error)
```

`Stores.Closer` and a Delta result that implements `io.Closer` are closed by
`Server.Close`. `cfg.DatabasePath` is `HQ_DB` (empty = constructor's own default).
`apps/hq/main.go` holds `var normal`, the real wiring (SQLite stores + Delta adapter); demo wiring
is `apps/hq/internal/demo.Constructors(unavailableDelta bool)`, used only for
`HQ_MODE=demo`. Fixtures: `packages/testkit/fixtures` (`NewStore()` serves both
boundaries, `fixtures.Delta{Unavailable: bool}`), tests and demo only.

- **F1** adds the SQLite implementations as new files in `modules/organization/`
  (`Catalog`) and `modules/initiatives/` (`Store`), with migrations and integration
  tests, e.g. `NewStore(ctx, path string) (*Store, error)`. Both can share one
  database handle; `apps/hq/main.go` wraps them as the `StoreConstructor`. `initiatives.Store` must
  reject unknown agent or service IDs (`ErrNotFound`). Test with
  `node scripts/go-modules.mjs test` or `go test engineering.local/modules/initiatives/...`
  on a `t.TempDir()` file. Frozen: `types.go`, `inputs.go`, `catalog.go`, `store.go`,
  `pages.go`, `http.go`, `routes.go`, `ui/types.ts`, `ui/routes.ts`. Do not edit `main.go`.
- **F2** adds the `contracts.Delta` implementation to `modules/delta/`
  (`ListThreads`, `ResolveLink`, `Subscribe(ctx, []Target)`); `ErrDeltaUnavailable`
  when the CLI is missing. Test with `go test engineering.local/modules/delta/...`
  and `clifixture.Install(t)`. The adapter depends only on shared contracts
  and the Go standard library.
- **F3** fills `modules/initiatives/ui/screens/` and `.../ui/components/` (and
  `modules/organization/ui/components/` for inline agent/service creation), and
  tests with `npm run test:ui`, `npm run build`.

**Routes.** Go constants live with the owning module and each module's test keeps
its `ui/routes.ts` equal; the shell has no routes of its own (the spike monitor is removed). Writes are Inertia forms; field names are the input
JSON names. Success redirects to the page shown; failure redirects back with field
errors and the draft.

| Name | Module | Method + path | Then |
| --- | --- | --- | --- |
| `home` | initiatives | GET `/` | Home |
| `initiatives.create` | initiatives | GET `/initiatives/new` | InitiativeCreate |
| `initiatives.show` | initiatives | GET `/initiatives/{initiative}` | Initiative |
| `initiatives.delete` | initiatives | DELETE `/initiatives/{initiative}` | Home; removes local history and assignments, not agents, projects or Delta threads |
| `initiatives.store` | initiatives | POST `/initiatives` | show |
| `initiatives.progress` | initiatives | PATCH `/initiatives/{initiative}/progress` | show |
| `initiatives.deliver` | initiatives | POST `/initiatives/{initiative}/delivery` | show |
| `assignments.link` / `.unlink` | initiatives | PUT / DELETE `/initiatives/{initiative}/assignments/{assignment}/thread` | show |
| `decisions.store` | initiatives | POST `/initiatives/{initiative}/decisions` | show |
| `decisions.resolve` | initiatives | POST `/initiatives/{initiative}/decisions/{decision}/resolution` | show |
| `agents.store` / `services.store` | organization | POST `/agents`, `/services` | create, flash `created` |

SSE (plain GET, same-origin only, use `EventSource`, only on the visible
Initiative page): `/initiatives/{initiative}/events`, served by
`initiatives.Module.EventsHandler`. Messages are `{assignmentId, connection, activity}`
only. Resolving a decision records it in HQ; it never messages Delta.

**TypeScript.** Each module's `ui/` exports its own types and routes:
`import { paths, actions } from "../routes"` (initiatives, from `ui/screens`) and
`import { actions as orgActions } from "../../../organization/ui"`. Shared wire types:
`packages/contracts/ts`. Use `form.submit(actions.resolveDecision.method, actions.resolveDecision.url(i, d))`.
Fixtures (screen tests only): `import { homeFixture, homeEmptyFixture,
initiativeFixture, initiativeDeltaDownFixture, initiativeWithErrorsFixture } from
"../../../../packages/testkit/ts/fixtures"`, generated from Go
(`go test engineering.local/packages/testkit/fixtures -run TestGeneratedTypeScript -update`).

**Screen slots.** `modules/initiatives/ui/slots.ts` defines `InitiativesSlots`: `Home`,
`Initiative`, `InitiativeCreate`, receiving `HomeProps`, `InitiativeProps`,
`InitiativeCreateProps` (page props plus `SharedProps`). F3 creates one file,
`modules/initiatives/ui/screens/index.ts`:

```ts
import type { InitiativesSlots } from "../slots"
export const screens = { Home, Initiative, InitiativeCreate } satisfies Partial<InitiativesSlots>
```

The shell loads it (and any other `modules/*/ui/screens/index.ts`) with no edit and
keeps the module's placeholder for any slot left out. Slots render inside the
shell layout; do not add a second `<main>`.

**Feature template.** Create's `roles` prop (`organization.SquadRoles()`: `manager`,
`architect`, `engineer`) is the editable Feature template, prefilled on the client
for the MVP. There is no new Store method; F1's "seed one editable template" means
these defaults. Roles are copied into assignments by `CreateInitiativeInput`.

## Dependencies

No new Go or npm dependencies were added for F0.3, F0.4 or F4. The fixture CLI is a
shell script, the demo launcher and module runner are plain Node
(`scripts/demo.mjs`, `scripts/go-modules.mjs`).
