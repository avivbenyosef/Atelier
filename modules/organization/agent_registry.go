package organization

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	c "engineering.local/packages/contracts"
)

// Profile is an approved version of an Atelier agent's identity.
type Profile struct {
	Personal     bool   `json:"personal"`
	ID           string `json:"id"`
	Name         string `json:"name"`
	Role         string `json:"role"`
	Instructions string `json:"instructions"`
	Model        string `json:"model"`
	Template     string `json:"template"`
	Version      int    `json:"version"`
	ApprovedBy   string `json:"approvedBy"`
	ApprovedAt   string `json:"approvedAt"` // UTC, RFC3339Nano
}

// Session binds a Delta thread to a specific approved agent version.
type Session struct {
	AgentID  string `json:"agentId"`
	ThreadID string `json:"threadId"`
	Title    string `json:"title"`
	Version  int    `json:"version"`
}

// AgentRegistry stores organization-scoped Atelier profiles and sessions.
// It does not own the database handle or authenticate the calling actor.
type AgentRegistry struct {
	db *sql.DB
}

// NewAgentRegistry initializes the registry on a database opened with OpenDB.
func NewAgentRegistry(ctx context.Context, db *sql.DB) (*AgentRegistry, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("initialize agent registry: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, agentRegistrySchema); err != nil {
		return nil, fmt.Errorf("initialize agent registry: %w", err)
	}
	if _, err := tx.ExecContext(ctx, agentMemorySchema); err != nil {
		return nil, fmt.Errorf("initialize agent memory: %w", err)
	}
	// NULL preserves the audience of existing organization profiles.
	var hasOwner bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM pragma_table_info('atelier_agents') WHERE name='owner_scope')`).Scan(&hasOwner); err != nil {
		return nil, err
	}
	if !hasOwner {
		if _, err := tx.ExecContext(ctx, `ALTER TABLE atelier_agents ADD COLUMN owner_scope TEXT`); err != nil {
			return nil, err
		}
	}
	var hasModel bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM pragma_table_info('atelier_agent_versions') WHERE name='model')`).Scan(&hasModel); err != nil {
		return nil, err
	}
	if !hasModel {
		if _, err := tx.ExecContext(ctx, `ALTER TABLE atelier_agent_versions ADD COLUMN model TEXT NOT NULL DEFAULT ''`); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("initialize agent registry: %w", err)
	}
	return &AgentRegistry{db: db}, nil
}

const agentProfileSelect = `
	SELECT a.id, v.name, v.role, v.instructions, v.model, a.template, v.version, v.approved_by, v.approved_at, a.owner_scope IS NOT NULL
	FROM atelier_agents a
	JOIN atelier_agent_versions v ON v.org = a.org AND v.agent_id = a.id`

const latestAgentVersion = `(SELECT MAX(version) FROM atelier_agent_versions WHERE org = a.org AND agent_id = a.id)`

// List returns current profiles by ID and sessions in reverse insertion order.
func (r *AgentRegistry) List(ctx context.Context, org, actor string) ([]Profile, []Session, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, nil, err
	}
	defer tx.Rollback()

	profiles, err := queryAgentProfiles(ctx, tx, agentProfileSelect+`
		WHERE a.org = ? AND (a.owner_scope IS NULL OR a.owner_scope = ?) AND v.version = `+latestAgentVersion+` ORDER BY a.id`, org, actor)
	if err != nil {
		return nil, nil, err
	}
	sessions, err := listAgentSessions(ctx, tx, org, actor)
	if err != nil {
		return nil, nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, nil, err
	}
	return profiles, sessions, nil
}

func listAgentSessions(ctx context.Context, tx *sql.Tx, org, actor string) ([]Session, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT s.agent_id, s.thread_id, s.title, s.version FROM atelier_agent_sessions s
		JOIN atelier_agents a ON a.org=s.org AND a.id=s.agent_id
		WHERE a.org = ? AND (a.owner_scope IS NULL OR a.owner_scope = ?) ORDER BY created_seq DESC`, org, actor)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	sessions := []Session{}
	for rows.Next() {
		var s Session
		if err := rows.Scan(&s.AgentID, &s.ThreadID, &s.Title, &s.Version); err != nil {
			return nil, err
		}
		sessions = append(sessions, s)
	}
	return sessions, rows.Err()
}

// ThreadRules also covers private IDs that Delta might otherwise return as
// ordinary threads. Never expose this map to a browser.
type ThreadRule struct {
	Hidden, Template, Personal bool
}

func (r *AgentRegistry) ThreadRules(ctx context.Context, org, actor string) (map[string]ThreadRule, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT template, owner_scope, 1 FROM atelier_agents WHERE org=? OR owner_scope IS NOT NULL
		UNION ALL
		SELECT t.template, a.owner_scope, 1 FROM atelier_retired_templates t
		JOIN atelier_agents a ON a.org=t.org AND a.id=t.agent_id
		UNION ALL
		SELECT s.thread_id, a.owner_scope, 0 FROM atelier_agent_sessions s
		JOIN atelier_agents a ON a.org=s.org AND a.id=s.agent_id WHERE a.org=? OR a.owner_scope IS NOT NULL`, org, org)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	rules := make(map[string]ThreadRule)
	for rows.Next() {
		var id string
		var owner sql.NullString
		var template bool
		if err := rows.Scan(&id, &owner, &template); err != nil {
			return nil, err
		}
		if !rules[id].Hidden {
			rules[id] = ThreadRule{Hidden: owner.Valid && owner.String != actor, Template: template, Personal: owner.Valid}
		}
	}
	return rules, rows.Err()
}

