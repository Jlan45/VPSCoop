package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"vpscoop/internal/monitor"
	"vpscoop/internal/store"
)

func (s *Server) registerMonitorRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/monitor/snapshot", s.requireInit(s.handleMonitorSnapshot))
	mux.HandleFunc("GET /api/monitor/stream", s.requireInit(s.handleMonitorStream))
	mux.HandleFunc("POST /api/monitor/pause", s.requireInit(s.handleMonitorPause))
	mux.HandleFunc("GET /api/monitor/hosts/{id}/history", s.requireInit(s.handleMonitorHistory))

	mux.HandleFunc("POST /api/monitor/hosts/{id}/inspect", s.requireInit(s.handleMonitorInspect))
	mux.HandleFunc("POST /api/monitor/hosts/{id}/process/kill", s.requireInit(s.handleMonitorKillProcess))
	mux.HandleFunc("POST /api/monitor/hosts/{id}/docker/action", s.requireInit(s.handleMonitorDockerAction))
	mux.HandleFunc("GET /api/monitor/hosts/{id}/docker/{containerId}/logs", s.requireInit(s.handleMonitorDockerLogs))

	mux.HandleFunc("GET /api/monitor/alerts/config", s.requireInit(s.handleGetAlertConfig))
	mux.HandleFunc("PUT /api/monitor/alerts/config", s.requireInit(s.handleSaveAlertConfig))
	mux.HandleFunc("POST /api/monitor/alerts/test", s.requireInit(s.handleTestAlert))
	mux.HandleFunc("GET /api/monitor/alerts/events", s.requireInit(s.handleListAlertEvents))

	// Agent push ingestion (authenticated via per-host Bearer token, no session cookie needed)
	mux.HandleFunc("POST /api/monitor/agent/push", s.handleAgentPush)
	mux.HandleFunc("GET /api/monitor/hosts/{id}/agent/info", s.requireInit(s.handleGetAgentInfo))
	mux.HandleFunc("POST /api/monitor/hosts/{id}/agent/install", s.requireInit(s.handleInstallAgent))
	mux.HandleFunc("POST /api/monitor/hosts/{id}/agent/uninstall", s.requireInit(s.handleUninstallAgent))
}

func (s *Server) remoteStore() *store.RemoteStore {
	s.mu.RLock()
	st := s.store
	s.mu.RUnlock()
	rs, _ := st.(*store.RemoteStore)
	return rs
}

func (s *Server) handleMonitorSnapshot(w http.ResponseWriter, r *http.Request) {
	if rs := s.remoteStore(); rs != nil {
		var snap monitor.SnapshotPayload
		if err := rs.GetRemoteJSON("/api/monitor/snapshot", &snap); err != nil {
			writeError(w, http.StatusBadGateway, "远程监控快照获取失败: "+err.Error())
			return
		}
		snap.Capabilities = s.monitorMgr.Capabilities()
		writeJSON(w, http.StatusOK, snap)
		return
	}
	writeJSON(w, http.StatusOK, s.monitorMgr.Snapshot())
}

