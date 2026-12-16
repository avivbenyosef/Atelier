# Atelier

**Between agentic engineering and a software factory: you can pair with one agent and bring in a team when the work calls for it.**

Atelier is a conversation-first workspace for people and AI specialists,
built on Delta. Start with a question in a project you already work on.
Stay in that conversation as you bring in a teammate, ask for an independent
review, or split the work across a squad. You decide when to change how the
team works and what it can do next.

## One conversation first

Open an existing Delta thread or start a new one against a repository.
Write in Atelier, see the agent's answer, and come back tomorrow to ask a
follow-up in the same thread. No manager, task board or copy-and-paste step
should be required. A teammate with access can continue from Delta without
moving the conversation into a second system.

Atelier organizes conversations, drafts, squads and tasks. Delta owns the
thread history, worktrees, permissions, synchronization and agent execution.
The thread is the durable link between the two. Continuing a conversation
doesn't require keeping one model process alive.

## What a good day looks like

You and Angel are investigating checkout latency. In the squad room you ask,
“Why is checkout slow only for returning customers?” Angel talks directly
with the database specialist while you explore the request path with an
engineer. Neither conversation has to go through a manager.

A specialist suggests comparing three fixes against a benchmark. Angel points
out that the benchmark doesn't reproduce the problem. You dismiss the
suggestion and keep working together. **No agents start.**

Once you have a reproducible case, Angel starts a builder and verifier from
the original message. You join the verification discussion. At the end of
the day, you ask Angel in the same chat to check the remaining case. Angel
can read the evidence and continue with the verifier right there.

## Organize around the work

- **Squad — who and why.** Humans and agents working toward one outcome.
  Start with a short description. A template can suggest teammates, but a
  manager, formal specification and fixed hierarchy are not prerequisites.
- **Project — where the code lives.** A squad can work across several Delta
  projects. A project can be relevant to several squads.
- **Conversation — where collaboration happens.** Every squad starts with a
  room. Talk with teammates in the room or open a private 1:1 with an agent.
  Inbox brings together private teammate messages, specialist chats and
  outstanding task questions. Shared questions open their original conversation;
  answering there clears the request for the whole team. A manager coordinates,
  never gates access.
- **Pattern — how to work right now.** Apply a reusable approach to a
  particular question or task, not permanently to a squad. Switch approaches
  without losing the conversation.

The sidebar groups rooms and teammates by squad. A reusable specialist's
identity is distinct from their assignment and conversation in each squad.
Reusing an agent must not carry private context into another room.

## Personal and organization agents

Choose the audience once when creating an agent. **Personal** is the default:
only the signed-in creator can see, configure or use it in the current
organization. **Organization** lets members discover, configure and use
the agent. Neither choice transfers an agent between organizations.
Editing a profile does not grant access to its conversations or memory.

**`AGENT.md` is the soul of the agent.** Dex can learn from experience
automatically, but changing who he is requires explicit human approval.
He can propose a change in chat and explain why. Until a person approves
the exact edit, the current identity stays in effect.

## Agent memory is private

**Only the owning agent can directly access its memory.** A manager,
teammate or delegated agent gets no extra access by sharing a squad, project,
thread or worktree. Shared project documents are separate from agent memory.

If Vera needs something Dex remembers, Vera asks Dex a specific question.
Dex can answer with what the audience is allowed to know, ask for context
or decline. Vera receives the answer, never access to Dex's notes. If Dex
is unavailable, the question waits. There is no direct lookup fallback.

Atelier must enforce ownership independently of prompts. Keep private notes
out of shared checkouts, transcripts and templates. A Markdown filename can
organize memory, but it cannot enforce who can open it.

**Agents can remember automatically. People can review and undo.** Each
memory inherits the audience of the conversation where it was learned. A DM
stays private, a squad channel defaults to that squad, and only explicit
authorization can widen the audience. “Don't remember this” prevents a
durable memory. Review and undo follow the same privacy rules as recall.
See [agent design](AGENT_DESIGN.md) for examples and boundaries.

## Each agent has its own skills

**An agent can discover, read and use only the skills explicitly assigned to
it.** Unassigned skills stay out of its picker, search results, prompts and
tools, including their names, descriptions, instructions and supporting files.
Sharing a squad, repository or worktree grants no skills. Managers and
delegated agents follow the same rule.

If Vera needs a database review that only Dex can perform, she asks Dex
for the review. Dex can share the findings without giving Vera the skill.
Two agents can use the same skill only when each has been granted it.

## Multiplayer by design

Squads support any number of human teammates. Permissions follow room
membership, not a fixed pair of identities. Each person can initiate work,
speak to agents, talk to others and
redirect work within their permissions. Show who is speaking, who can read
the conversation and what is actually running.

**The conversation is the handoff.** Start with your agents. Inviting another
human to the room immediately makes the task shared. Either person can keep
working by replying, with no acceptance step or separate assignment. If one
leaves, the remaining person continues with the same agents and history.
The last human stays until someone else joins. Room access never grants
access to private chats or unsent drafts. Sharing a 1:1 is a separate choice.

## Tasks live in conversations

Start a task from a message, a selected passage or a blank title. Each task
gets a conversation with assigned specialists and the room's human members.
Only the explicitly quoted passage from a private chat is shared. Subtasks
link to their parent but stay visible on the same board.

The board shows the work; the queue orders it. Queuing is not authorization.
A human reviews the scope, dependencies and limits before a run. Pause blocked
tasks without stopping independent work. The run summary should link
back to task conversations and identify what still needs human judgment.
The frontend prototype simulates this flow. It does not schedule or run agents.

## Patterns are optional

An agent may suggest a pattern with a reason, scope and expected participants.
An authorized human can run it, customize it, dismiss it or ignore it. A
suggestion never starts work, blocks a conversation or repeatedly asks for
approval. Humans can also initiate a pattern directly from a message or
command, without waiting for a suggestion. Keep a single agent as a valid
default.

The initial vocabulary comes from [CS Dojo's seven patterns](https://www.youtube.com/watch?v=IA6tr2Vq-3s&t=29s)
and the [companion article](https://g.dev/ai/patterns):

- **Builder + verifier:** have a fresh reviewer check the result against the
  original request, independently of the builder's reasoning.
- **Parallel lanes:** split independent work with explicit boundaries and
  bring the results together. Keep dependent steps sequential.
- **Best of N:** compare isolated attempts using an agreed automated check.
- **Council of models:** collect independent proposals and judge them
  anonymously when no reliable automatic check exists.
- **Specialist reviewers:** give each reviewer a distinct question.

**Verbatim delegation** is the default handoff rule: preserve the human's
original words and attribution, and label additional guidance separately.
**Super team loop** combines council, build/verify and specialist review.
Show the stages and iteration limit before starting. A new pattern or
expanded scope requires a new human choice.

## Keep the workspace quiet

Lead with the conversation and one useful next action. Keep routine activity
out of the way. On return, show what changed, what needs a person and where to
resume. Derive checkpoints from reported work and link to the evidence.
Distinguish a proposal from an accepted decision and a connected thread from
an agent doing work. Never require manual bookkeeping to continue.

## What Send promises

Show the destination and audience before sending. Preserve the person's words.
If an Atelier integration forwards them as an agent, label that explicitly in
Atelier. Never imply Delta authenticated the original author when it only
identified the relay. A delivery receipt is not an answer. If delivery is
uncertain, keep the draft and let the person check the thread before retrying.

The [first release](MVP.md) focuses on sending and continuing one real
conversation. Squads, shared rooms and execution patterns describe the longer
term experience. See the [README](README.md) for what works today.