// Create stores a new agent and its first approved version. A blank ID is
// generated; the initial version is always 1.
func (r *AgentRegistry) Create(ctx context.Context, org, actor string, p Profile) (Profile, error) {
	if err := requiredRegistryFields(map[string]string{
		"org": org, "actor": actor, "name": p.Name, "role": p.Role, "template": p.Template,
	}).OrNil(); err != nil {
		return Profile{}, err
	}
	if c.Blank(p.ID) {
		p.ID = string(NewID("agt"))
	}
	p.Version = 1
	var owner any
	if p.Personal {
		owner = actor
	}

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return Profile{}, err
	}
	defer tx.Rollback()
	// A template and a session both reserve the same kind of Delta thread ID.
	// Check the other table in the write statement to serialize those claims.
	result, err := tx.ExecContext(ctx, `
		INSERT INTO atelier_agents (org, id, template, owner_scope)
		SELECT ?, ?, ?, ? WHERE NOT EXISTS (
			SELECT 1 FROM atelier_agent_sessions WHERE org = ? AND thread_id = ?
			UNION ALL SELECT 1 FROM atelier_retired_templates WHERE template = ?
		) ON CONFLICT DO NOTHING`, org, p.ID, p.Template, owner, org, p.Template, p.Template)
	if err != nil {
		return Profile{}, err
	}
	if n, err := result.RowsAffected(); err != nil {
		return Profile{}, err
	} else if n == 0 {
		return Profile{}, fmt.Errorf("agent ID or template thread is already in use: %w", c.ErrConflict)
	}
	p.ApprovedBy = actor
	p.ApprovedAt = time.Now().UTC().Format(time.RFC3339Nano)
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO atelier_agent_versions (org, agent_id, version, name, role, instructions, model, approved_by, approved_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, org, p.ID, p.Version, p.Name, p.Role, p.Instructions, p.Model, p.ApprovedBy, p.ApprovedAt); err != nil {
		return Profile{}, err
	}
	if err := tx.Commit(); err != nil {
		return Profile{}, err
	}
	return p, nil
}

