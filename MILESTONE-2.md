# Milestone 2 · Persistent agent identities

**Goal:** reuse Dex across independent Delta conversations without carrying
private information or unassigned skills into another context.

[Agent design](AGENT_DESIGN.md) defines the rules. Members can create
personal or organization agents in the current organization. Only the
creator can configure a personal agent. Local sessions now support private
lessons, history and undo. Shared-audience learning remains planned.

## A. Verify feasibility before building management screens

**Offline experiment:** `apps/hq/atelier/lessonPolicy.test.ts` exercises
two simulated identities, audience checks, consultation, skill flags and
undo. This fixture is independent of chat. The user confirmed that a manual
fork retained Claude Agent and its model. Automated provisioning across
repositories, runtime isolation and sender verification still require live
checks. [Private memory](README.md#try-private-memory) is handled by Atelier,
not injected into Delta. Skill provisioning is disabled.

Use synthetic data and offline fixtures first. Live experiments need
explicit approval, disposable threads and non-sensitive repositories.
Record each result as verified, unsupported or unknown for the tested runtime.

1. **Identity and runtime.** Configure an empty, projectless Claude Agent
   template. Fork two native subthreads, attach different worktrees and
   check the effective agent and model on first reply. Verify no history,
   files or subsequent edits cross between them or alter the template's
   conversation. Subthreads share the root's audience, not a privacy boundary.
   If inheritance fails, keep the explicit Delta handoff.
2. **Isolation.** Give Dex one unique memory and one skill. In the same
   worktree, Vera must not discover their names, read, search, modify or
   invoke them, even through shell access, known paths or runtime skill
   discovery. Check whether a profile edit can bypass this boundary.
3. **Audience.** Trace a DM, a squad conversation and a forwarded question.
   Identify which trusted source establishes agent identity, human sender,
   membership and all recipients. The current account/organization key
   scopes browser state; it does not prove a message's audience.

**Decision:** enable only capabilities with demonstrated isolation. If an
agent can reach another's storage or the audience cannot be verified,
keep protected recall and automatic writes disabled. Don't substitute
prompt instructions for enforcement.

## B. Bind a profile to independent conversations

Extend the existing organization catalog with both visibility levels and
runtime preferences. Bind Delta thread IDs to stable agent IDs. Keep model
selection distinct from external agent handoff. Verify that two members can
edit the same organization agent, neither can see the other’s personal
agents, another organization cannot access either, and a restart preserves
the bindings. Verify changes across devices before claiming shared profiles;
local SQLite alone does not synchronize them.

**Identity approval test:** Have Dex propose a change to `AGENT.md`. Verify
that a direct write, self-approval, a declined proposal and a stale approval
all leave the current version unchanged. Approve a fresh diff as a verified
organization member. Check the history, start a new session with the new
version and confirm the original session still uses the old one.

## C. Assign skills

Give Vera a skill Dex already uses, then revoke it from Vera. Verify Dex
retains it, Vera loses discovery and execution access, and consultation
doesn't grant it back. Test fresh and already-open conversations.

## D. Learn and undo

Save a lesson automatically in a DM and recall it in a new authorized DM.
Check that a squad cannot retrieve it or see its history. Test explicit
sharing, “don't remember this”, membership removal, undoing an addition
and an edit, and conflicting edits. Repeat after restart.

## E. Ask another agent

Have Vera ask Dex for help. Verify the answer respects the original
requester and destination audience. Refusals and timeouts disclose nothing.
Bound follow-up requests so a question cannot trigger an endless exchange.

**Release check:** repeat the scenario with two humans, two agents and
two projects. Demonstrate continuity, isolation and recovery without
manual copying of private notes or skill files.
