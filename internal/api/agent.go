package api

import (
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"

	"vpscoop/internal/agent"
	sshclient "vpscoop/internal/ssh"
)

func (s *Server) localMCPURL() string {
	s.mu.RLock()
	addr := strings.TrimSpace(s.listenAddr)
	s.mu.RUnlock()
	if addr == "" {
		addr = strings.TrimSpace(os.Getenv("VPSCOOP_ADDR"))
	}
	if addr == "" {
		addr = ":8090"
	}
	host, port, err := net.SplitHostPort(addr)
	if err != nil || port == "" {
		host, port = "", strings.TrimPrefix(addr, ":")
	}
	if port == "" {
		port = "8090"
	}
	// A server bound to one specific IP is not reachable via 127.0.0.1.
	target := "127.0.0.1"
	if ip := net.ParseIP(host); ip != nil && !ip.IsUnspecified() {
		target = ip.String()
	} else if host != "" && ip == nil && host != "localhost" {
		target = host
	}
	return "http://" + net.JoinHostPort(target, port) + "/mcp"
}

func (s *Server) handleAgentStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.agentMgr.Status())
}

func (s *Server) handleAgentWS(w http.ResponseWriter, r *http.Request) {
	conn, err := sshclient.Upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	var writeMu sync.Mutex
	write := func(msgType int, data []byte) error {
		writeMu.Lock()
		defer writeMu.Unlock()
		_ = conn.SetWriteDeadline(time.Now().Add(15 * time.Second))
		return conn.WriteMessage(msgType, data)
	}
	sendErr := func(err error) {
		msg, _ := json.Marshal(map[string]any{"type": "agent_error", "error": err.Error()})
		_ = write(websocket.TextMessage, msg)
	}
	start := func() error {
		token, err := s.ensureMCPToken()
		if err != nil || token == "" {
			return errors.New("mcp token unavailable")
		}
		return s.agentMgr.EnsureStarted(s.localMCPURL(), token)
	}

	// Subscribe before starting so an instant exit is not missed.
	subCh, unsub := s.agentMgr.Subscribe()
	defer unsub()

	if err := start(); err != nil {
		sendErr(err)
		_ = write(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, "agent start failed"))
		return
	}

	readyMsg, _ := json.Marshal(map[string]any{"type": "agent_ready"})
	_ = write(websocket.TextMessage, readyMsg)

	done := make(chan struct{})
	quit := make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-quit:
				return
			case msg, ok := <-subCh:
				if !ok {
					return
				}
				if err := write(websocket.TextMessage, msg); err != nil {
					return
				}
			case <-ticker.C:
				if err := write(websocket.PingMessage, nil); err != nil {
					return
				}
			}
		}
	}()

	for {
		msgType, payload, err := conn.ReadMessage()
		if err != nil {
			break
		}
		if msgType != websocket.TextMessage {
			continue
		}
		err = s.agentMgr.SendCommand(payload)
		if errors.Is(err, agent.ErrNotRunning) {
			// pi died since the last command: restart it (session resumes via --continue).
			if err = start(); err == nil {
				readyMsg, _ := json.Marshal(map[string]any{"type": "agent_ready", "restarted": true})
				_ = write(websocket.TextMessage, readyMsg)
				err = s.agentMgr.SendCommand(payload)
			}
		}
		if err != nil {
			sendErr(err)
		}
	}
	close(quit)
	<-done
}
