<p align="center">
  <img src="Assets/icon-preview.png" alt="Atelier app icon" width="160">
</p>

<h1 align="center">Atelier</h1>

Atelier was an **experiment** in creating a more conversational workspace for
[Delta](https://delta.dev/), a multiplayer environment from the makers of Zed for
coding with agents and reviewing what they build. Atelier is a separate interface
on top of it: Delta runs the agents and keeps the conversations, and Atelier talks
to it through the [Delta CLI](https://delta.dev/cli). The idea was to start with a question, work through it with one agent,
and bring in others as the work evolved.

![Atelier’s offline prototype: a team investigates slow checkout and Atlas suggests comparing three fixes](Assets/atelier-prototype.png)

**The live app sends real messages to Delta.** Sending a prompt can start a
billable turn. To explore the design without contacting Delta, use the offline
prototype.

## Build and run

For the live app, you need Node 26, Go 1.27.5+ and a signed-in Delta CLI.
From the repository root, run:

```sh
npm ci
npm run atelier:live
```

Open [Atelier](http://127.0.0.1:7411) and choose a recent thread or
**New conversation**. Leave **No repository** selected for a plain chat,
or choose a local project to work in an isolated checkout.

For the offline prototype, you only need Node. After `npm ci`, run
`npm run atelier` and open [the prototype](http://127.0.0.1:7410).
Replies are scripted and refreshing the page resets the demo.

## Behavior and limits

- Select part of a message and choose **Reply to selection** to quote it.
  Typing `@` links to a thread or agent without notifying anyone or granting access.
- The live app follows one Delta conversation at a time. Its relay sends
  messages as an agent, not as your human account.
- **Stop** ends the current turn for everyone. It can't undo completed edits.
- Persistent agents can start new sessions from a template. Sessions inherit
  the template's sharing, so use separate templates for different audiences.
- Drafts stay in the browser as plain text. Private memory stays in local
  SQLite and isn't automatically included in model prompts. Don't store secrets.

See the [technical guide](GUIDE.md) for agent setup, memory controls,
troubleshooting and the earlier Engineering HQ dashboard.

## Structure

```text
apps/hq/
  atelier/          # Live conversation UI and offline prototype
  atelier.go        # Live app handlers
  internal/app/     # Engineering HQ wiring
modules/
  delta/            # Delta CLI adapter and Atelier message relay
  organization/     # Agents and team roles
  initiatives/      # Assignments and decisions
packages/
  contracts/        # Shared Go and TypeScript types
  testkit/          # Fixtures and fake Delta CLI
```

### Ownership rules

Delta owns the conversation history. Atelier rebuilds the conversation from
Delta when you reopen a thread, without resending messages. The browser owns
unsent drafts, and Atelier's local database stores agent profiles, session
links and private memory.

## Checks

```sh
npm run test:ui -- apps/hq/atelier
npx playwright install chromium --only-shell
npm run test:offline
```

The first command runs the Atelier UI tests. The full offline suite also
checks Go modules, shared contracts, the build and HQ browser workflows.
It doesn't verify live message delivery. See the [live relay checks](MVP.md#what-we-verified).

### Hands-on acceptance test

1. In the live app, open an existing thread and compare its latest reply with Delta.
2. Select a sentence and choose **Reply to selection**. Confirm the draft quotes only that sentence.
3. Switch threads and return. Confirm the draft is still there and nothing was sent.
4. If you're ready to start a billable turn, send the reply once. Check Delta
   for a single copy, then reopen the thread in Atelier to confirm it appears there too.
