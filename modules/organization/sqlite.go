package organization

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	_ "modernc.org/sqlite" // registers the "sqlite" database/sql driver

	c "engineering.local/packages/contracts"
)

// OpenDB opens (creating if needed) the one SQLite file HQ shares between the
// organization and initiatives stores. The handle is limited to a single
// connection: every statement and transaction is serialized, so a write is
// never observed half-done and SQLITE_BUSY cannot occur inside this process.
// The caller owns the handle and closes it once. OpenDB applies no schema; the
// stores migrate on construction. An empty path is an error (no default file).
func OpenDB(ctx context.Context, path string) (*sql.DB, error) {
	if strings.TrimSpace(path) == "" {
		return nil, errors.New("organization: database path is required")
	}
	q := url.Values{}
	q.Add("_pragma", "foreign_keys(1)")
	q.Add("_pragma", "busy_timeout(5000)")
	q.Add("_pragma", "journal_mode(WAL)")
	q.Add("_pragma", "synchronous(NORMAL)")
	dsn := "file:" + (&url.URL{Path: path}).EscapedPath() + "?" + q.Encode()
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("organization: open database: %w", err)
	}
	db.SetMaxOpenConns(1)
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("organization: open database: %w", err)
	}
	return db, nil
}

// SQLiteCatalog implements Catalog on a shared *sql.DB. It does not own the
// handle: closing is the opener's job (see OpenDB).
type SQLiteCatalog struct {
	db  *sql.DB
	now func() time.Time
}

var _ Catalog = (*SQLiteCatalog)(nil)

// NewSQLiteCatalog applies the organization migrations (idempotent) and returns
// the catalog. Safe to call on a database that already holds data.
func NewSQLiteCatalog(ctx context.Context, db *sql.DB) (*SQLiteCatalog, error) {
	if err := Migrate(ctx, db); err != nil {
		return nil, err
	}
	return &SQLiteCatalog{db: db, now: time.Now}, nil
}

func (s *SQLiteCatalog) ListAgents(ctx context.Context) ([]Agent, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, name, role, instructions FROM agents ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Agent{}
	for rows.Next() {
		var a Agent
		if err := rows.Scan(&a.ID, &a.Name, &a.Role, &a.Instructions); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *SQLiteCatalog) ListServices(ctx context.Context) ([]Service, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, name, repository FROM services ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Service{}
	for rows.Next() {
		var sv Service
		var repo sql.NullString
		if err := rows.Scan(&sv.ID, &sv.Name, &repo); err != nil {
			return nil, err
		}
		if repo.Valid {
			r := repo.String
			sv.Repository = &r
		}
		out = append(out, sv)
	}
	return out, rows.Err()
}

// CreateAgent stores a new identity. Names are not unique: an agent is reused
// by ID across initiatives, never re-created per initiative.
func (s *SQLiteCatalog) CreateAgent(ctx context.Context, in CreateAgentInput) (Agent, error) {
	if err := in.Validate(); err != nil {
		return Agent{}, err
	}
	a := Agent{ID: NewID("agt"), Name: strings.TrimSpace(in.Name), Role: Role(strings.TrimSpace(string(in.Role))), Instructions: in.Instructions}
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO agents (id, name, role, instructions, created_at) VALUES (?, ?, ?, ?, ?)`,
		a.ID, a.Name, a.Role, a.Instructions, s.now().UTC().UnixNano())
	if err != nil {
		return Agent{}, fmt.Errorf("create agent: %w", err)
	}
	return a, nil
}

// EnsureProject reuses a saved project by exact name. Delta's search metadata
// provides names only; never overwrite an existing manual repository reference.
func EnsureProject(ctx context.Context, tx *sql.Tx, name string) (c.ID, error) {
	name = strings.TrimSpace(name)
	var id c.ID
	err := tx.QueryRowContext(ctx, `SELECT id FROM services WHERE name = ? ORDER BY created_at, id LIMIT 1`, name).Scan(&id)
	if !errors.Is(err, sql.ErrNoRows) {
		return id, err
	}
	id = NewID("svc")
	_, err = tx.ExecContext(ctx, `INSERT INTO services (id, name, created_at) VALUES (?, ?, ?)`, id, name, time.Now().UnixNano())
	return id, err
}

// CreateService stores a new service. A blank repository is stored as none.
func (s *SQLiteCatalog) CreateService(ctx context.Context, in CreateServiceInput) (Service, error) {
	if err := in.Validate(); err != nil {
		return Service{}, err
	}
	sv := Service{ID: NewID("svc"), Name: strings.TrimSpace(in.Name)}
	if in.Repository != nil && !c.Blank(*in.Repository) {
		r := strings.TrimSpace(*in.Repository)
		sv.Repository = &r
	}
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO services (id, name, repository, created_at) VALUES (?, ?, ?, ?)`,
		sv.ID, sv.Name, sv.Repository, s.now().UTC().UnixNano())
	if err != nil {
		return Service{}, fmt.Errorf("create service: %w", err)
	}
	return sv, nil
}
