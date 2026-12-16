package main

import (
	"context"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	laravel "go.laravel.com"

	"engineering.local/apps/hq/internal/app"
)

// normalServer runs the real normal-mode wiring (SQLite file, delta adapter)
// on an httptest server, the way main does.
func normalServer(t *testing.T, dbPath string) *httptest.Server {
	t.Helper()
	views, err := fs.Sub(viewFiles, "views")
	if err != nil {
		t.Fatal(err)
	}
	srv, err := app.New(context.Background(), app.Config{Mode: app.ModeNormal, DatabasePath: dbPath, Views: views}, normal)
	if err != nil {
		t.Fatal(err)
	}
	lapp, err := laravel.New(srv.Options())
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(localHostOnly(srv.Handler(lapp)))
	t.Cleanup(func() { ts.Close(); lapp.Close(); srv.Close() })
	return ts
}

func TestNormalModeUsesRealStoreAndNoFixtures(t *testing.T) {
	t.Setenv("PATH", t.TempDir()) // no delta CLI: HQ must still serve its records
	db := filepath.Join(t.TempDir(), "sub", "hq.sqlite")
	ts := normalServer(t, db)
	res, err := http.Get(ts.URL + "/")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		t.Fatalf("home: %d", res.StatusCode)
	}
	if _, err := os.Stat(db); err != nil {
		t.Fatalf("database file not created: %v", err)
	}
}

func TestMutationsWithoutCSRFTokenAreRefused(t *testing.T) {
	ts := normalServer(t, filepath.Join(t.TempDir(), "hq.sqlite"))
	for _, path := range []string{"/initiatives", "/agents", "/services"} {
		res, err := http.PostForm(ts.URL+path, url.Values{"title": {"x"}})
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusForbidden && res.StatusCode != 419 {
			t.Errorf("POST %s without token: %d, want 403/419", path, res.StatusCode)
		}
	}
}

func TestForeignHostIsRefused(t *testing.T) {
	ts := normalServer(t, filepath.Join(t.TempDir(), "hq.sqlite"))
	req, _ := http.NewRequest("GET", ts.URL+"/", nil)
	req.Host = "evil.example.com"
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusMisdirectedRequest {
		t.Fatalf("foreign host: %d", res.StatusCode)
	}
}

func TestDefaultDatabaseIsPersistentAndPrivate(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))
	p, err := databasePath("")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(p, home) || filepath.Base(p) != "hq.sqlite" {
		t.Fatalf("default path %q", p)
	}
	st, err := os.Stat(filepath.Dir(p))
	if err != nil || st.Mode().Perm() != 0o700 {
		t.Fatalf("dir: %v %v", st, err)
	}
	explicit := filepath.Join(home, "explicit", "x.sqlite")
	if q, err := databasePath(explicit); err != nil || q != explicit {
		t.Fatalf("explicit database path: %q, %v", q, err)
	}
}

func TestLoopbackOnly(t *testing.T) {
	for addr, want := range map[string]bool{"127.0.0.1:1": true, "[::1]:1": true, "localhost:1": true, "0.0.0.0:1": false, ":1": false, "192.168.1.5:1": false} {
		if loopback(addr) != want {
			t.Errorf("loopback(%q) != %v", addr, want)
		}
	}
}

func TestStaticAssetsAreNotCached(t *testing.T) {
	views, _ := fs.Sub(viewFiles, "views")
	srv, err := app.New(context.Background(), app.Config{Mode: app.ModeTest, Views: views, Static: fstest.MapFS{"app.js": {Data: []byte("x")}}}, app.Constructors{})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	rec := httptest.NewRecorder()
	srv.Handler(http.NotFoundHandler()).ServeHTTP(rec, httptest.NewRequest("GET", "/static/app.js", nil))
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q", got)
	}
}