// ReplaceTemplate rotates only the root, never the agent identity. Compare
// the reviewed binding and version in the same write that claims the new ID.
func (r *AgentRegistry) ReplaceTemplate(ctx context.Context, org, actor string, p Profile, next string) error {
	if c.Blank(org) || c.Blank(actor) || c.Blank(next) || next == p.Template {
		return c.ErrInvalid
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(ctx, `
		UPDATE atelier_agents AS a SET template = ?
		WHERE a.org = ? AND a.id = ? AND a.template = ? AND (a.owner_scope IS NULL OR a.owner_scope = ?)
		AND `+latestAgentVersion+` = ?
		AND NOT EXISTS (SELECT 1 FROM atelier_agent_sessions WHERE thread_id = ?)
		AND NOT EXISTS (SELECT 1 FROM atelier_agents WHERE template = ?)
		AND NOT EXISTS (SELECT 1 FROM atelier_retired_templates WHERE template = ?)`,
		next, org, p.ID, p.Template, actor, p.Version, next, next, next)
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil {
		return err
	} else if n != 1 {
		return c.ErrConflict
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO atelier_retired_templates (org, template, agent_id)
		VALUES (?, ?, ?)`, org, p.Template, p.ID); err != nil {
		return err
	}
	return tx.Commit()
}

// Update appends a version only if p.Version is still current. The template
// belongs to the identity and the input cannot replace it.
func (r *AgentRegistry) Update(ctx context.Context, org, actor string, p Profile) (Profile, error) {
	fields := requiredRegistryFields(map[string]string{
		"org": org, "actor": actor, "id": p.ID, "name": p.Name, "role": p.Role,
	})
	requireRegistryVersion(fields, p.Version)
	if err := fields.OrNil(); err != nil {
		return Profile{}, err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return Profile{}, err
	}
	defer tx.Rollback()

	// Compare and append in one write statement, without taking a read
	// snapshot that another connection could invalidate before the write.
	p.ApprovedBy = actor
	p.ApprovedAt = time.Now().UTC().Format(time.RFC3339Nano)
	result, err := tx.ExecContext(ctx, `
		INSERT INTO atelier_agent_versions (org, agent_id, version, name, role, instructions, model, approved_by, approved_at)
		SELECT a.org, a.id, ? + 1, ?, ?, ?, ?, ?, ? FROM atelier_agents a
		WHERE a.org = ? AND a.id = ? AND (a.owner_scope IS NULL OR a.owner_scope = ?) AND `+latestAgentVersion+` = ?`,
		p.Version, p.Name, p.Role, p.Instructions, p.Model, p.ApprovedBy, p.ApprovedAt, org, p.ID, actor, p.Version)
	if err != nil {
		return Profile{}, err
	}
	if err := tx.QueryRowContext(ctx, `SELECT template, owner_scope IS NOT NULL FROM atelier_agents
		WHERE org = ? AND id = ? AND (owner_scope IS NULL OR owner_scope = ?)`, org, p.ID, actor).Scan(&p.Template, &p.Personal); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Profile{}, fmt.Errorf("agent %q: %w", p.ID, c.ErrNotFound)
		}
		return Profile{}, err
	}
	if n, err := result.RowsAffected(); err != nil {
		return Profile{}, err
	} else if n == 0 {
		return Profile{}, fmt.Errorf("agent %q is no longer at version %d: %w", p.ID, p.Version, c.ErrConflict)
	}
	if err := tx.Commit(); err != nil {
		return Profile{}, err
	}
	p.Version++
	return p, nil
}

// History lists approved versions newest first.
func (r *AgentRegistry) History(ctx context.Context, org, actor, id string) ([]Profile, error) {
	profiles, err := queryAgentProfiles(ctx, r.db, agentProfileSelect+`
		WHERE a.org = ? AND (a.owner_scope IS NULL OR a.owner_scope = ?) AND a.id = ? ORDER BY v.version DESC`, org, actor, id)
	if err != nil {
		return nil, err
	}
	if len(profiles) == 0 {
		return nil, fmt.Errorf("agent %q: %w", id, c.ErrNotFound)
	}
	return profiles, nil
}

type agentProfileQuerier interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

func queryAgentProfiles(ctx context.Context, q agentProfileQuerier, query string, args ...any) ([]Profile, error) {
	rows, err := q.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	profiles := []Profile{}
	for rows.Next() {
		var p Profile
		if err := rows.Scan(&p.ID, &p.Name, &p.Role, &p.Instructions, &p.Model, &p.Template, &p.Version, &p.ApprovedBy, &p.ApprovedAt, &p.Personal); err != nil {
			return nil, err
		}
		profiles = append(profiles, p)
	}
	return profiles, rows.Err()
}

// Bind claims a thread for the specified approved version, including a
// historical version. It never replaces an existing binding.
func (r *AgentRegistry) Bind(ctx context.Context, org, actor string, s Session) error {
	fields := requiredRegistryFields(map[string]string{
		"org": org, "actor": actor, "agentId": s.AgentID, "threadId": s.ThreadID,
	})
	requireRegistryVersion(fields, s.Version)
	if err := fields.OrNil(); err != nil {
		return err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(ctx, `
		INSERT INTO atelier_agent_sessions (org, thread_id, agent_id, version, title)
		SELECT v.org, ?, v.agent_id, v.version, ? FROM atelier_agent_versions v
		JOIN atelier_agents a ON a.org=v.org AND a.id=v.agent_id
		WHERE v.org = ? AND v.agent_id = ? AND v.version = ?
		AND (a.owner_scope IS NULL OR a.owner_scope = ?)
		AND NOT EXISTS (SELECT 1 FROM atelier_agents WHERE org = v.org AND template = ?)
		AND NOT EXISTS (SELECT 1 FROM atelier_retired_templates WHERE template = ?)
		ON CONFLICT (org, thread_id) DO NOTHING`,
		s.ThreadID, s.Title, org, s.AgentID, s.Version, actor, s.ThreadID, s.ThreadID)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		var exists bool
		err := tx.QueryRowContext(ctx, `SELECT EXISTS (
			SELECT 1 FROM atelier_agent_versions v JOIN atelier_agents a ON a.org=v.org AND a.id=v.agent_id
			WHERE v.org = ? AND v.agent_id = ? AND v.version = ? AND (a.owner_scope IS NULL OR a.owner_scope = ?)
		)`, org, s.AgentID, s.Version, actor).Scan(&exists)
		if err != nil {
			return err
		}
		if !exists {
			return fmt.Errorf("agent %q version %d: %w", s.AgentID, s.Version, c.ErrNotFound)
		}
		return fmt.Errorf("thread %q is already in use: %w", s.ThreadID, c.ErrConflict)
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO atelier_session_creators (org, thread_id, creator_scope) VALUES (?, ?, ?)`,
		org, s.ThreadID, actor); err != nil {
		return err
	}
	return tx.Commit()
}

func requiredRegistryFields(values map[string]string) c.FieldErrors {
	fields := c.FieldErrors{}
	for name, value := range values {
		if c.Blank(value) {
			fields[name] = "Required"
		}
	}
	return fields
}

func requireRegistryVersion(fields c.FieldErrors, version int) {
	if version < 1 {
		fields["version"] = "Must be positive"
	}
}
