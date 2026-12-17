package organization

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"strings"
	"time"

	c "engineering.local/packages/contracts"
)

const agentMemorySchema = `
CREATE TABLE IF NOT EXISTS atelier_session_creators (
	org TEXT NOT NULL,
	thread_id TEXT NOT NULL,
	creator_scope TEXT NOT NULL,
	PRIMARY KEY (org, thread_id),
	FOREIGN KEY (org, thread_id) REFERENCES atelier_agent_sessions (org, thread_id)
) STRICT;

CREATE TABLE IF NOT EXISTS atelier_memory_paused (
	org TEXT NOT NULL,
	agent_id TEXT NOT NULL,
	actor_scope TEXT NOT NULL,
	PRIMARY KEY (org, agent_id, actor_scope),
	FOREIGN KEY (org, agent_id) REFERENCES atelier_agents (org, id)
) STRICT;

-- The verified source actor also defines the entire permitted audience.
-- There is no shared-audience, alternate-originator, or scope-widening input.
CREATE TABLE IF NOT EXISTS atelier_memory_changes (
	seq INTEGER PRIMARY KEY,
	id TEXT NOT NULL UNIQUE,
	org TEXT NOT NULL,
	agent_id TEXT NOT NULL,
	actor_scope TEXT NOT NULL,
	source_thread TEXT NOT NULL,
	slot TEXT NOT NULL,
	before_text TEXT NOT NULL,
	after_text TEXT NOT NULL,
	kind TEXT NOT NULL CHECK (kind IN ('learned', 'remembered', 'forgotten', 'undone')),
	changed_at TEXT NOT NULL,
	FOREIGN KEY (org, agent_id) REFERENCES atelier_agents (org, id),
	FOREIGN KEY (org, source_thread) REFERENCES atelier_agent_sessions (org, thread_id)
) STRICT;

CREATE INDEX IF NOT EXISTS atelier_memory_changes_by_scope
	ON atelier_memory_changes (org, agent_id, actor_scope, seq DESC);
CREATE INDEX IF NOT EXISTS atelier_memory_changes_by_slot
	ON atelier_memory_changes (org, agent_id, actor_scope, slot, seq DESC);
`

// PinnedAgent resolves the approved identity for an existing accessible session.
// An old unclaimed binding can still send chat, but never participates in memory.
func (r *AgentRegistry) PinnedAgent(ctx context.Context, org, actor, thread string) (Profile, bool, error) {
	profiles, err := queryAgentProfiles(ctx, r.db, agentProfileSelect+`
		JOIN atelier_agent_sessions s ON s.org = a.org AND s.agent_id = a.id AND s.version = v.version
		WHERE s.org = ? AND s.thread_id = ? AND (a.owner_scope IS NULL OR a.owner_scope = ?)`, org, thread, actor)
	if err != nil {
		return Profile{}, false, err
	}
	if len(profiles) != 1 {
		return Profile{}, false, c.ErrNotFound
	}
	claimed, err := memorySessionOwner(ctx, r.db, org, actor, profiles[0].ID, thread)
	return profiles[0], claimed, err
}

type rowQueryer interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func memorySessionOwner(ctx context.Context, q rowQueryer, org, actor, agent, thread string) (bool, error) {
	var allowed bool
	err := q.QueryRowContext(ctx, `SELECT EXISTS (
		SELECT 1 FROM atelier_session_creators o
		JOIN atelier_agent_sessions s ON s.org = o.org AND s.thread_id = o.thread_id
		JOIN atelier_agents a ON a.org = s.org AND a.id = s.agent_id
		WHERE o.org = ? AND o.creator_scope = ? AND s.agent_id = ? AND o.thread_id = ?
		AND (a.owner_scope IS NULL OR a.owner_scope = o.creator_scope)
	)`, org, actor, agent, thread).Scan(&allowed)
	return allowed, err
}

