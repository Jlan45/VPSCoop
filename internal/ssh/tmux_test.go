package sshclient

import (
	"encoding/hex"
	"errors"
	"os/exec"
	"strings"
	"testing"

	"vpscoop/internal/store"
)

func testHost() store.HostWithSecrets {
	return store.HostWithSecrets{Host: store.Host{ID: "test", Username: "user", Host: "localhost", Port: 22}}
}

func TestTmuxScope(t *testing.T) {
	h := testHost()
	scope := terminalScope(h, "primary")
	tab := "test / '$()"
	name := scopedName(scope, tab)
	if !validTarget(scope, name) || scopedName(scope, tab) != name || scopedName(scope, "other") == name {
		t.Fatal(name)
	}
	if validTarget(terminalScope(h, "backup"), name) {
		t.Fatal("accepted a different endpoint")
	}
	for _, modify := range []func(*store.HostWithSecrets){
		func(h *store.HostWithSecrets) { h.Username = "admin" },
		func(h *store.HostWithSecrets) { h.Port++ },
		func(h *store.HostWithSecrets) { h.Host.Host = "elsewhere" },
		func(h *store.HostWithSecrets) { h.ID = "other" },
	} {
		other := h
		modify(&other)
		if validTarget(terminalScope(other, "primary"), name) {
			t.Fatal("accepted a different target")
		}
	}
	label := "状态 | $() '"
	out := "unrelated|1|1|2|\n" + name + "|100|1|2|b" + hex.EncodeToString([]byte(label)) + "\n" + name + "|invalid|0|1|"
	list := parseSessions(out, scope)
	if len(list) != 1 || list[0].Label != label || list[0].Attached != 1 || list[0].Windows != 2 {
		t.Fatal(list)
	}
}

func TestTmuxAllowlist(t *testing.T) {
	scope := terminalScope(testHost(), "")
	id := scopedName(scope, "one")
	for _, r := range []TmuxRequest{
		{ID: id, Action: "kill"},
		{ID: id + "; quit", Action: "kill", Confirm: true},
		{ID: id[:len(id)-2], Action: "kill", Confirm: true},
		{ID: id, Action: "kill-server", Confirm: true},
		{ID: id, Action: "rename", Label: "line\nbreak"},
		{ID: id, Action: "rename", Label: strings.Repeat("a", 49)},
		{ID: id, Action: "rename", Label: " "},
		{ID: "", Action: "preview"},
	} {
		if _, err := tmuxScript(scope, r); !errors.Is(err, ErrInvalidTmux) {
			t.Fatalf("unexpectedly accepted %+v", r)
		}
	}
	if _, _, err := NewManager().getOrCreate("x", testHost(), 80, 25, TerminalOptions{ReadOnly: true}, nil); !errors.Is(err, ErrInvalidTmux) {
		t.Fatalf("observer must specify an existing target: %v", err)
	}
}

func TestAttachCommandQuotesTarget(t *testing.T) {
	id := scopedName(terminalScope(testHost(), ""), "demo")
	if got, want := attachCommand(id, false), tmux+" attach-session -t '="+id+"'"; got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
	if got := attachCommand(id, true); !strings.Contains(got, " -r -t '=") {
		t.Fatalf("read-only attach %q", got)
	}
}

func TestTmuxLocalLifecycle(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("tmux not installed")
	}
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("sh not installed")
	}
	t.Setenv("TMUX_TMPDIR", t.TempDir())
	t.Setenv("TMUX", "")
	t.Setenv("SHELL", "/bin/sh")
	scope := terminalScope(testHost(), "")
	id := scopedName(scope, "demo")
	run := func(script string) string {
		t.Helper()
		cmd := exec.Command("sh", "-s")
		cmd.Stdin = strings.NewReader(script + "\n")
		buf, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("%s: %s: %v", script, buf, err)
		}
		return strings.TrimSuffix(string(buf), "\n")
	}
	action := func(req TmuxRequest) string {
		t.Helper()
		script, err := tmuxScript(scope, req)
		if err != nil {
			t.Fatal(err)
		}
		return run(script)
	}
	if got := action(TmuxRequest{Action: "list"}); got != "" {
		t.Fatal(got)
	}
	defer exec.Command("tmux", "-L", "vpscoop", "kill-session", "-t", "="+id).Run()
	run(createTmuxScript(id, 80, 24))
	run(createTmuxScript(id, 80, 24))
	// The wheel must scroll tmux history rather than reach the shell as arrow keys.
	if got := run(tmux + " show-options -gv mouse"); got != "on" {
		t.Fatalf("mouse %q", got)
	}
	if got := run(tmux + " display-message -p -t =" + id + ": '#{history_limit}'"); got != "50000" {
		t.Fatalf("history limit %q", got)
	}
	if got := run(tmux + " list-keys -T root"); !strings.Contains(got, "alternate_on") {
		t.Fatalf("wheel binding %q", got)
	}
	label := "发布 | 日志 ' #{}"
	action(TmuxRequest{ID: id, Action: "rename", Label: label})
	sessions := parseSessions(action(TmuxRequest{Action: "list"}), scope)
	if len(sessions) != 1 || sessions[0].Label != label {
		t.Fatal(sessions)
	}
	if cwd := action(TmuxRequest{ID: id, Action: "cwd"}); !strings.HasPrefix(cwd, "/") {
		t.Fatal(cwd)
	}
	for _, op := range []string{"split-horizontal", "split-vertical", "next-pane", "preview"} {
		action(TmuxRequest{ID: id, Action: op})
	}
	if count := run(tmux + " display-message -p -t =" + id + ": '#{window_panes}'"); count != "3" {
		t.Fatalf("pane count %s", count)
	}
	action(TmuxRequest{ID: id, Action: "kill", Confirm: true})
	if got := action(TmuxRequest{Action: "list"}); got != "" {
		t.Fatal(got)
	}
}
