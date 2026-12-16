package initiatives

import (
	"context"
	"database/sql"
	"fmt"
	"time"
)

// migrations are append-only: never edit a released step, add a new one. They
// run after the organization migrations (agents and services must exist) and
// are recorded in the shared schema_migrations table under module "initiatives".
var migrations = []string{
	`CREATE TABLE initiatives (
		id           TEXT PRIMARY KEY,
		title        TEXT NOT NULL CHECK (trim(title) <> ''),
		objective    TEXT NOT NULL CHECK (trim(objective) <> ''),
		checkpoint   TEXT NOT NULL DEFAULT '',
		next_action  TEXT NOT NULL DEFAULT '',
		created_at   INTEGER NOT NULL,
		updated_at   INTEGER NOT NULL,
		delivered_at INTEGER
	) STRICT;

	CREATE TABLE initiative_services (
		initiative_id TEXT NOT NULL REFERENCES initiatives(id) ON DELETE CASCADE,
		service_id    TEXT NOT NULL REFERENCES services(id),
		position      INTEGER NOT NULL,
		PRIMARY KEY (initiative_id, service_id)
	) STRICT;

	CREATE TABLE assignments (
		id            TEXT PRIMARY KEY,
		initiative_id TEXT NOT NULL REFERENCES initiatives(id) ON DELETE CASCADE,
		agent_id      TEXT NOT NULL REFERENCES agents(id),
		role          TEXT NOT NULL CHECK (trim(role) <> ''),
		thread_id     TEXT CHECK (thread_id IS NULL OR trim(thread_id) <> ''),
		position      INTEGER NOT NULL,
		UNIQUE (initiative_id, agent_id),
		UNIQUE (initiative_id, thread_id)
	) STRICT;
	-- At most one manager per initiative; creation requires exactly one.
	CREATE UNIQUE INDEX assignments_one_manager ON assignments (initiative_id) WHERE role = 'manager';

	CREATE TABLE decisions (
		id             TEXT PRIMARY KEY,
		initiative_id  TEXT NOT NULL REFERENCES initiatives(id) ON DELETE CASCADE,
		question       TEXT NOT NULL CHECK (trim(question) <> ''),
		recommendation TEXT NOT NULL CHECK (trim(recommendation) <> ''),
		service_id     TEXT REFERENCES services(id),
		created_at     INTEGER NOT NULL,
		outcome        TEXT,
		resolved_at    INTEGER,
		CHECK ((outcome IS NULL) = (resolved_at IS NULL))
	) STRICT;
	CREATE INDEX decisions_by_initiative ON decisions (initiative_id, created_at, id);

	-- Database-level guards behind the store's own checks.
	CREATE TRIGGER decisions_single_resolution BEFORE UPDATE OF outcome, resolved_at ON decisions
	WHEN OLD.resolved_at IS NOT NULL
	BEGIN SELECT RAISE(ABORT, 'hq: decision already resolved'); END;

	CREATE TRIGGER initiatives_delivery_guard BEFORE UPDATE OF delivered_at ON initiatives
	WHEN NEW.delivered_at IS NOT NULL AND EXISTS (
		SELECT 1 FROM decisions WHERE initiative_id = NEW.id AND resolved_at IS NULL)
	BEGIN SELECT RAISE(ABORT, 'hq: open decisions block delivery'); END;

	CREATE TRIGGER decisions_not_after_delivery BEFORE INSERT ON decisions
	WHEN EXISTS (SELECT 1 FROM initiatives WHERE id = NEW.initiative_id AND delivered_at IS NOT NULL)
	BEGIN SELECT RAISE(ABORT, 'hq: initiative already delivered'); END;`,
}

const migrationModule = "initiatives"

// migrate applies the initiatives migrations. The caller has already migrated
// the organization module on the same handle.
func migrate(ctx context.Context, db *sql.DB) error {
	var current int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations WHERE module = ?`, migrationModule).Scan(&current); err != nil {
		return fmt.Errorf("initiatives: migrate: %w", err)
	}
	if current > len(migrations) {
		return fmt.Errorf("initiatives: database schema v%d is newer than this build (v%d)", current, len(migrations))
	}
	for v := current + 1; v <= len(migrations); v++ {
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			return fmt.Errorf("initiatives: migrate v%d: %w", v, err)
		}
		if _, err := tx.ExecContext(ctx, migrations[v-1]); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("initiatives: migrate v%d: %w", v, err)
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO schema_migrations (module, version, applied_at) VALUES (?, ?, ?)`, migrationModule, v, time.Now().UTC().UnixNano()); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("initiatives: migrate v%d: %w", v, err)
		}
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("initiatives: migrate v%d: %w", v, err)
		}
	}
	return nil
}
