package organization

import (
	"context"
	"database/sql"
	"fmt"
	"time"
)

// migrations are append-only: never edit a released step, add a new one.
// Applied versions are recorded per module in schema_migrations, which the
// initiatives module shares under its own module name.
var migrations = []string{
	`CREATE TABLE agents (
		id           TEXT PRIMARY KEY,
		name         TEXT NOT NULL CHECK (trim(name) <> ''),
		role         TEXT NOT NULL CHECK (trim(role) <> ''),
		instructions TEXT NOT NULL DEFAULT '',
		created_at   INTEGER NOT NULL
	) STRICT;
	CREATE TABLE services (
		id         TEXT PRIMARY KEY,
		name       TEXT NOT NULL CHECK (trim(name) <> ''),
		repository TEXT,
		created_at INTEGER NOT NULL
	) STRICT;`,
}

const migrationModule = "organization"

// Migrate brings the organization tables up to date. Idempotent. It fails
// rather than guess when the file was written by a newer build.
func Migrate(ctx context.Context, db *sql.DB) error {
	if _, err := db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (
		module TEXT NOT NULL, version INTEGER NOT NULL, applied_at INTEGER NOT NULL,
		PRIMARY KEY (module, version)) STRICT`); err != nil {
		return fmt.Errorf("organization: migrate: %w", err)
	}
	var current int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations WHERE module = ?`, migrationModule).Scan(&current); err != nil {
		return fmt.Errorf("organization: migrate: %w", err)
	}
	if current > len(migrations) {
		return fmt.Errorf("organization: database schema v%d is newer than this build (v%d)", current, len(migrations))
	}
	for v := current + 1; v <= len(migrations); v++ {
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			return fmt.Errorf("organization: migrate v%d: %w", v, err)
		}
		if _, err := tx.ExecContext(ctx, migrations[v-1]); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("organization: migrate v%d: %w", v, err)
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO schema_migrations (module, version, applied_at) VALUES (?, ?, ?)`, migrationModule, v, time.Now().UTC().UnixNano()); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("organization: migrate v%d: %w", v, err)
		}
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("organization: migrate v%d: %w", v, err)
		}
	}
	return nil
}
