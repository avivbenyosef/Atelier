# Contracts notes (F0.4)

Shared vocabulary is deliberately small. Domain contracts live with their owners:

| Import | Holds |
| --- | --- |
| `c "engineering.local/packages/contracts"` | `ID`, `FieldErrors`, `Err*`, `FormErrorKey`, `Blank`, `DeltaStatus`, `Delta` + `ThreadChoice`/`StreamEvent`/`Target` |
| `engineering.local/modules/organization` | `Agent`, `Service`, `Role`, `SquadRoles()`, inputs, `Catalog` |
| `engineering.local/modules/initiatives` | `Initiative`, `Assignment`, `Decision`, inputs, `Store`, `BuildHome`, `BuildInitiative`, page props |
| `engineering.local/packages/testkit/fixtures` | deterministic data and doubles (tests/demo only) |

TS mirrors: `packages/contracts/ts`, `modules/organization/ui/types.ts`,
`modules/initiatives/ui/types.ts`, `packages/testkit/ts` (fixtures). Stdlib only for
`contracts`; no new dependencies.

- **Stores** (F1 implements): `organization.Catalog` and `initiatives.Store`. Errors: `ErrNotFound`,
  `ErrConflict`, `ErrInvalid` (`FieldErrors`, keyed by input JSON names). Call `in.Validate()` first,
  then enforce references, duplicate thread links, single resolution and delivery-with-open-decisions
  as `ErrConflict`.
- **Delta** (F2 implements in `modules/delta`): `contracts.Delta` = `ListThreads`, `ResolveLink`,
  `Subscribe(ctx, []Target)`. `ErrDeltaUnavailable` when the CLI is missing. SSE carries only
  `StreamEvent`. `ActivityHistory` = replay; never show "Working" from it.
- **Thread link** lives on `Assignment.ThreadID` (optional). No session type or extension API.
- **Pages**: `initiatives.PageHome`/`PageInitiative`/`PageInitiativeCreate`; `BuildHome` and
  `BuildInitiative` are pure, so handlers only fetch records and call them. `BuildHome` owns
  attention order.
- **Wire**: camelCase; optional values are `null`; lists are never `null`; `Attention` omits unused IDs.
- **Fixtures**: `packages/testkit/ts/fixtures.generated.ts` is generated from Go and typed against the
  modules' `ui/types.ts`.
  - Regenerate: `go test engineering.local/packages/testkit/fixtures -run TestGeneratedTypeScript -update`
  - Check drift: `npm run check:contracts`
- Route names/paths live with their module (`routes.go` + `ui/routes.ts`, one guard test each).