func memoryProfile(ctx context.Context, q rowQueryer, org, actor, agent string) (paused bool, err error) {
	if org == "" || actor == "" || agent == "" {
		return false, c.ErrNotFound
	}
	err = q.QueryRowContext(ctx, `SELECT EXISTS (
		SELECT 1 FROM atelier_memory_paused p WHERE p.org = a.org AND p.agent_id = a.id AND p.actor_scope = ?
	) FROM atelier_agents a WHERE a.org = ? AND a.id = ? AND (a.owner_scope IS NULL OR a.owner_scope = ?)`,
		actor, org, agent, actor).Scan(&paused)
	if errors.Is(err, sql.ErrNoRows) {
		err = c.ErrNotFound
	}
	return paused, err
}

type MemoryChange struct {
	ID           string `json:"id"`
	SourceThread string `json:"sourceThread"`
	Slot         string `json:"slot"`
	Before       string `json:"before"`
	After        string `json:"after"`
	Kind         string `json:"kind"`
	ChangedAt    string `json:"changedAt"`
	CanUndo      bool   `json:"canUndo"`
}

type MemoryState struct {
	Paused  bool           `json:"paused"`
	Changes []MemoryChange `json:"changes"`
}

const memorySelect = `SELECT m.id, m.source_thread, m.slot, m.before_text, m.after_text, m.kind, m.changed_at,
	m.kind != 'undone' AND m.seq = (SELECT max(n.seq) FROM atelier_memory_changes n
		WHERE n.org = m.org AND n.agent_id = m.agent_id AND n.actor_scope = m.actor_scope AND n.slot = m.slot)
	FROM atelier_memory_changes m WHERE m.org = ? AND m.agent_id = ? AND m.actor_scope = ?`

func scanMemory(row interface{ Scan(...any) error }, change *MemoryChange) error {
	return row.Scan(&change.ID, &change.SourceThread, &change.Slot, &change.Before, &change.After,
		&change.Kind, &change.ChangedAt, &change.CanUndo)
}

func (r *AgentRegistry) MemoryHistory(ctx context.Context, org, actor, agent string) (MemoryState, error) {
	state := MemoryState{Changes: []MemoryChange{}}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return state, err
	}
	defer tx.Rollback()
	if state.Paused, err = memoryProfile(ctx, tx, org, actor, agent); err != nil {
		return state, err
	}
	rows, err := tx.QueryContext(ctx, memorySelect+` ORDER BY m.seq DESC LIMIT 100`, org, agent, actor)
	if err != nil {
		return state, err
	}
	defer rows.Close()
	for rows.Next() {
		var change MemoryChange
		if err := scanMemory(rows, &change); err != nil {
			return state, err
		}
		state.Changes = append(state.Changes, change)
	}
	return state, rows.Err()
}

func (r *AgentRegistry) SetMemoryPaused(ctx context.Context, org, actor, agent string, paused bool) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := memoryProfile(ctx, tx, org, actor, agent); err != nil {
		return err
	}
	if paused {
		_, err = tx.ExecContext(ctx, `INSERT INTO atelier_memory_paused VALUES (?, ?, ?) ON CONFLICT DO NOTHING`, org, agent, actor)
	} else {
		_, err = tx.ExecContext(ctx, `DELETE FROM atelier_memory_paused WHERE org = ? AND agent_id = ? AND actor_scope = ?`, org, agent, actor)
	}
	if err != nil {
		return err
	}
	return tx.Commit()
}

var (
	ErrMemoryPaused = errors.New("memory is paused")
	ErrMemoryFull   = errors.New("too many active lessons")
)

