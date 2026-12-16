package initiatives

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	c "engineering.local/packages/contracts"

	"engineering.local/modules/organization"
)

// Persistence is one SQLite file serving both boundaries through a single
// database handle. F4 wires it as:
//
//	p, err := initiatives.OpenSQLite(ctx, cfg.DatabasePath)
//	app.Stores{Organization: p.Catalog, Initiatives: p.Store, Closer: p}
//
// Close closes the handle once (further calls return nil).
type Persistence struct {
	Catalog *organization.SQLiteCatalog
	Store   *SQLiteStore

	db   *sql.DB
	once sync.Once
	err  error
}

var _ interface{ Close() error } = (*Persistence)(nil)

// OpenSQLite opens path, migrates organization then initiatives, and returns
// both stores on the one handle. On any error the handle is closed.
func OpenSQLite(ctx context.Context, path string) (*Persistence, error) {
	db, err := organization.OpenDB(ctx, path)
	if err != nil {
		return nil, err
	}
	cat, err := organization.NewSQLiteCatalog(ctx, db)
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	st, err := NewSQLiteStore(ctx, db)
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	return &Persistence{Catalog: cat, Store: st, db: db}, nil
}

// Close releases the shared database handle.
func (p *Persistence) Close() error {
	p.once.Do(func() { p.err = p.db.Close() })
	return p.err
}

// SQLiteStore implements Store on a shared *sql.DB (see organization.OpenDB).
// It does not own the handle. The handle has one connection, so each method's
// transaction is serialized with every other statement: checks and writes
// inside one transaction cannot interleave with another writer.
type SQLiteStore struct {
	db  *sql.DB
	now func() time.Time
}

var _ Store = (*SQLiteStore)(nil)

// NewSQLiteStore migrates organization then initiatives on db (idempotent) and
// returns the store. Use it to share a handle you opened yourself.
func NewSQLiteStore(ctx context.Context, db *sql.DB) (*SQLiteStore, error) {
	if err := organization.Migrate(ctx, db); err != nil {
		return nil, err
	}
	if err := migrate(ctx, db); err != nil {
		return nil, err
	}
	return &SQLiteStore{db: db, now: time.Now}, nil
}

func (s *SQLiteStore) stamp() int64 { return s.now().UTC().UnixNano() }

func ts(n int64) time.Time { return time.Unix(0, n).UTC() }

func tsPtr(n sql.NullInt64) *time.Time {
	if !n.Valid {
		return nil
	}
	t := ts(n.Int64)
	return &t
}

// queryer is satisfied by *sql.DB and *sql.Tx.
type queryer interface {
	QueryContext(ctx context.Context, q string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, q string, args ...any) *sql.Row
}

// inTx runs fn in a transaction: commit on nil, roll back otherwise.
func (s *SQLiteStore) inTx(ctx context.Context, fn func(tx *sql.Tx) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		_ = tx.Rollback()
		return mapGuard(err)
	}
	if err := tx.Commit(); err != nil {
		return mapGuard(err)
	}
	return nil
}

// mapGuard turns a database-level guard failure into ErrConflict.
func mapGuard(err error) error {
	if err != nil && !errors.Is(err, c.ErrConflict) && strings.Contains(err.Error(), "hq: ") {
		return fmt.Errorf("%v: %w", err, c.ErrConflict)
	}
	return err
}

func notFound(kind string, id c.ID) error { return fmt.Errorf("%s %q: %w", kind, id, c.ErrNotFound) }

func exists(ctx context.Context, q queryer, table string, id c.ID) (bool, error) {
	var one int
	err := q.QueryRowContext(ctx, `SELECT 1 FROM `+table+` WHERE id = ?`, id).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return err == nil, err
}

// ---- reads ----

