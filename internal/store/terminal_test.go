package store

import (
	"path/filepath"
	"testing"

	"vpscoop/internal/crypto"
)

func TestTerminalModeMigrationAndRoundTrip(t *testing.T) {
	c, err := crypto.DeriveCipher("test-password", []byte("test-salt"))
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "vault.db")
	st, err := New(path, c)
	if err != nil {
		t.Fatal(err)
	}
	input := HostInput{Name: "demo", Host: "localhost", Username: "test"}
	h, err := st.CreateHost(input)
	if err != nil || h.TerminalMode != "auto" {
		t.Fatalf("new host: %v, %q", err, h.TerminalMode)
	}
	if _, err = st.db.Exec("ALTER TABLE hosts DROP COLUMN terminal_mode"); err != nil {
		t.Fatal(err)
	}
	st.Close()
	st, err = New(path, c)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	list, err := st.ListHosts()
	if err != nil || len(list) != 1 || list[0].TerminalMode != "auto" {
		t.Fatalf("migration: %v, %v", err, list)
	}
	for _, mode := range []string{"tmux", "shell", "auto"} {
		input.TerminalMode = mode
		if _, err := st.UpdateHost(h.ID, input); err != nil {
			t.Fatal(err)
		}
		input.TerminalMode = "" // older clients omit the preference
		got, err := st.UpdateHost(h.ID, input)
		if err != nil || got.TerminalMode != mode {
			t.Fatalf("update: %v, got %q, want %q", err, got.TerminalMode, mode)
		}
	}
}
