package sshclient

import (
	"context"
	"errors"
	"fmt"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"

	"vpscoop/internal/store"
)

// Route is one address a host can be reached at.
type Route struct {
	Label string `json:"label"`
	Addr  string `json:"addr"`
}

func (r Route) String() string {
	if r.Label == "" {
		return r.Addr
	}
	return r.Label + " (" + r.Addr + ")"
}

const primaryRouteLabel = "主地址"

// Head start each route gets before the next one is raced (happy-eyeballs style).
var routeStagger = 300 * time.Millisecond

// hostID -> addr of the last route that completed an SSH handshake.
var preferredRoutes sync.Map

func candidateRoutes(host store.HostWithSecrets) []Route {
	primary := Route{Label: primaryRouteLabel, Addr: net.JoinHostPort(host.Host.Host, strconv.Itoa(host.Port))}
	if host.Pinned {
		for _, ep := range host.Endpoints {
			if ep.Host == host.Host.Host && ep.Port == host.Port {
				primary.Label = ep.Label
				if primary.Label == "" {
					primary.Label = ep.Host
				}
				break
			}
		}
		return []Route{primary}
	}
	routes := []Route{primary}
	seen := map[string]bool{primary.Addr: true}
	for _, ep := range host.Endpoints {
		if strings.TrimSpace(ep.Host) == "" {
			continue
		}
		port := ep.Port
		if port <= 0 {
			port = 22
		}
		addr := net.JoinHostPort(ep.Host, strconv.Itoa(port))
		if seen[addr] {
			continue
		}
		seen[addr] = true
		label := ep.Label
		if label == "" {
			label = ep.Host
		}
		routes = append(routes, Route{Label: label, Addr: addr})
	}
	if pref, ok := preferredRoutes.Load(host.ID); ok && host.ID != "" {
		for i, r := range routes {
			if r.Addr == pref.(string) && i > 0 {
				routes = append([]Route{r}, append(routes[:i:i], routes[i+1:]...)...)
				break
			}
		}
	}
	return routes
}

// dialOne bounds both TCP connect and the SSH handshake, which ssh.Dial does not.
func dialOne(ctx context.Context, route Route, cfg *ssh.ClientConfig) (*ssh.Client, error) {
	timeout := cfg.Timeout
	if timeout <= 0 {
		timeout = 12 * time.Second
	}
	d := net.Dialer{Timeout: timeout, KeepAlive: 30 * time.Second}
	conn, err := d.DialContext(ctx, "tcp", route.Addr)
	if err != nil {
		return nil, err
	}
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	_ = conn.SetDeadline(time.Now().Add(timeout))
	c, chans, reqs, err := ssh.NewClientConn(conn, route.Addr, cfg)
	if !stop() {
		if err == nil {
			_ = c.Close()
		}
		return nil, context.Canceled
	}
	if err != nil {
		_ = conn.Close()
		return nil, err
	}
	_ = conn.SetDeadline(time.Time{})
	return ssh.NewClient(c, chans, reqs), nil
}

func dialRoutes(hostID string, routes []Route, cfg *ssh.ClientConfig) (*ssh.Client, Route, error) {
	if len(routes) == 0 {
		return nil, Route{}, errors.New("no address configured")
	}
	remember := func(r Route) {
		if hostID != "" {
			preferredRoutes.Store(hostID, r.Addr)
		}
	}
	if len(routes) == 1 {
		client, err := dialOne(context.Background(), routes[0], cfg)
		if err != nil {
			return nil, routes[0], fmt.Errorf("ssh dial %s: %w", routes[0].Addr, err)
		}
		remember(routes[0])
		return client, routes[0], nil
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	type result struct {
		idx    int
		client *ssh.Client
		err    error
	}
	results := make(chan result, len(routes))
	next, pending := 0, 0
	launch := func() {
		i := next
		next++
		pending++
		go func() {
			c, err := dialOne(ctx, routes[i], cfg)
			results <- result{i, c, err}
		}()
	}
	launch()
	timer := time.NewTimer(routeStagger)
	defer timer.Stop()

	errs := make([]string, 0, len(routes))
	for pending > 0 {
		select {
		case <-timer.C:
			if next < len(routes) {
				launch()
				timer.Reset(routeStagger)
			}
		case r := <-results:
			pending--
			if r.err == nil {
				cancel()
				go func(n int) {
					for ; n > 0; n-- {
						if late := <-results; late.client != nil {
							_ = late.client.Close()
						}
					}
				}(pending)
				remember(routes[r.idx])
				return r.client, routes[r.idx], nil
			}
			errs = append(errs, fmt.Sprintf("%s: %v", routes[r.idx], r.err))
			// A fast failure should not make the next route wait out its stagger.
			if next < len(routes) {
				launch()
				timer.Reset(routeStagger)
			}
		}
	}
	return nil, Route{}, fmt.Errorf("ssh dial: all %d routes failed: %s", len(routes), strings.Join(errs, "; "))
}

// RouteProbe is the outcome of handshaking one route.
type RouteProbe struct {
	Route
	OK        bool   `json:"ok"`
	LatencyMs int64  `json:"latencyMs"`
	Error     string `json:"error,omitempty"`
}

// ProbeRoutes handshakes every route in parallel, remembers the fastest as preferred
// and returns its client (caller closes). err is set only when every route failed.
func ProbeRoutes(host store.HostWithSecrets) ([]RouteProbe, *ssh.Client, error) {
	auth, err := authMethods(host)
	if err != nil {
		return nil, nil, err
	}
	cfg := &ssh.ClientConfig{
		User:            host.Username,
		Auth:            auth,
		HostKeyCallback: ssh.InsecureIgnoreHostKey(),
		Timeout:         12 * time.Second,
	}
	routes := candidateRoutes(host)
	probes := make([]RouteProbe, len(routes))
	clients := make([]*ssh.Client, len(routes))
	var wg sync.WaitGroup
	for i, r := range routes {
		wg.Add(1)
		go func() {
			defer wg.Done()
			start := time.Now()
			c, err := dialOne(context.Background(), r, cfg)
			probes[i] = RouteProbe{Route: r, LatencyMs: time.Since(start).Milliseconds()}
			if err != nil {
				probes[i].Error = err.Error()
				return
			}
			probes[i].OK = true
			clients[i] = c
		}()
	}
	wg.Wait()

	best := -1
	for i, p := range probes {
		if p.OK && (best < 0 || p.LatencyMs < probes[best].LatencyMs) {
			best = i
		}
	}
	for i, c := range clients {
		if c != nil && i != best {
			_ = c.Close()
		}
	}
	if best < 0 {
		errs := make([]string, 0, len(probes))
		for _, p := range probes {
			errs = append(errs, fmt.Sprintf("%s: %s", p.Route, p.Error))
		}
		return probes, nil, fmt.Errorf("ssh dial: all %d routes failed: %s", len(probes), strings.Join(errs, "; "))
	}
	if host.ID != "" {
		preferredRoutes.Store(host.ID, probes[best].Addr)
	}
	return probes, clients[best], nil
}
