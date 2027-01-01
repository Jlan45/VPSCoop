package sshclient

import (
	"crypto/ed25519"
	"crypto/rand"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"vpscoop/internal/store"
)

// startSSHServer accepts password "pw" and nothing else.
func startSSHServer(t *testing.T) string {
	t.Helper()
	_, priv, _ := ed25519.GenerateKey(rand.Reader)
	signer, err := ssh.NewSignerFromKey(priv)
	if err != nil {
		t.Fatal(err)
	}
	cfg := &ssh.ServerConfig{PasswordCallback: func(_ ssh.ConnMetadata, pw []byte) (*ssh.Permissions, error) {
		if string(pw) == "pw" {
			return nil, nil
		}
		return nil, ssh.ErrNoAuth
	}}
	cfg.AddHostKey(signer)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ln.Close() })
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				_, chans, reqs, err := ssh.NewServerConn(c, cfg)
				if err != nil {
					return
				}
				go ssh.DiscardRequests(reqs)
				for ch := range chans {
					_ = ch.Reject(ssh.Prohibited, "test")
				}
			}()
		}
	}()
	return ln.Addr().String()
}

// startBlackhole accepts TCP but never speaks SSH, like a filtered port.
func startBlackhole(t *testing.T) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	var conns []net.Conn
	t.Cleanup(func() {
		_ = ln.Close()
		mu.Lock()
		defer mu.Unlock()
		for _, c := range conns {
			_ = c.Close()
		}
	})
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			mu.Lock()
			conns = append(conns, c)
			mu.Unlock()
		}
	}()
	return ln.Addr().String()
}

func hostFor(t *testing.T, id, primary string, alts ...string) store.HostWithSecrets {
	t.Helper()
	split := func(addr string) (string, int) {
		h, p, _ := net.SplitHostPort(addr)
		n, _ := strconv.Atoi(p)
		return h, n
	}
	h := store.HostWithSecrets{Password: "pw"}
	h.ID, h.Username, h.AuthType = id, "u", "password"
	h.Host.Host, h.Port = split(primary)
	for i, a := range alts {
		ah, ap := split(a)
		h.Endpoints = append(h.Endpoints, store.HostEndpoint{ID: "ep" + strconv.Itoa(i), Label: "alt" + strconv.Itoa(i), Host: ah, Port: ap})
	}
	return h
}

func testCfg(h store.HostWithSecrets) *ssh.ClientConfig {
	auth, _ := authMethods(h)
	return &ssh.ClientConfig{User: h.Username, Auth: auth, HostKeyCallback: ssh.InsecureIgnoreHostKey(), Timeout: 2 * time.Second}
}

func TestCandidateRoutes(t *testing.T) {
	h := hostFor(t, "cand", "10.0.0.1:22", "10.0.0.2:22", "10.0.0.1:22", "10.0.0.3:2222")
	routes := candidateRoutes(h)
	if len(routes) != 3 || routes[0].Addr != "10.0.0.1:22" || routes[2].Addr != "10.0.0.3:2222" {
		t.Fatalf("routes = %+v", routes)
	}
	preferredRoutes.Store("cand", "10.0.0.3:2222")
	defer preferredRoutes.Delete("cand")
	if r := candidateRoutes(h); r[0].Addr != "10.0.0.3:2222" || len(r) != 3 {
		t.Fatalf("preferred not first: %+v", r)
	}
	h.Pinned = true
	if r := candidateRoutes(h); len(r) != 1 || r[0].Addr != "10.0.0.1:22" {
		t.Fatalf("pinned: %+v", r)
	}
}

func TestDialRoutesFallsBackPastHungHandshake(t *testing.T) {
	good := startSSHServer(t)
	h := hostFor(t, "fallback", startBlackhole(t), "127.0.0.1:1", good)
	defer preferredRoutes.Delete("fallback")

	start := time.Now()
	client, route, err := dialRoutes(h.ID, candidateRoutes(h), testCfg(h))
	if err != nil {
		t.Fatal(err)
	}
	_ = client.Close()
	if route.Addr != good {
		t.Fatalf("won via %v, want %s", route, good)
	}
	// Must not wait out the blackhole's 2s handshake timeout.
	if d := time.Since(start); d > 1500*time.Millisecond {
		t.Fatalf("took %v", d)
	}
	if pref, _ := preferredRoutes.Load("fallback"); pref != good {
		t.Fatalf("preferred = %v", pref)
	}
	if r := candidateRoutes(h); r[0].Addr != good {
		t.Fatal("winner not tried first next time")
	}
}

func TestDialRoutesAllFail(t *testing.T) {
	h := hostFor(t, "", "127.0.0.1:1", startBlackhole(t))
	_, _, err := dialRoutes(h.ID, candidateRoutes(h), testCfg(h))
	if err == nil || !strings.Contains(err.Error(), "all 2 routes failed") {
		t.Fatalf("err = %v", err)
	}
}

func TestProbeRoutes(t *testing.T) {
	good := startSSHServer(t)
	h := hostFor(t, "probe", "127.0.0.1:1", good)
	defer preferredRoutes.Delete("probe")
	probes, client, err := ProbeRoutes(h)
	if err != nil {
		t.Fatal(err)
	}
	_ = client.Close()
	if len(probes) != 2 || probes[0].OK || !probes[1].OK {
		t.Fatalf("probes = %+v", probes)
	}
	if pref, _ := preferredRoutes.Load("probe"); pref != good {
		t.Fatalf("preferred = %v", pref)
	}
}

func TestSameOrigin(t *testing.T) {
	mk := func(host, origin, fwd string) *http.Request {
		r := httptest.NewRequest("GET", "http://"+host+"/api/ws/ssh/x", nil)
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		if fwd != "" {
			r.Header.Set("X-Forwarded-Host", fwd)
		}
		return r
	}
	cases := []struct {
		host, origin, fwd string
		want              bool
	}{
		{"127.0.0.1:8090", "http://127.0.0.1:8090", "", true},
		{"127.0.0.1:8090", "", "", true},
		{"127.0.0.1:8090", "http://127.0.0.1:3000", "", false},
		{"127.0.0.1:8090", "https://vps.example.com", "vps.example.com", true},
		{"vps.example.com", "https://evil.example.com", "", false},
	}
	for _, c := range cases {
		if got := sameOrigin(mk(c.host, c.origin, c.fwd)); got != c.want {
			t.Errorf("%+v: got %v", c, got)
		}
	}
}
