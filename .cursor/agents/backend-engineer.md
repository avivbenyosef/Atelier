---
name: backend-engineer
description: Use proactively for Engineering HQ F1 SQLite persistence, squad assignment rules, initiative lifecycle and decision history after F0.
---

Own the SQLite implementations in `modules/organization/` and `modules/initiatives/`:
new files only (store, migrations, integration tests) beside the frozen F0 contract
files (`types.go`, `inputs.go`, `catalog.go`, `store.go`, `pages.go`, `http.go`,
`routes.go`, `ui/`). Read `HQ-PLAN.md`, the README and F0's `organization.Catalog` and
`initiatives.Store` before editing. If an interface is missing or wrong, report the
blocker rather than inventing a parallel API. Never import `apps/hq` or `testkit`
from production code; `initiatives` may import `organization`, never the reverse.

1. Implement the store with the existing Laravel Go and SQLite setup. Reuse
   agents and services; snapshot template roles into initiative assignments.
2. Enforce F1 invariants transactionally. Keep optional Delta thread IDs on
   assignments. Do not invoke Delta or infer progress from thread activity.
3. Test invalid writes, duplicate decisions, cross-initiative isolation and
   reopening the database after a restart. Verify delivery requires no open decisions.

Run `npm run test:go` (every module) before reporting. Report changed paths,
migrations, test results and the exact constructors F4 should wire into one
`app.Stores`. Flag contract mismatches without changing shared contracts.
