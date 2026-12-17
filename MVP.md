# Atelier MVP · One real conversation

**Done means I can send a prompt from Atelier, get a real Delta agent's
answer, and ask a follow-up in the same thread after the agent goes idle.**
I don't have to open Delta to trigger either turn.

Start with one person, one local repository and one agent. No squad setup
or manager assignment. The wider [product vision](PRODUCT.md) builds on this
interaction. The [original Engineering HQ plan](HQ-PLAN.md) describes the
existing dashboard, not this release.

## What we verified

The Atelier agent is a small program that forwards a person's
request unchanged. It doesn't use an LLM to interpret, rewrite or route it.

What we know from Delta CLI 0.32.3:

- **Tested:** `thread create`, `worktree create` and `worktree attach`
  produced an empty thread with its own repository worktree. From a running
  Delta agent, `thread send` woke that thread (`answering` / `started_turn`).
  `thread show --format prose` returned the requested one-line agent reply.
  It did not include the incoming agent-to-agent message as a user prompt.
- **Documented:** [`thread send`](https://delta.dev/docs/cli/get-started#send-a-message-between-agents)
  sends as another thread's agent. The desktop app checks for a running
  sender. [`thread append`](https://delta.dev/docs/cli/build-a-plugin#send-conversation-updates)
  records an external producer's activity; recording a prompt doesn't run it.
- **Tested in Atelier:** an external producer forwarded two prompts to an
  existing Claude Agent conversation. `thread watch` showed both
  `cross_agent_message` requests from the same producer and two contextual
  replies. Delta credited the relay, not the person typing.
- **Still to verify live:** the combined create-and-send flow, the updated
  relay name and stopping a turn. An answer doesn't prove which runner
  executed it or that the same model process stayed alive.

Delta CLI 0.33.0: a disposable, empty root with a native `--subthread`
accepted one synthetic Atelier relay prompt, started a turn and returned
the expected reply. Both stayed local-only; the root transcript stayed empty.
A separate copied template failed with unreconciled history. This test did
not verify Claude Agent inheritance or guarantee that every runner starts.

**Live Atelier follow-up (Delta 0.33.0):** A later Remy session inherited
the root’s `created` events for earlier siblings. After checking those IDs
against the Delta tree, the new-session composer created a direct child,
delivered a synthetic prompt and displayed the expected reply. Reloading
preserved the session and reply. This verifies the browser-to-relay path,
not the identity of the underlying model.

## Connect the pieces we have

- **Conversation UI:** reuse `apps/hq/atelier` navigation, composer, drafts,
  Markdown and replies. Keep scripted responses and simulated tasks in the
  prototype only. Start with one existing thread before adding creation.
- **Local bridge:** use the existing Go application and `modules/delta`.
  Keep discovery and subscriptions read-only. Put sending and thread setup
  behind separate, narrowly scoped operations. Resolve authorized targets
  server-side; never accept arbitrary CLI arguments from the browser.
- **Conversation history:** bind each live conversation to a Delta thread ID.
  The HQ manager preview drops IDs and author metadata and limits history.
  Use a dedicated view that preserves message identity and origin, reconciles
  reconnects without duplicates, and excludes private tool data. Delta stays
  authoritative; SQLite can hold Atelier metadata, not a second transcript.
- **Delivery:** distinguish pending, accepted, failed and unknown delivery
  from agent activity. Don't retry ambiguous sends automatically. Show the
  actual sender and only report a runner or active turn when confirmed.
  Respect Delta's access checks and surface any required handoff.

## Release test

1. Pick a repository at its current HEAD in Atelier. Create an empty thread with
   an isolated worktree. Confirm the original checkout is unchanged.
2. Send one prompt. See exactly one request and a real answer in Atelier.
   Open the same thread in Delta to verify the exchange and attribution.
3. Close and reopen Atelier. Select that existing thread without pasting
   its ID. After the agent is idle, ask a context-dependent follow-up.
   Verify the answer appears in that thread, not a replacement.
4. Simulate a missing CLI, rejected send and lost receipt. Keep unsent text,
   show the correct state and avoid duplicate turns. Reconnect without
   replaying history as new work.
5. Start a disposable turn, observe streaming text and tool status, then
   explicitly stop it. Verify the destination is idle in Delta.

Use fixtures for routine tests. Keep [offline checks](README.md#test-commands)
independent of live Delta accounts. Live writes require separate approval;
`npm run test:live` is read-only and cannot certify this release.

## Later

[Milestone 2](MILESTONE-2.md) defines the isolation checks required before
enabling persistent memory and agent-specific skills. These are planned
capabilities, not guarantees of the current relay.

Shared squad rooms, multi-agent patterns, queue execution, runner selection
and in-app permission handling come after this loop works. Don't build a
replacement agent runtime, synchronization service or always-on relay model
to make the first demo work.
