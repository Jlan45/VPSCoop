package api

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"vpscoop/internal/store"
)

func TestTerminalAPI(t *testing.T) {
	s := &Server{dataDir: t.TempDir(), sessionSecret: []byte("test")}
	setup := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		defer close(done)
		s.handleAuthSetup(setup, httptest.NewRequest("POST", "/api/auth/setup", strings.NewReader(`{"passphrase":"test-password"}`)))
	}()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("setup did not complete")
	}
	if setup.Code != http.StatusOK {
		t.Fatal(setup.Body.String())
	}
	defer s.store.Close()
	h, err := s.store.CreateHost(store.HostInput{Name: "test", Host: "example.invalid", Endpoints: []store.HostEndpoint{{ID: "alt", Host: "other.invalid", Port: 2022}}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := terminalHost(s.store, h.ID, "deleted"); !errors.Is(err, store.ErrNotFound) {
		t.Fatal("unknown endpoint fell back to primary")
	}
	if alt, err := terminalHost(s.store, h.ID, "alt"); err != nil || alt.Host.Host != "other.invalid" || alt.Port != 2022 {
		t.Fatalf("alternate endpoint: %v", err)
	}
	mux := http.NewServeMux()
	s.RegisterRoutes(mux)
	for _, auth := range []bool{false, true} {
		r := httptest.NewRequest("POST", "/api/hosts/"+h.ID+"/tmux", strings.NewReader(`{"action":"kill","id":"default","confirm":true}`))
		r.Header.Set("Content-Type", "application/json")
		want := http.StatusUnauthorized
		if auth {
			r.AddCookie(setup.Result().Cookies()[0])
			want = http.StatusBadRequest
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, r)
		if rec.Code != want {
			t.Fatalf("authentication=%v, status=%d, want %d", auth, rec.Code, want)
		}
	}
}
