// Package clifixture is the offline stand-in for the Delta CLI, for tests only.
// Nothing outside *_test.go files and scripts imports it. It needs no signed-in
// Delta. Live checks stay opt-in (npm run test:live).
package clifixture

import (
	"embed"
	"os"
	"path/filepath"
	"testing"
)

//go:embed bin/delta
var files embed.FS

// Canary is in every fixture "item" record. It must never reach a browser,
// a log or a database.
const Canary = "FIXTURE-CANARY-DO-NOT-FORWARD"

// Thread IDs the fixture lists (independent of contracts/fixtures IDs).
const (
	ThreadManager  = "fixture-thread-manager"
	ThreadEngineer = "fixture-thread-engineer"
)

// Install puts the fixture `delta` first on PATH for this test and returns its
// directory. Env FIXTURE_ITEMS / FIXTURE_WATCH_EXIT tune watch (see bin/delta).
func Install(t testing.TB) string {
	t.Helper()
	b, err := files.ReadFile("bin/delta")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "delta"), b, 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	return dir
}