func (s *Server) handleMonitorPause(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Paused bool `json:"paused"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if rs := s.remoteStore(); rs != nil {
		var out map[string]any
		if err := rs.PostRemoteJSON("/api/monitor/pause", body, &out); err != nil {
			writeError(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, out)
		return
	}
	s.monitorMgr.SetPaused(body.Paused)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "paused": body.Paused})
}

func (s *Server) handleMonitorStream(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "streaming unsupported")
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	// Remote mode: proxy the remote server's SSE stream directly without duplicating SSH connections.
	if rs := s.remoteStore(); rs != nil {
		resp, err := rs.OpenRemoteStream(r.Context(), "/api/monitor/stream")
		if err != nil {
			fmt.Fprintf(w, "event: error\ndata: %q\n\n", err.Error())
			flusher.Flush()
			return
		}
		defer resp.Body.Close()
		buf := make([]byte, 8192)
		for {
			n, readErr := resp.Body.Read(buf)
			if n > 0 {
				if _, writeErr := w.Write(buf[:n]); writeErr != nil {
					return
				}
				flusher.Flush()
			}
			if readErr != nil {
				if readErr != io.EOF {
					return
				}
				return
			}
		}
	}

	ch, unsub := s.monitorMgr.Subscribe()
	defer unsub()

	// Send initial full snapshot
	snap := s.monitorMgr.Snapshot()
	if b, err := json.Marshal(snap); err == nil {
		fmt.Fprintf(w, "event: snapshot\ndata: %s\n\n", b)
		flusher.Flush()
	}

	heartbeat := time.NewTicker(20 * time.Second)
	defer heartbeat.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-heartbeat.C:
			fmt.Fprint(w, ": ping\n\n")
			flusher.Flush()
		case hm := <-ch:
			if b, err := json.Marshal(hm); err == nil {
				fmt.Fprintf(w, "event: metric\ndata: %s\n\n", b)
				flusher.Flush()
			}
		}
	}
}

func (s *Server) handleMonitorHistory(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	rng := strings.TrimSpace(r.URL.Query().Get("range"))
	if rng == "" {
		rng = "24h"
	}

	if rs := s.remoteStore(); rs != nil {
		var out map[string]any
		path := "/api/monitor/hosts/" + url.PathEscape(id) + "/history?range=" + url.QueryEscape(rng)
		if err := rs.GetRemoteJSON(path, &out); err != nil {
			writeError(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, out)
		return
	}

	span := 24 * time.Hour
	if rng == "7d" {
		span = 7 * 24 * time.Hour
	} else if rng == "1h" {
		span = time.Hour
	}
	pts, err := s.monitorMgr.QueryHistory(id, span)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"hostId": id,
		"range":  rng,
		"points": pts,
	})
}

func (s *Server) handleMonitorInspect(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	endpointID := r.URL.Query().Get("endpointId")
	host, err := s.store.GetHostWithEndpoint(id, endpointID)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "host not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	res, err := monitor.InspectHost(host)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleMonitorKillProcess(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		PID    int    `json:"pid"`
		Signal string `json:"signal"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	host, err := s.store.GetHostWithSecrets(id)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "host not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := monitor.KillProcess(host, body.PID, body.Signal); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleMonitorDockerAction(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		ContainerID string `json:"containerId"`
		Action      string `json:"action"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	host, err := s.store.GetHostWithSecrets(id)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "host not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := monitor.DockerAction(host, body.ContainerID, body.Action); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleMonitorDockerLogs(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	containerID := r.PathValue("containerId")
	tail, _ := strconv.Atoi(r.URL.Query().Get("tail"))
	host, err := s.store.GetHostWithSecrets(id)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "host not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	logs, err := monitor.DockerLogs(host, containerID, tail)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"logs": logs})
}

func (s *Server) handleGetAlertConfig(w http.ResponseWriter, r *http.Request) {
	if rs := s.remoteStore(); rs != nil {
		var cfg monitor.AlertConfig
		if err := rs.GetRemoteJSON("/api/monitor/alerts/config", &cfg); err != nil {
			writeError(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, cfg)
		return
	}
	writeJSON(w, http.StatusOK, s.monitorMgr.LoadAlertConfig())
}

func (s *Server) handleSaveAlertConfig(w http.ResponseWriter, r *http.Request) {
	var cfg monitor.AlertConfig
	if err := json.NewDecoder(r.Body).Decode(&cfg); err != nil {
		writeError(w, http.StatusBadRequest, "invalid alert config")
		return
	}
	if rs := s.remoteStore(); rs != nil {
		var out map[string]any
		if err := rs.PutRemoteJSON("/api/monitor/alerts/config", cfg, &out); err != nil {
			writeError(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, out)
		return
	}
	if err := s.monitorMgr.SaveAlertConfig(cfg); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleTestAlert(w http.ResponseWriter, r *http.Request) {
	var cfg monitor.AlertConfig
	if err := json.NewDecoder(r.Body).Decode(&cfg); err != nil {
		writeError(w, http.StatusBadRequest, "invalid alert config")
		return
	}
	if rs := s.remoteStore(); rs != nil {
		var out map[string]any
		if err := rs.PostRemoteJSON("/api/monitor/alerts/test", cfg, &out); err != nil {
			writeError(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, out)
		return
	}
	ev := monitor.AlertEvent{
		HostID:    "test",
		HostName:  "VPSCoop",
		Kind:      "test",
		Severity:  "info",
		Message:   "这是一条来自 VPSCoop 实时监控面板的测试告警通知。",
		CreatedAt: time.Now().Unix(),
	}
	if err := monitor.SendAlertNotification(nil, cfg, ev); err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleListAlertEvents(w http.ResponseWriter, r *http.Request) {
	if rs := s.remoteStore(); rs != nil {
		var out map[string]any
		if err := rs.GetRemoteJSON("/api/monitor/alerts/events", &out); err != nil {
			writeError(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, out)
		return
	}
	evs, err := s.monitorMgr.ListAlertEvents(100)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"events": evs})
}

func (s *Server) handleAgentPush(w http.ResponseWriter, r *http.Request) {
	s.mu.RLock()
	st := s.store
	s.mu.RUnlock()
	if st == nil {
		writeError(w, http.StatusLocked, "server locked")
		return
	}

	var payload monitor.AgentPushPayload
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&payload); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}

	auth := strings.TrimSpace(r.Header.Get("Authorization"))
	token := strings.TrimSpace(strings.TrimPrefix(auth, "Bearer "))
	if !s.monitorMgr.VerifyAgentToken(payload.HostID, token) {
		writeError(w, http.StatusUnauthorized, "invalid agent token")
		return
	}

	s.monitorMgr.RecordAgentPush(payload)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) defaultServerBaseURL(r *http.Request) string {
	if rs := s.remoteStore(); rs != nil {
		return rs.BaseURL()
	}
	scheme := "http"
	if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}

func (s *Server) handleGetAgentInfo(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	serverURL := strings.TrimSpace(r.URL.Query().Get("serverUrl"))
	if serverURL == "" {
		serverURL = s.defaultServerBaseURL(r)
	}
	serverURL = strings.TrimRight(serverURL, "/")

	var token string
	if rs := s.remoteStore(); rs != nil {
		var remoteInfo struct {
			Token string `json:"token"`
		}
		if err := rs.GetRemoteJSON("/api/monitor/hosts/"+url.PathEscape(id)+"/agent/info", &remoteInfo); err == nil && remoteInfo.Token != "" {
			token = remoteInfo.Token
		}
	}
	if token == "" {
		token = s.monitorMgr.AgentTokenForHost(id)
	}

	repo := getUpdateRepo()
	oneLiner := fmt.Sprintf(
		`curl -fsSL "https://github.com/%s/releases/latest/download/vpscoop-agent-linux-$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')" -o /usr/local/bin/vpscoop-agent && chmod +x /usr/local/bin/vpscoop-agent && /usr/local/bin/vpscoop-agent --server %q --host-id %q --token %q`,
		repo, serverURL, id, token,
	)
	psQuote := func(v string) string {
		return "'" + strings.ReplaceAll(v, "'", "''") + "'"
	}
	windowsOneLiner := fmt.Sprintf(
		`$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') {'arm64'} else {'amd64'}; $dir = Join-Path $env:LOCALAPPDATA 'VPSCoop'; New-Item -ItemType Directory -Force -Path $dir | Out-Null; $exe = Join-Path $dir 'vpscoop-agent.exe'; Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/%s/releases/latest/download/vpscoop-agent-windows-$arch.exe" -OutFile $exe; & $exe --server %s --host-id %s --token %s`,
		repo, psQuote(serverURL), psQuote(id), psQuote(token),
	)

	writeJSON(w, http.StatusOK, map[string]any{
		"hostId":          id,
		"token":           token,
		"serverUrl":       serverURL,
		"oneLiner":        oneLiner,
		"windowsOneLiner": windowsOneLiner,
		"repo":            repo,
	})
}