func (s *SQLiteStore) ListInitiatives(ctx context.Context) ([]Initiative, error) {
	out := []Initiative{}
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		ids, err := columnIDs(ctx, tx, `SELECT id FROM initiatives ORDER BY id`)
		if err != nil {
			return err
		}
		for _, id := range ids {
			in, err := loadInitiative(ctx, tx, id)
			if err != nil {
				return err
			}
			out = append(out, in)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

func (s *SQLiteStore) GetInitiative(ctx context.Context, id c.ID) (Initiative, error) {
	var in Initiative
	err := s.inTx(ctx, func(tx *sql.Tx) (err error) {
		in, err = loadInitiative(ctx, tx, id)
		return err
	})
	return in, err
}

func (s *SQLiteStore) ListDecisions(ctx context.Context) ([]Decision, error) {
	return s.decisions(ctx, `SELECT `+decisionCols+` FROM decisions ORDER BY id`)
}

func (s *SQLiteStore) ListInitiativeDecisions(ctx context.Context, initiativeID c.ID) ([]Decision, error) {
	var out []Decision
	err := s.inTx(ctx, func(tx *sql.Tx) (err error) {
		ok, err := exists(ctx, tx, "initiatives", initiativeID)
		if err != nil {
			return err
		}
		if !ok {
			return notFound("initiative", initiativeID)
		}
		out, err = queryDecisions(ctx, tx, `SELECT `+decisionCols+` FROM decisions WHERE initiative_id = ? ORDER BY created_at, id`, initiativeID)
		return err
	})
	return out, err
}

func (s *SQLiteStore) decisions(ctx context.Context, q string, args ...any) ([]Decision, error) {
	return queryDecisions(ctx, s.db, q, args...)
}

const decisionCols = `id, initiative_id, question, recommendation, service_id, created_at, outcome, resolved_at`

func queryDecisions(ctx context.Context, q queryer, query string, args ...any) ([]Decision, error) {
	rows, err := q.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Decision{}
	for rows.Next() {
		d, err := scanDecision(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

type scanner interface{ Scan(dest ...any) error }

func scanDecision(r scanner) (Decision, error) {
	var d Decision
	var svc, outcome sql.NullString
	var created int64
	var resolved sql.NullInt64
	if err := r.Scan(&d.ID, &d.InitiativeID, &d.Question, &d.Recommendation, &svc, &created, &outcome, &resolved); err != nil {
		return Decision{}, err
	}
	d.CreatedAt = ts(created)
	if svc.Valid {
		id := c.ID(svc.String)
		d.ServiceID = &id
	}
	if outcome.Valid {
		o := outcome.String
		d.Outcome = &o
	}
	d.ResolvedAt = tsPtr(resolved)
	return d, nil
}

func columnIDs(ctx context.Context, q queryer, query string, args ...any) ([]c.ID, error) {
	rows, err := q.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := []c.ID{}
	for rows.Next() {
		var id c.ID
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func loadInitiative(ctx context.Context, q queryer, id c.ID) (Initiative, error) {
	in := Initiative{ServiceIDs: []c.ID{}, Assignments: []Assignment{}}
	var updated int64
	var delivered sql.NullInt64
	err := q.QueryRowContext(ctx,
		`SELECT id, title, objective, checkpoint, next_action, updated_at, delivered_at FROM initiatives WHERE id = ?`, id).
		Scan(&in.ID, &in.Title, &in.Objective, &in.Checkpoint, &in.NextAction, &updated, &delivered)
	if errors.Is(err, sql.ErrNoRows) {
		return Initiative{}, notFound("initiative", id)
	}
	if err != nil {
		return Initiative{}, err
	}
	in.UpdatedAt, in.DeliveredAt = ts(updated), tsPtr(delivered)
	if in.ServiceIDs, err = columnIDs(ctx, q, `SELECT service_id FROM initiative_services WHERE initiative_id = ? ORDER BY position`, id); err != nil {
		return Initiative{}, err
	}
	rows, err := q.QueryContext(ctx, `SELECT id, agent_id, role, thread_id FROM assignments WHERE initiative_id = ? ORDER BY position`, id)
	if err != nil {
		return Initiative{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var a Assignment
		var thread sql.NullString
		if err := rows.Scan(&a.ID, &a.AgentID, &a.Role, &thread); err != nil {
			return Initiative{}, err
		}
		if thread.Valid {
			t := thread.String
			a.ThreadID = &t
		}
		in.Assignments = append(in.Assignments, a)
	}
	return in, rows.Err()
}

// ---- writes ----

// Foreign keys cascade only to the initiative's decisions, assignments and
// project links. The shared catalog and Delta threads are independent.
func (s *SQLiteStore) DeleteInitiative(ctx context.Context, id c.ID) error {
	result, err := s.db.ExecContext(ctx, `DELETE FROM initiatives WHERE id = ?`, id)
	if err != nil {
		return err
	}
	count, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if count == 0 {
		return notFound("initiative", id)
	}
	return nil
}

// CreateInitiative saves the initiative, its services and its squad in one
// transaction. Any unknown agent or service rolls everything back.
func (s *SQLiteStore) CreateInitiative(ctx context.Context, in CreateInitiativeInput) (Initiative, error) {
	if err := in.Validate(); err != nil {
		return Initiative{}, err
	}
	id := organization.NewID("ini")
	var out Initiative
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		now := s.stamp()
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO initiatives (id, title, objective, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
			id, strings.TrimSpace(in.Title), strings.TrimSpace(in.Objective), now, now); err != nil {
			return err
		}
		projects := append([]c.ID(nil), in.ServiceIDs...)
		seen := make(map[c.ID]bool)
		for _, svc := range projects {
			seen[svc] = true
		}
		for _, name := range in.ProjectNames {
			project, err := organization.EnsureProject(ctx, tx, name)
			if err != nil {
				return err
			}
			if !seen[project] {
				projects = append(projects, project)
				seen[project] = true
			}
		}
		for pos, svc := range projects {
			ok, err := exists(ctx, tx, "services", svc)
			if err != nil {
				return err
			}
			if !ok {
				return notFound("service", svc)
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO initiative_services (initiative_id, service_id, position) VALUES (?, ?, ?)`, id, svc, pos); err != nil {
				return err
			}
		}
		for pos, a := range in.Assignments {
			ok, err := exists(ctx, tx, "agents", a.AgentID)
			if err != nil {
				return err
			}
			if !ok {
				return notFound("agent", a.AgentID)
			}
			if _, err := tx.ExecContext(ctx,
				`INSERT INTO assignments (id, initiative_id, agent_id, role, thread_id, position) VALUES (?, ?, ?, ?, ?, ?)`,
				organization.NewID("asg"), id, a.AgentID, strings.TrimSpace(string(a.Role)), a.ThreadID, pos); err != nil {
				return err
			}
		}
		var err error
		out, err = loadInitiative(ctx, tx, id)
		return err
	})
	return out, err
}

// requireAssignment checks the assignment exists inside the initiative.
func requireAssignment(ctx context.Context, tx *sql.Tx, initiativeID, assignmentID c.ID) error {
	ok, err := exists(ctx, tx, "initiatives", initiativeID)
	if err != nil {
		return err
	}
	if !ok {
		return notFound("initiative", initiativeID)
	}
	var one int
	err = tx.QueryRowContext(ctx, `SELECT 1 FROM assignments WHERE id = ? AND initiative_id = ?`, assignmentID, initiativeID).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return notFound("assignment", assignmentID)
	}
	return err
}

func (s *SQLiteStore) touch(ctx context.Context, tx *sql.Tx, id c.ID) error {
	_, err := tx.ExecContext(ctx, `UPDATE initiatives SET updated_at = ? WHERE id = ?`, s.stamp(), id)
	return err
}

// LinkAssignment attaches a thread to an assignment, replacing any earlier
// link on it. A thread links at most one assignment per initiative.
func (s *SQLiteStore) LinkAssignment(ctx context.Context, in LinkAssignmentInput) (Initiative, error) {
	if err := in.Validate(); err != nil {
		return Initiative{}, err
	}
	var out Initiative
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		if err := requireAssignment(ctx, tx, in.InitiativeID, in.AssignmentID); err != nil {
			return err
		}
		var other c.ID
		err := tx.QueryRowContext(ctx, `SELECT id FROM assignments WHERE initiative_id = ? AND thread_id = ? AND id <> ?`,
			in.InitiativeID, in.ThreadID, in.AssignmentID).Scan(&other)
		if err == nil {
			return fmt.Errorf("thread already linked to assignment %q: %w", other, c.ErrConflict)
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE assignments SET thread_id = ? WHERE id = ?`, in.ThreadID, in.AssignmentID); err != nil {
			return err
		}
		if err := s.touch(ctx, tx, in.InitiativeID); err != nil {
			return err
		}
		out, err = loadInitiative(ctx, tx, in.InitiativeID)
		return err
	})
	return out, err
}

// UnlinkAssignment clears the thread link. Unlinking an unlinked assignment is
// a no-op that still succeeds.
func (s *SQLiteStore) UnlinkAssignment(ctx context.Context, in UnlinkAssignmentInput) (Initiative, error) {
	var out Initiative
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		if err := requireAssignment(ctx, tx, in.InitiativeID, in.AssignmentID); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE assignments SET thread_id = NULL WHERE id = ?`, in.AssignmentID); err != nil {
			return err
		}
		if err := s.touch(ctx, tx, in.InitiativeID); err != nil {
			return err
		}
		var err error
		out, err = loadInitiative(ctx, tx, in.InitiativeID)
		return err
	})
	return out, err
}

// UpdateProgress persists the checkpoint and next action exactly as given.
func (s *SQLiteStore) UpdateProgress(ctx context.Context, in UpdateProgressInput) (Initiative, error) {
	var out Initiative
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE initiatives SET checkpoint = ?, next_action = ?, updated_at = ? WHERE id = ?`,
			in.Checkpoint, in.NextAction, s.stamp(), in.InitiativeID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return notFound("initiative", in.InitiativeID)
		}
		out, err = loadInitiative(ctx, tx, in.InitiativeID)
		return err
	})
	return out, err
}

// RaiseDecision records an open decision on an initiative. The initiative must
// exist and be undelivered; an affected service must be one of its services.
func (s *SQLiteStore) RaiseDecision(ctx context.Context, in RaiseDecisionInput) (Decision, error) {
	if err := in.Validate(); err != nil {
		return Decision{}, err
	}
	var out Decision
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		var delivered sql.NullInt64
		err := tx.QueryRowContext(ctx, `SELECT delivered_at FROM initiatives WHERE id = ?`, in.InitiativeID).Scan(&delivered)
		if errors.Is(err, sql.ErrNoRows) {
			return notFound("initiative", in.InitiativeID)
		}
		if err != nil {
			return err
		}
		if delivered.Valid {
			return fmt.Errorf("initiative %q is delivered: %w", in.InitiativeID, c.ErrConflict)
		}
		if in.ServiceID != nil {
			ok, err := exists(ctx, tx, "services", *in.ServiceID)
			if err != nil {
				return err
			}
			if !ok {
				return notFound("service", *in.ServiceID)
			}
			var one int
			err = tx.QueryRowContext(ctx, `SELECT 1 FROM initiative_services WHERE initiative_id = ? AND service_id = ?`,
				in.InitiativeID, *in.ServiceID).Scan(&one)
			if errors.Is(err, sql.ErrNoRows) {
				return c.FieldErrors{"serviceId": "Choose a project of this initiative"}
			}
			if err != nil {
				return err
			}
		}
		now := s.stamp()
		id := organization.NewID("dec")
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO decisions (id, initiative_id, question, recommendation, service_id, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
			id, in.InitiativeID, strings.TrimSpace(in.Question), strings.TrimSpace(in.Recommendation), in.ServiceID, now); err != nil {
			return err
		}
		if err := s.touch(ctx, tx, in.InitiativeID); err != nil {
			return err
		}
		ds, err := queryDecisions(ctx, tx, `SELECT `+decisionCols+` FROM decisions WHERE id = ?`, id)
		if err != nil {
			return err
		}
		out = ds[0]
		return nil
	})
	return out, err
}

// ResolveDecision records the outcome once. A second call returns ErrConflict
// and leaves the first outcome untouched. It never messages Delta.
func (s *SQLiteStore) ResolveDecision(ctx context.Context, in ResolveDecisionInput) (Decision, error) {
	if err := in.Validate(); err != nil {
		return Decision{}, err
	}
	var out Decision
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		now := s.stamp()
		res, err := tx.ExecContext(ctx,
			`UPDATE decisions SET outcome = ?, resolved_at = ? WHERE id = ? AND resolved_at IS NULL`,
			strings.TrimSpace(in.Outcome), now, in.DecisionID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			ok, err := exists(ctx, tx, "decisions", in.DecisionID)
			if err != nil {
				return err
			}
			if !ok {
				return notFound("decision", in.DecisionID)
			}
			return fmt.Errorf("decision %q already resolved: %w", in.DecisionID, c.ErrConflict)
		}
		ds, err := queryDecisions(ctx, tx, `SELECT `+decisionCols+` FROM decisions WHERE id = ?`, in.DecisionID)
		if err != nil {
			return err
		}
		out = ds[0]
		return s.touch(ctx, tx, out.InitiativeID)
	})
	return out, err
}

// MarkDelivered stamps delivery. It fails with ErrConflict while any decision
// is open or when the initiative is already delivered.
func (s *SQLiteStore) MarkDelivered(ctx context.Context, initiativeID c.ID) (Initiative, error) {
	var out Initiative
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		cur, err := loadInitiative(ctx, tx, initiativeID)
		if err != nil {
			return err
		}
		if cur.Delivered() {
			return fmt.Errorf("initiative %q already delivered: %w", initiativeID, c.ErrConflict)
		}
		var open int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM decisions WHERE initiative_id = ? AND resolved_at IS NULL`, initiativeID).Scan(&open); err != nil {
			return err
		}
		if open > 0 {
			return fmt.Errorf("initiative %q has %d open decisions: %w", initiativeID, open, c.ErrConflict)
		}
		now := s.stamp()
		if _, err := tx.ExecContext(ctx, `UPDATE initiatives SET delivered_at = ?, updated_at = ? WHERE id = ?`, now, now, initiativeID); err != nil {
			return err
		}
		out, err = loadInitiative(ctx, tx, initiativeID)
		return err
	})
	return out, err
}
