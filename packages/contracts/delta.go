package contracts

import (
	"context"
	"time"
)

// DeltaStatus is page-level Delta availability, independent of initiative state.
type DeltaStatus struct {
	Available bool `json:"available"`
}

// ThreadChoice is a persisted Delta thread offered for manual attachment.
type ThreadChoice struct {
	ID        string     `json:"id"`
	Title     string     `json:"title"`
	UpdatedAt *time.Time `json:"updatedAt"`
}

// ProjectChoice is a name from local thread history, not a global repository ID.
type ProjectChoice struct {
	Name      string   `json:"name"`
	ThreadIDs []string `json:"threadIds"`
}

// Connection is the state of one subscription, never of the initiative.
type Connection string

const (
	ConnectionConnecting   Connection = "connecting"
	ConnectionConnected    Connection = "connected"
	ConnectionDisconnected Connection = "disconnected"
)

// Activity is only as precise as the CLI allows. Replayed history is not live
// work: the UI shows "Connected · includes history" for ActivityHistory and
// must never infer "working" or completion from silence.
type Activity string

const (
	ActivityUnknown Activity = "unknown"
	ActivityHistory Activity = "history"
	ActivityLive    Activity = "live"
)

// StreamEvent is all that leaves the status stream: the assignment and two
// indicators. No transcripts, tool payloads, thread IDs or secrets.
type StreamEvent struct {
	AssignmentID ID         `json:"assignmentId"`
	Connection   Connection `json:"connection"`
	Activity     Activity   `json:"activity"`
}

// Target is a server-resolved subscription: an assignment and its linked thread.
type Target struct {
	AssignmentID ID
	ThreadID     string
}

// Message is the plain-text subset of a completed, visible Delta message.
// Only the separately requested manager view receives these snapshots.
type Message struct {
	Role string `json:"role"`
	Text string `json:"text"`
}

type ConversationReader interface {
	WatchConversation(ctx context.Context, threadID string, publish func([]Message) error) error
}

// Delta is the read-only adapter. F2 implements it over the CLI (modules/delta);
// the demo wires a fixture. It never starts agents or sends prompts.
type Delta interface {
	// ListProjects includes only selectable thread IDs, never archived thread metadata.
	ListProjects(ctx context.Context, choices []ThreadChoice) ([]ProjectChoice, error)
	// ListThreads returns persisted thread choices. ErrDeltaUnavailable when
	// the CLI is missing; manual selection by thread ID still works.
	ListThreads(ctx context.Context) ([]ThreadChoice, error)
	// ResolveLink builds an open-in-Delta URL from a validated thread ID only.
	ResolveLink(ctx context.Context, threadID string) (string, error)
	// Subscribe watches the targets until ctx is cancelled, then closes the
	// channel after reaping subprocesses. Callers only pass server-resolved
	// targets, never browser-supplied arguments.
	Subscribe(ctx context.Context, targets []Target) (<-chan StreamEvent, error)
}
