package organization

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"testing"

	c "engineering.local/packages/contracts"
)

func openCatalog(t *testing.T, path string) (*SQLiteCatalog, *sql.DB) {
	t.Helper()
	db, err := OpenDB(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	cat, err := NewSQLiteCatalog(t.Context(), db)
	if err != nil {
		t.Fatal(err)
	}
	return cat, db
}

func TestSQLiteCatalogPersistsAcrossReopen(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "hq.sqlite")
	cat, db := openCatalog(t, path)

	if as, err := cat.ListAgents(ctx); err != nil || as == nil || len(as) != 0 {
		t.Fatalf("empty list must be non-nil: %v %v", as, err)
	}
	repo := " git@example.com:acme/web.git "
	a, err := cat.CreateAgent(ctx, CreateAgentInput{Name: " Ada ", Role: RoleEngineer, Instructions: "ship"})
	if err != nil {
		t.Fatal(err)
	}
	web, err := cat.CreateService(ctx, CreateServiceInput{Name: "Web", Repository: &repo})
	if err != nil {
		t.Fatal(err)
	}
	billing, err := cat.CreateService(ctx, CreateServiceInput{Name: "Billing"})
	if err != nil {
		t.Fatal(err)
	}
	blank := "  "
	noRepo, _ := cat.CreateService(ctx, CreateServiceInput{Name: "Docs", Repository: &blank})
	if a.Name != "Ada" || *web.Repository != "git@example.com:acme/web.git" || billing.Repository != nil || noRepo.Repository != nil {
		t.Fatalf("normalization: %+v %+v %+v %+v", a, web, billing, noRepo)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	cat2, _ := openCatalog(t, path) // restart
	as, _ := cat2.ListAgents(ctx)
	ss, _ := cat2.ListServices(ctx)
	if len(as) != 1 || as[0] != a || len(ss) != 3 {
		t.Fatalf("lost after reopen: %+v %+v", as, ss)
	}
	for i := 1; i < len(ss); i++ {
		if ss[i-1].ID >= ss[i].ID {
			t.Fatalf("services must be ordered by ID: %+v", ss)
		}
	}
	for _, s := range ss {
		if s.ID == web.ID && (s.Repository == nil || *s.Repository != *web.Repository) {
			t.Fatalf("repository lost: %+v", s)
		}
	}
}

func TestSQLiteCatalogRejectsInvalidWrites(t *testing.T) {
	ctx := context.Background()
	cat, _ := openCatalog(t, filepath.Join(t.TempDir(), "hq.sqlite"))
	if _, err := cat.CreateAgent(ctx, CreateAgentInput{Name: " ", Role: RoleManager}); !errors.Is(err, c.ErrInvalid) {
		t.Fatalf("blank name: %v", err)
	}
	if _, err := cat.CreateService(ctx, CreateServiceInput{}); !errors.Is(err, c.ErrInvalid) {
		t.Fatalf("blank service: %v", err)
	}
	if as, _ := cat.ListAgents(ctx); len(as) != 0 {
		t.Fatal("invalid write persisted")
	}
}

func TestMigrateIdempotentAndRefusesNewerSchema(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "hq.sqlite")
	_, db := openCatalog(t, path)
	if err := Migrate(ctx, db); err != nil {
		t.Fatalf("second migrate: %v", err)
	}
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM schema_migrations WHERE module = 'organization'`).Scan(&n); err != nil || n != len(migrations) {
		t.Fatalf("migration rows %d %v", n, err)
	}
	if _, err := db.Exec(`INSERT INTO schema_migrations VALUES ('organization', 999, 0)`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, db); err == nil {
		t.Fatal("newer schema must be refused")
	}
}

func TestOpenDBNeedsAPath(t *testing.T) {
	if _, err := OpenDB(context.Background(), " "); err == nil {
		t.Fatal("empty path must fail")
	}
}