func (s *Server) handleInstallAgent(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var body struct {
		ServerURL string `json:"serverUrl"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	serverURL := strings.TrimRight(strings.TrimSpace(body.ServerURL), "/")
	if serverURL == "" {
		serverURL = s.defaultServerBaseURL(r)
	}

	host, err := s.store.GetHostWithSecrets(id)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "host not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	var token string
	if rs := s.remoteStore(); rs != nil {
		var remoteInfo struct {
			Token string `json:"token"`
		}
		if err := rs.GetRemoteJSON("/api/monitor/hosts/"+url.PathEscape(id)+"/agent/info", &remoteInfo); err == nil && remoteInfo.Token != "" {
			token = remoteInfo.Token
		}
	}
	if token == "" {
		token = s.monitorMgr.AgentTokenForHost(id)
	}

	out, err := monitor.InstallAgentViaSSH(host, serverURL, token, getUpdateRepo())
	if err != nil {
		writeError(w, http.StatusBadGateway, fmt.Sprintf("探针安装失败: %v\n%s", err, out))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"output":    out,
		"serverUrl": serverURL,
	})
}

func (s *Server) handleUninstallAgent(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	host, err := s.store.GetHostWithSecrets(id)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "host not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	out, err := monitor.UninstallAgentViaSSH(host)
	if err != nil {
		writeError(w, http.StatusBadGateway, fmt.Sprintf("探针卸载失败: %v\n%s", err, out))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "output": out})
}
