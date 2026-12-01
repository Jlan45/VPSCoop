package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"vpscoop/internal/store"
)

type savedRemoteConfig struct {
	URL string `json:"url"`
}

func (s *Server) savedRemoteURL() string {
	raw, err := os.ReadFile(filepath.Join(s.dataDir, "remote.json"))
	if err != nil {
		return ""
	}
	var cfg savedRemoteConfig
	if json.Unmarshal(raw, &cfg) != nil {
		return ""
	}
	return strings.TrimSpace(cfg.URL)
}

func (s *Server) saveRemoteURL(u string) {
	b, _ := json.MarshalIndent(savedRemoteConfig{URL: u}, "", "  ")
	_ = os.WriteFile(filepath.Join(s.dataDir, "remote.json"), b, 0600)
}

func (s *Server) registerRemoteSyncRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/auth/remote", s.handleAuthRemote)

	mux.HandleFunc("GET /api/hosts/{id}/secrets", s.requireInit(s.handleGetHostSecrets))
	mux.HandleFunc("POST /api/hosts/{id}/touch", s.requireInit(s.handleTouchHost))
	mux.HandleFunc("POST /api/hosts/{id}/set-key-auth", s.requireInit(s.handleSetHostKeyAuth))
	mux.HandleFunc("POST /api/hosts/{id}/endpoints", s.requireInit(s.handleUpsertHostEndpoint))
	mux.HandleFunc("PUT /api/hosts/{id}/specs", s.requireInit(s.handleUpdateHostSpecs))
	mux.HandleFunc("PUT /api/hosts/{id}/region", s.requireInit(s.handleUpdateHostRegion))
	mux.HandleFunc("POST /api/hosts/{id}/tags", s.requireInit(s.handleMergeHostTags))

	mux.HandleFunc("GET /api/invoices", s.requireInit(s.handleListInvoices))
	mux.HandleFunc("GET /api/invoices/{id}", s.requireInit(s.handleGetInvoice))

	mux.HandleFunc("GET /api/settings/kv/{key}", s.requireInit(s.handleGetSettingKV))
	mux.HandleFunc("PUT /api/settings/kv/{key}", s.requireInit(s.handleSetSettingKV))
	mux.HandleFunc("GET /api/meta/{key}", s.requireInit(s.handleGetMetaKV))
	mux.HandleFunc("PUT /api/meta/{key}", s.requireInit(s.handleSetMetaKV))
}

func (s *Server) handleAuthRemote(w http.ResponseWriter, r *http.Request) {
	var body struct {
		URL        string `json:"url"`
		Passphrase string `json:"passphrase"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if strings.TrimSpace(body.URL) == "" || body.Passphrase == "" {
		writeError(w, http.StatusBadRequest, "远程服务地址和主密钥不能为空")
		return
	}

	rs, err := store.NewRemoteStore(body.URL, body.Passphrase)
	if err != nil {
		writeError(w, http.StatusUnauthorized, err.Error())
		return
	}

	s.mu.Lock()
	if s.store != nil {
		_ = s.store.Close()
	}
	s.store = rs
	s.mu.Unlock()

	if s.monitorMgr != nil {
		s.monitorMgr.StopAll()
	}
	s.saveRemoteURL(rs.BaseURL())
	s.issueSessionCookie(w, r)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":            true,
		"initialized":   true,
		"unlocked":      true,
		"authenticated": true,
		"remoteMode":    true,
		"remoteUrl":     rs.BaseURL(),
	})
}

func (s *Server) handleGetHostSecrets(w http.ResponseWriter, r *http.Request) {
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
	writeJSON(w, http.StatusOK, host)
}

func (s *Server) handleTouchHost(w http.ResponseWriter, r *http.Request) {
	s.store.TouchLastConnected(r.PathValue("id"))
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleSetHostKeyAuth(w http.ResponseWriter, r *http.Request) {
	var body struct {
		KeyID string `json:"keyId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.KeyID == "" {
		writeError(w, http.StatusBadRequest, "keyId is required")
		return
	}
	if err := s.store.SetHostKeyAuth(r.PathValue("id"), body.KeyID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleUpsertHostEndpoint(w http.ResponseWriter, r *http.Request) {
	var ep store.HostEndpoint
	if err := json.NewDecoder(r.Body).Decode(&ep); err != nil {
		writeError(w, http.StatusBadRequest, "invalid endpoint")
		return
	}
	host, err := s.store.UpsertHostEndpoint(r.PathValue("id"), ep)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, host)
}

func (s *Server) handleUpdateHostSpecs(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Specs string `json:"specs"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request")
		return
	}
	if err := s.store.UpdateHostSpecs(r.PathValue("id"), body.Specs); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleUpdateHostRegion(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Region string `json:"region"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request")
		return
	}
	if err := s.store.UpdateHostRegion(r.PathValue("id"), body.Region); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleMergeHostTags(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Tags []string `json:"tags"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request")
		return
	}
	tags, err := s.store.MergeHostTags(r.PathValue("id"), body.Tags)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"tags": tags})
}

func (s *Server) handleGetInvoice(w http.ResponseWriter, r *http.Request) {
	inv, err := s.store.GetInvoice(r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "invoice not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, inv)
}

func (s *Server) handleGetSettingKV(w http.ResponseWriter, r *http.Request) {
	val, err := s.store.GetSetting(r.PathValue("key"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"value": val})
}

func (s *Server) handleSetSettingKV(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Value string `json:"value"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request")
		return
	}
	if err := s.store.SetSetting(r.PathValue("key"), body.Value); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleGetMetaKV(w http.ResponseWriter, r *http.Request) {
	val, err := s.store.GetMeta(r.PathValue("key"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"value": val})
}

func (s *Server) handleSetMetaKV(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Value string `json:"value"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request")
		return
	}
	if err := s.store.SetMeta(r.PathValue("key"), body.Value); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
