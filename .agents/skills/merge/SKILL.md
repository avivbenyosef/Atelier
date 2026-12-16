---
name: merge
description: >-
  Merge the requested Engineering changes into the verified GitHub destination.
  Invoke only when the user explicitly requests merging or landing, not for
  review, preparation, passing checks, or skill installation.
disable-model-invocation: true
metadata:
  delta-action: land
---

# Merge Engineering

An explicit `/merge` is a merge request. Proceed through verification and
publication without asking for the same permission again. Stop for unclear
scope, missing permissions, unsafe changes or unmet requirements.

## Establish the destination and scope

- Inspect `git status --short --branch`, staged and unstaged diffs, untracked
  files, relevant commits and remote identities. Check both fetch and push
  destinations without printing credentials. Expect `origin` to point to
  `avivbenyosef/Engineering` on GitHub, targeting `main`. Never publish to
  `local`. Clarify unexpected destinations or a different default branch.
- Check `gh auth status`, `gh repo view avivbenyosef/Engineering --json isEmpty,defaultBranchRef,viewerPermission`
  and `GIT_TERMINAL_PROMPT=0 git ls-remote --symref origin HEAD 'refs/heads/*'`.
  Verify write access, allowed merge methods, branch protections, applicable
  rulesets, required checks, reviews and queue settings via GitHub. A 404,
  failed query, unborn local branch or missing tracking ref does not prove
  emptiness. Stop if access, destination or applicable rules cannot be verified.
- Recheck contribution instructions, templates and CI on the destination and
  candidate. Satisfy applicable signing, issue, documentation, test and
  submission requirements. For F1–F3 handoffs follow `README.md` (Handoff
  for F1–F3) and `packages/contracts/NOTES.md`: report needed frozen-contract
  changes instead of editing them, and check contracts before and after edits.
- Fetch `origin` if populated. Compare the requested work with `origin/main`;
  if populated but `main` is absent, stop. Isolate the intended changes on a
  dedicated feature branch based on the current target, reusing an existing
  scoped branch when appropriate. Use a separate clean checkout if necessary.
  For unborn local history against a populated remote, apply only reviewed
  changes onto the remote base; never join unrelated histories. Preserve
  unrelated staged, unstaged and untracked work. Never assume an entire
  untracked project is in scope, include secrets, force-push or discard work.
- Stage only reviewed paths or hunks, inspect the staged diff and commit with
  `git commit -m` and a descriptive message when needed. Use noninteractive
  commands, respecting hooks and signing requirements. Integrate updated
  `origin/main` with `git merge --no-edit origin/main` on the scoped branch
  when needed. Resolve conflicts automatically only where intent is clear
  and unrelated work is preserved. Stage reviewed resolutions and complete
  with `git commit --no-edit` for a pending merge. Pause and describe ambiguous
  or unsafe conflicts. Recheck the resulting candidate after every change.

## Verify the exact candidate

- Check whitespace with `git diff --check origin/main...HEAD` or inspect the
  root commit with `git show --check HEAD` for an initial publication. Review
  the final file list and diff. For documentation-only work verify affected
  links and examples; always honor applicable project and remote requirements.
- For code, dependency, build or test changes and the initial project snapshot,
  use Go 1.27.5 or compatible (`go.work`), Node compatible with the locked
  Vite, Vitest and Playwright engines (e.g. Node 26), npm and matching
  Chromium. Use `npm ci` in an isolated checkout if dependencies are missing
  or stale (`package.json`, `package-lock.json`). If browser binaries or
  other prerequisites are missing, arrange approved setup or report the
  blocker; do not silently omit tests.
- From the root run `npm run check:contracts` before edits and
  `npm run test:offline` on the final candidate. The latter repeats the
  contract check, runs workspace Go tests and vet, Vitest, then the pretest
  TypeScript/Vite build and Playwright. Sources: `package.json` scripts
  `check:contracts`, `test:offline`, `test:go`, `test:ui`, `pretest`, `build`,
  `test`; `scripts/go-modules.mjs`, `vitest.config.ts`, `playwright.config.ts`.
  Use the workspace wrapper through these scripts, not root `go test ./...`.
  If blocked, diagnose prerequisites including ports 7391, 7393 and 7394;
  rerun the full suite after correction. Partial runs do not substitute.
  Keep `npm run test:live` opt-in only (`package.json` script `test:live`;
  `README.md` Test commands), with a signed-in CLI and designated thread.
- Ensure checks did not introduce unreviewed changes. Record the verified
  commit. Before merging, confirm **every** required check passed for the
  exact current candidate or required integration revision, and all current
  reviews and other rules are satisfied. Pending, failing, missing, stale or
  unverifiable requirements block merging. Repeat verification after updates.

## Publish, merge and confirm

- **Confirmed empty GitHub repository only:** if the initial snapshot is in
  scope and rules permit direct initialization, create the reviewed root
  commit if needed. Verify it as above and recheck emptiness immediately
  before `git push origin HEAD:refs/heads/main`. Stop if requirements cannot
  be satisfied before publication or the remote has changed. Never use this
  path to bypass a PR requirement.
- **Existing main:** push the scoped branch with `git push -u origin HEAD`
  from the named feature branch. Reuse a matching open PR or use
  `gh pr create --repo avivbenyosef/Engineering --base main --head "$branch" --title "$title" --body "$body"`
  with the actual branch, concise title and template-compliant summary,
  issue references and verification results. Verify PR base and head SHA.
  Monitor `gh pr checks "$pr" --required --watch` and GitHub review status
  against the applicable rules; an empty check list alone proves nothing.
- Once the gates above pass, use
  `gh pr merge "$pr" --squash --match-head-commit "$sha"` for the verified
  head if squash is allowed. Use the repository-required method instead
  when mandated; clarify if multiple alternatives remain and squash is
  unavailable. For a required queue, submit via `gh pr merge "$pr" --match-head-commit "$sha"`
  when eligible, monitor required merge-group checks and wait for actual
  completion. Never use admin overrides or bypass checks.
- Confirm GitHub reports the PR merged into `main` and obtain its resulting
  commit, or use the verified root SHA for initialization. Run
  `git fetch origin main` and `git merge-base --is-ancestor "$result" FETCH_HEAD`
  to confirm the resulting commit is on remote `main`. Report the destination,
  PR if applicable, commit and checks. If blocked before merging, state that
  the changes have not merged and why. If publication may have succeeded but
  confirmation failed, report the uncertainty rather than retrying blindly.
