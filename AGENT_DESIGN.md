# Atelier agent design

**Agents can be personal or organization-wide. Memory belongs to the agent.
Knowledge inherits the privacy of its origin. Skills are explicitly granted.**

This is the target behavior for [Milestone 2](MILESTONE-2.md).

## One identity, many conversations

Any member can create an agent. Within the active organization, personal
agents are visible and usable only by their creator; organization agents
are available to all members. Visibility is fixed at creation. Dex has a
stable identity independent of his display
name, model, current assignment and Delta threads. Renaming Dex preserves
his identity. Creating another agent named Dex does not copy his history.

Configuration sets the role, instructions, preferred runtime and skills.
It cannot override the access rules below. A manager has no privileged
memory access. A profile instruction is not a permissions grant.

## Identity changes require human approval

`AGENT.md` defines the agent's role, responsibilities and working principles.
Atelier keeps the approved version outside the Delta template and out of
the agent's write access. A memory update never changes `AGENT.md`.

An agent can propose a diff in chat. Only the owner of a personal agent,
or any verified member for an organization agent, can approve or decline it.
Approval applies only to the exact
diff and base version reviewed. If either changes, show the updated diff
for fresh approval. Silence, another agent's reply and relay messages do
not count as approval.

Record the approved version, approver and time. New sessions start with
the latest approved identity. Existing sessions keep their version unless
a human explicitly updates them. This never delays skill or permission
revocation.

## Who can use a memory?

Only the owning agent can search or update its memory. For each memory,
record the source conversation, verified originator and permitted audience.
Derive the default from the conversation, not the message wording:

| Origin | Default audience |
| --- | --- |
| Direct message with Dex | The person who spoke privately with Dex |
| Group DM | The original participants who still have access |
| Squad channel | Authorized members of that squad |
| Project channel | Authorized members of that project |
| Organization channel | Members of that organization |

Attaching a repository to a DM does not turn it into a project channel.
Inviting someone later does not retroactively widen a private memory.
An explicit instruction can narrow scope or authorize a specific wider
audience if the speaker has permission to share the information.

Before retrieval, verify the agent, requester and everyone who could read
the answer. If any identity, membership or audience is unclear, withhold the
memory before it reaches the model. A name in a prompt or a relay's sender
ID is not proof of human identity.

For example, Aviv tells Dex a customer detail privately. Dex may recall it
in a later private conversation with Aviv. He must not use it when Angel
asks, when Aviv asks in a squad channel, or when Vera asks on Angel's behalf.
He should not reveal that a private note exists.

## Automatic learning, review and undo

Dex can save or revise a useful lesson without asking first. “Don't remember
this” excludes it from durable memory; the Delta transcript is separate.
Record each change with its time, source, audience and previous version.
People review only changes they are authorized to see, never the entire
memory store just because they can edit a profile.

Undoing an addition removes it from future recall. Undoing an edit restores
the prior version with its original restrictions. Record the reversal and
check for intervening edits rather than silently overwriting newer work.
Undo cannot retract an answer already delivered to a conversation.

## Skills and consultation

Agents can discover, read and invoke only explicitly assigned skills.
Assignment to one agent never grants the skill to another. When Vera needs
Dex's expertise, she asks a question. Dex may return an authorized answer,
ask for clarification or decline. If he is unavailable, the request waits.
There is no fallback to reading his notes or loading his skill.

Markdown is a possible authoring format, not an access boundary. Keep
private content out of shared checkouts, templates, logs and unrestricted
tools. If the runtime cannot enforce a boundary, leave that capability off.
