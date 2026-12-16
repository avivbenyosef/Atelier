package delta_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"engineering.local/modules/delta"
)

// The fake can advance its frontier or forward a message without returning a receipt.
const relayCLI = `#!/bin/sh
set -eu
cd "$FAKE_DIR"
org=$FAKE_ORG
case "$*" in
  "--json org current")
    printf '{"organization":{"id":"%s"}}\n' "$org" ;;
  "--json thread create --source atelier --external-id "*" --organization $org --visibility private")
    thread=relay-$org-$7
    mkdir -p "$thread"
    if [ ! -f "$thread/next" ]; then echo 7 > "$thread/next"; fi
    printf '%s\n' "$thread" >> creates
    printf '{"thread_id":"%s"}\n' "$thread" ;;
  "--json thread watch "*" --source atelier --external-id "*)
    thread=$4
    test "$thread" = "relay-$org-$8"
    next=$(cat "$thread/next")
    turn=null
    if [ -f "$thread/turn" ]; then
      turn=$(printf '{"sequence":%s,"status":"running"}' "$(cat "$thread/turn")")
    fi
    printf '{"type":"ready","thread_id":"%s","producer":{"source":"atelier","external_id":"%s","next_sequence":%s,"turn":%s}}\n' "$thread" "$8" "$next" "$turn"
    case "$MODE" in
      superseded|interrupted)
        until [ -f "$thread/sending" ]; do sleep 0.01; done
        if [ "$MODE" = superseded ]; then
          printf '{"type":"producer.turn","sequence":%s,"status":"superseded"}\n' "$(cat "$thread/turn")"
        else
          echo '{"error":{"code":"watch_reset","retryable":true}}'
        fi ;;
    esac
    exec sleep 60 ;;
  "--json thread append "*" --source atelier --external-id "*" --producer-name Atelier --acknowledge local")
    thread=$4
    test "$thread" = "relay-$org-$8"
    seq=$(cat "$thread/next")
    read -r line
    disposition=recorded
    case "$line" in
      "{\"schemaVersion\":1,\"sequence\":$seq,\"update\":{\"sessionUpdate\":\"session_info_update\",\"title\":\"Atelier\"}}")
        test ! -f "$thread/named"
        touch "$thread/named" ;;
      "{\"schemaVersion\":1,\"sequence\":$seq,\"turnSequence\":$seq,\"update\":{\"sessionUpdate\":\"state_update\",\"state\":\"running\"}}")
        test -f "$thread/named"
        test ! -f "$thread/turn"
        if [ "$MODE" = fenced ]; then disposition=fenced; else echo "$seq" > "$thread/turn"; fi ;;
      *'"state":"idle"'*)
        turn=$(cat "$thread/turn")
        test "$line" = "{\"schemaVersion\":1,\"sequence\":$seq,\"turnSequence\":$turn,\"update\":{\"sessionUpdate\":\"state_update\",\"state\":\"idle\"}}"
        test "$seq" -eq "$((turn+1))"
        if [ "$MODE" = idle-failed ]; then exit 1; fi
        if [ "$MODE" = superseded ]; then disposition=fenced; fi
        rm "$thread/turn" ;;
      *) exit 2 ;;
    esac
    echo "$((seq+1))" > "$thread/next"
    case "$MODE:$line" in
      lost-title:*session_info_update*|lost-running:*running*|lost-idle:*idle*) exit 1 ;;
    esac
    printf '{"operation":"appended","thread_id":"%s","sequence":%s,"next_sequence":%s,"disposition":"%s"}\n' "$thread" "$seq" "$((seq+1))" "$disposition" ;;
  "--json thread send target --from "*)
    thread=$6
    test -f "$thread/turn"
    cat >> "$thread/sent"
    case "$MODE" in
      lost) exit 1 ;;
      rejected) echo '{"error":{"code":"unavailable"}}'; exit 1 ;;
      superseded|interrupted) touch "$thread/sending"; exec sleep 60 ;;
      *) printf '{"operation":"sent","thread_id":"target","sender_thread_id":"%s","message_id":"m"}\n' "$thread" ;;
    esac ;;
  *) exit 2 ;;
esac
`

