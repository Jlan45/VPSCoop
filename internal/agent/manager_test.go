package agent

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func writeFakePi(t *testing.T, body string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "pi")
	if err := os.WriteFile(p, []byte("#!/bin/sh\n"+body+"\n"), 0755); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestEnsureStartedReportsInstantExit127(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fake")
	}
	t.Setenv("HOME", t.TempDir())
	t.Setenv("VPSCOOP_PI_BIN", writeFakePi(t, `echo "env: 'node': No such file or directory" >&2; exit 127`))
	m := NewManager(t.TempDir())
	err := m.EnsureStarted("http://127.0.0.1:1/mcp", "tok")
	if err == nil || !strings.Contains(err.Error(), "exit 127") || !strings.Contains(err.Error(), "'node'") {
		t.Fatalf("err = %v", err)
	}
	if m.Status().Running {
		t.Fatal("still marked running")
	}
	if err := m.SendCommand([]byte(`{"type":"get_state"}`)); !errors.Is(err, ErrNotRunning) {
		t.Fatalf("SendCommand err = %v", err)
	}
}

func TestEnsureStartedKeepsRunningProcess(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fake")
	}
	t.Setenv("HOME", t.TempDir())
	t.Setenv("VPSCOOP_PI_BIN", writeFakePi(t, `while read -r line; do echo "{\"type\":\"response\"}"; done`))
	m := NewManager(t.TempDir())
	defer m.Stop()
	ch, unsub := m.Subscribe()
	defer unsub()
	if err := m.EnsureStarted("http://127.0.0.1:1/mcp", "tok"); err != nil {
		t.Fatal(err)
	}
	if err := m.SendCommand([]byte(`{"type":"get_state"}`)); err != nil {
		t.Fatal(err)
	}
	if got := string(<-ch); !strings.Contains(got, "response") {
		t.Fatal(got)
	}
}

func TestAugmentedPathFindsNodeFromStrippedPath(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node not installed")
	}
	t.Setenv("PATH", "/usr/bin:/bin")
	t.Setenv("VPSCOOP_NODE_BIN", node)
	if _, err := lookPathIn("node", augmentedPath()); err != nil {
		t.Fatalf("node not found in %s", augmentedPath())
	}
}

func TestWithPathReplaces(t *testing.T) {
	env := withPath([]string{"A=1", "PATH=/x", "B=2"}, "/y")
	if strings.Join(env, ",") != "A=1,B=2,PATH=/y" {
		t.Fatal(env)
	}
}
