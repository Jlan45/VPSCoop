package api

import (
	"encoding/json"
	"net"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/gorilla/websocket"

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
	_, port, err := net.SplitHostPort(addr)
	if err != nil || port == "" {
		port = strings.TrimPrefix(addr, ":")
	}
	if port == "" {
		port = "8090"
	}
	return "http://127.0.0.1:" + port + "/mcp"
}

func (s *Server) handleAgentStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.agentMgr.Status())
}

func (s *Server) handleAgentWS(w http.ResponseWriter, r *http.Request) {
	token, err := s.ensureMCPToken()
	if err != nil || token == "" {
		writeError(w, http.StatusInternalServerError, "mcp token unavailable")
		return
	}

	if err := s.agentMgr.EnsureStarted(s.localMCPURL(), token); err != nil {
		writeError(w, http.StatusServiceUnavailable, err.Error())
		return
	}

	conn, err := sshclient.Upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	subCh, unsub := s.agentMgr.Subscribe()
	defer unsub()

	readyMsg, _ := json.Marshal(map[string]any{"type": "agent_ready"})
	_ = conn.WriteMessage(websocket.TextMessage, readyMsg)

	done := make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case msg, ok := <-subCh:
				if !ok {
					return
				}
				_ = conn.SetWriteDeadline(time.Now().Add(15 * time.Second))
				if err := conn.WriteMessage(websocket.TextMessage, msg); err != nil {
					return
				}
			case <-ticker.C:
				_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
				if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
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
		if err := s.agentMgr.SendCommand(payload); err != nil {
			errMsg, _ := json.Marshal(map[string]any{
				"type":  "agent_error",
				"error": err.Error(),
			})
			_ = conn.WriteMessage(websocket.TextMessage, errMsg)
		}
	}
	<-done
}