func fakeRelayCLI(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("FAKE_DIR", dir)
	t.Setenv("FAKE_ORG", "org")
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	if err := os.WriteFile(filepath.Join(dir, "delta"), []byte(relayCLI), 0700); err != nil {
		t.Fatal(err)
	}
	return dir
}

func readRelayFile(t *testing.T, dir string, path ...string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(append([]string{dir}, path...)...))
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	return string(b)
}

func TestRelayBlocksChangedAudienceBeforeDelivery(t *testing.T) {
	dir := fakeRelayCLI(t)
	t.Setenv("MODE", "success")
	var relay delta.Relay
	denied := errors.New("audience changed")
	err := relay.SendChecked(t.Context(), "target", "private briefing", func(context.Context) error { return denied })
	if !errors.Is(err, denied) {
		t.Fatalf("got %v, want blocked delivery", err)
	}
	thread := strings.TrimSpace(readRelayFile(t, dir, "creates"))
	if thread == "" || readRelayFile(t, dir, thread, "sent") != "" || readRelayFile(t, dir, thread, "turn") != "" {
		t.Fatal("expected no message and an idle producer")
	}
}

func TestRelay(t *testing.T) {
	for _, tc := range []struct {
		mode     string
		want     error
		sent     bool
		newRelay bool
	}{
		{"success", nil, true, false},
		{"rejected", delta.ErrRelayRejected, true, false},
		{"lost", delta.ErrDeliveryUnknown, true, false},
		{"fenced", delta.ErrRelayUnavailable, false, false},
		{"lost-title", delta.ErrRelayUnavailable, false, true},
		{"lost-running", delta.ErrRelayUnavailable, false, false},
		{"idle-failed", nil, true, false},
		{"lost-idle", nil, true, false},
		{"superseded", delta.ErrDeliveryUnknown, true, false},
		{"interrupted", delta.ErrDeliveryUnknown, true, false},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			dir := fakeRelayCLI(t)
			t.Setenv("MODE", tc.mode)
			var relay delta.Relay
			const text = "--not-an-option\nSecond line\n"
			if err := relay.Send(t.Context(), "target", text); err != tc.want {
				t.Fatalf("got %v, want %v", err, tc.want)
			}
			created := readRelayFile(t, dir, "creates")
			thread := strings.TrimSpace(created)
			if thread == "" || strings.Contains(thread, "\n") {
				t.Fatalf("expected one producer, got %q", created)
			}
			wantSent := ""
			if tc.sent {
				wantSent = text
			}
			if got := readRelayFile(t, dir, thread, "sent"); got != wantSent {
				t.Fatalf("first send: got %q, want %q", got, wantSent)
			}

			t.Setenv("MODE", "success")
			const second = "Another explicit send"
			if err := relay.Send(t.Context(), "target", second); err != nil {
				t.Fatal(err)
			}
			if got := readRelayFile(t, dir, "creates"); tc.newRelay {
				if got == created || readRelayFile(t, dir, thread, "sent") != "" {
					t.Fatalf("uncertain title did not retire the original producer: %q", got)
				}
				thread = strings.TrimSpace(strings.TrimPrefix(got, created))
			} else if got != created {
				t.Fatalf("producer was not recovered: %q", got)
			}
			if got := readRelayFile(t, dir, thread, "sent"); got != wantSent+second {
				t.Fatalf("after recovery: got %q, want %q", got, wantSent+second)
			}
			if got := readRelayFile(t, dir, thread, "turn"); got != "" {
				t.Fatalf("turn left running: %q", got)
			}
		})
	}
}

func TestRelayOrganizationIsolation(t *testing.T) {
	dir := fakeRelayCLI(t)
	t.Setenv("MODE", "success")
	var first, second delta.Relay
	send := func(r *delta.Relay, org string) {
		t.Helper()
		t.Setenv("FAKE_ORG", org)
		if err := r.Send(t.Context(), "target", org); err != nil {
			t.Fatal(err)
		}
	}
	send(&first, "org")
	send(&first, "other")
	created := readRelayFile(t, dir, "creates")
	send(&first, "org")
	if got := readRelayFile(t, dir, "creates"); got != created {
		t.Fatalf("did not reuse org's own producer: %q", got)
	}
	send(&second, "org")
	if got := readRelayFile(t, dir, "creates"); got == created {
		t.Fatal("separate Relay instances shared a producer")
	}
}