// UseMemory requires the caller to verify owner-only Delta access immediately
// beforehand. It rechecks the stable binding and does not accept a wider audience.
// slot is blank only for an explicit recall. A forget action matches either
// the slot or the exact text of a currently active memory.
func (r *AgentRegistry) UseMemory(ctx context.Context, org, actor, agent, thread, kind, slot, text string) ([]string, bool, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, false, err
	}
	defer tx.Rollback()
	allowed, err := memorySessionOwner(ctx, tx, org, actor, agent, thread)
	if err != nil {
		return nil, false, err
	}
	if !allowed {
		return nil, false, c.ErrNotFound
	}
	paused, err := memoryProfile(ctx, tx, org, actor, agent)
	if err != nil {
		return nil, false, err
	}
	if paused && kind != "forgotten" {
		return nil, false, ErrMemoryPaused
	}
	switch kind {
	case "recall":
		rows, err := tx.QueryContext(ctx, memorySelect+memoryActive+` ORDER BY m.seq DESC`, org, agent, actor)
		if err != nil {
			return nil, false, err
		}
		defer rows.Close()
		lessons := []string{}
		for rows.Next() {
			var change MemoryChange
			if err := scanMemory(rows, &change); err != nil {
				return nil, false, err
			}
			lessons = append(lessons, change.After)
		}
		return lessons, false, rows.Err()
	case "learned", "remembered", "forgotten":
	default:
		return nil, false, c.ErrInvalid
	}
	if slot == "" || len(slot) > 320 || len(text) > 320 {
		return nil, false, c.ErrInvalid
	}
	var previous MemoryChange
	if kind == "forgotten" {
		previous, err = findMemoryToForget(ctx, tx, org, actor, agent, slot)
		slot, text = previous.Slot, ""
	} else {
		err = scanMemory(tx.QueryRowContext(ctx, memorySelect+` AND m.slot = ? ORDER BY m.seq DESC LIMIT 1`,
			org, agent, actor, slot), &previous)
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, false, err
	}
	if previous.After == text {
		return nil, false, nil
	}
	if previous.After == "" {
		if err := memoryLimit(ctx, tx, org, actor, agent); err != nil {
			return nil, false, err
		}
	}
	if err := appendMemory(ctx, tx, org, actor, agent, thread, slot, previous.After, text, kind); err != nil {
		return nil, false, err
	}
	err = tx.Commit()
	return nil, err == nil, err
}

const memoryActive = ` AND m.after_text != '' AND m.seq = (SELECT max(n.seq) FROM atelier_memory_changes n
	WHERE n.org = m.org AND n.agent_id = m.agent_id AND n.actor_scope = m.actor_scope AND n.slot = m.slot)`

func memoryLimit(ctx context.Context, tx *sql.Tx, org, actor, agent string) error {
	var active int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM (`+memorySelect+memoryActive+`)`, org, agent, actor).Scan(&active); err != nil {
		return err
	}
	if active >= 30 {
		return ErrMemoryFull
	}
	return nil
}

func findMemoryToForget(ctx context.Context, tx *sql.Tx, org, actor, agent, target string) (MemoryChange, error) {
	rows, err := tx.QueryContext(ctx, memorySelect+memoryActive, org, agent, actor)
	if err != nil {
		return MemoryChange{}, err
	}
	defer rows.Close()
	var match MemoryChange
	for rows.Next() {
		var candidate MemoryChange
		if err := scanMemory(rows, &candidate); err != nil {
			return match, err
		}
		if candidate.Slot != target && candidate.Slot != strings.TrimPrefix(target, "my ") &&
			!strings.EqualFold(candidate.After, target) {
			continue
		}
		if match.ID != "" {
			return MemoryChange{}, c.ErrConflict
		}
		match = candidate
	}
	return match, rows.Err()
}

func appendMemory(ctx context.Context, tx *sql.Tx, org, actor, agent, thread, slot, before, after, kind string) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO atelier_memory_changes
		(id, org, agent_id, actor_scope, source_thread, slot, before_text, after_text, kind, changed_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		rand.Text(), org, agent, actor, thread, slot, before, after, kind, time.Now().UTC().Format(time.RFC3339Nano))
	return err
}

func (r *AgentRegistry) UndoMemory(ctx context.Context, org, actor, agent, id string) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := memoryProfile(ctx, tx, org, actor, agent); err != nil {
		return err
	}
	var change MemoryChange
	err = scanMemory(tx.QueryRowContext(ctx, memorySelect+` AND m.id = ?`, org, agent, actor, id), &change)
	if errors.Is(err, sql.ErrNoRows) {
		return c.ErrNotFound
	}
	if err != nil {
		return err
	}
	if !change.CanUndo {
		return c.ErrConflict
	}
	if change.After == "" && change.Before != "" {
		if err := memoryLimit(ctx, tx, org, actor, agent); err != nil {
			return err
		}
	}
	if err := appendMemory(ctx, tx, org, actor, agent, change.SourceThread, change.Slot, change.After, change.Before, "undone"); err != nil {
		return err
	}
	return tx.Commit()
}
