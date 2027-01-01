package store

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strings"
	"sync"
	"time"
)

// RemoteStore implements DataStore by proxying all data operations to a remote
// VPSCoop server over HTTP(S), while keeping SSH/SCP/Agent execution local.
type RemoteStore struct {
	baseURL    string
	passphrase string
	client     *http.Client

	authMu sync.Mutex
}

// NewRemoteStore connects to a remote VPSCoop server and authenticates using passphrase.
func NewRemoteStore(baseURL, passphrase string) (*RemoteStore, error) {
	u := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if u == "" {
		return nil, errors.New("remote URL is required")
	}
	if !strings.HasPrefix(u, "http://") && !strings.HasPrefix(u, "https://") {
		u = "http://" + u
	}
	if _, err := url.ParseRequestURI(u); err != nil {
		return nil, fmt.Errorf("invalid remote URL: %w", err)
	}
	jar, err := cookiejar.New(nil)
	if err != nil {
		return nil, err
	}
	rs := &RemoteStore{
		baseURL:    u,
		passphrase: passphrase,
		client: &http.Client{
			Jar:     jar,
			Timeout: 30 * time.Second,
		},
	}
	if err := rs.authenticate(); err != nil {
		return nil, err
	}
	return rs, nil
}

// BaseURL returns the normalized remote VPSCoop server URL.
func (r *RemoteStore) BaseURL() string {
	return r.baseURL
}

func (r *RemoteStore) IsRemote() bool { return true }
func (r *RemoteStore) Close() error   { return nil }

func (r *RemoteStore) authenticate() error {
	r.authMu.Lock()
	defer r.authMu.Unlock()

	body, _ := json.Marshal(map[string]string{"passphrase": r.passphrase})
	req, err := http.NewRequest(http.MethodPost, r.baseURL+"/api/auth/unlock", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := r.client.Do(req)
	if err != nil {
		return fmt.Errorf("connect remote server: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		var e struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(raw, &e) == nil && e.Error != "" {
			return fmt.Errorf("remote unlock failed: %s", e.Error)
		}
		return fmt.Errorf("remote unlock failed (HTTP %d)", resp.StatusCode)
	}
	return nil
}

func (r *RemoteStore) doJSON(method, path string, inBody any, out any) error {
	var rawIn []byte
	if inBody != nil {
		var err error
		rawIn, err = json.Marshal(inBody)
		if err != nil {
			return err
		}
	}

	for attempt := 0; attempt < 2; attempt++ {
		var bodyReader io.Reader
		if rawIn != nil {
			bodyReader = bytes.NewReader(rawIn)
		}
		req, err := http.NewRequest(method, r.baseURL+path, bodyReader)
		if err != nil {
			return err
		}
		if rawIn != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		resp, err := r.client.Do(req)
		if err != nil {
			return err
		}
		rawOut, readErr := io.ReadAll(io.LimitReader(resp.Body, 16*1024*1024))
		_ = resp.Body.Close()
		if readErr != nil {
			return readErr
		}

		if (resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusLocked) && attempt == 0 {
			if authErr := r.authenticate(); authErr == nil {
				continue
			}
		}
		if resp.StatusCode == http.StatusNotFound {
			return ErrNotFound
		}
		if resp.StatusCode >= 400 {
			var e struct {
				Error string `json:"error"`
			}
			if json.Unmarshal(rawOut, &e) == nil && e.Error != "" {
				return errors.New(e.Error)
			}
			return fmt.Errorf("remote error (HTTP %d)", resp.StatusCode)
		}
		if out != nil && len(rawOut) > 0 {
			return json.Unmarshal(rawOut, out)
		}
		return nil
	}
	return errors.New("remote request failed after retry")
}

func (r *RemoteStore) ListHosts() ([]Host, error) {
	var resp struct {
		Hosts []Host `json:"hosts"`
	}
	if err := r.doJSON(http.MethodGet, "/api/hosts", nil, &resp); err != nil {
		return nil, err
	}
	if resp.Hosts == nil {
		return []Host{}, nil
	}
	return resp.Hosts, nil
}

func (r *RemoteStore) GetHostWithSecrets(id string) (HostWithSecrets, error) {
	var out HostWithSecrets
	err := r.doJSON(http.MethodGet, "/api/hosts/"+url.PathEscape(id)+"/secrets", nil, &out)
	return out, err
}

func (r *RemoteStore) GetHostWithEndpoint(id, endpointID string) (HostWithSecrets, error) {
	q := ""
	if endpointID != "" {
		q = "?endpointId=" + url.QueryEscape(endpointID)
	}
	var out HostWithSecrets
	err := r.doJSON(http.MethodGet, "/api/hosts/"+url.PathEscape(id)+"/secrets"+q, nil, &out)
	// Older servers do not send "pinned".
	out.Pinned = endpointID != ""
	return out, err
}

func (r *RemoteStore) CreateHost(in HostInput) (Host, error) {
	var out Host
	err := r.doJSON(http.MethodPost, "/api/hosts", in, &out)
	return out, err
}

func (r *RemoteStore) UpdateHost(id string, in HostInput) (Host, error) {
	var out Host
	err := r.doJSON(http.MethodPut, "/api/hosts/"+url.PathEscape(id), in, &out)
	return out, err
}

func (r *RemoteStore) DeleteHost(id string) error {
	return r.doJSON(http.MethodDelete, "/api/hosts/"+url.PathEscape(id), nil, nil)
}

func (r *RemoteStore) TouchLastConnected(id string) {
	go func() {
		_ = r.doJSON(http.MethodPost, "/api/hosts/"+url.PathEscape(id)+"/touch", nil, nil)
	}()
}

func (r *RemoteStore) ListKeys() ([]SSHKey, error) {
	var resp struct {
		Keys []SSHKey `json:"keys"`
	}
	if err := r.doJSON(http.MethodGet, "/api/keys", nil, &resp); err != nil {
		return nil, err
	}
	if resp.Keys == nil {
		return []SSHKey{}, nil
	}
	return resp.Keys, nil
}

func (r *RemoteStore) GetKeyWithSecret(id string) (SSHKeyWithSecret, error) {
	var out SSHKeyWithSecret
	err := r.doJSON(http.MethodGet, "/api/keys/"+url.PathEscape(id)+"/secret", nil, &out)
	return out, err
}

func (r *RemoteStore) CreateKey(name, algorithm, publicKey, privateKey, passphrase, fingerprint, comment string) (SSHKey, error) {
	var out SSHKey
	err := r.doJSON(http.MethodPost, "/api/keys", map[string]string{
		"name":       name,
		"algorithm":  algorithm,
		"publicKey":  publicKey,
		"privateKey": privateKey,
		"passphrase": passphrase,
		"comment":    comment,
	}, &out)
	return out, err
}

func (r *RemoteStore) UpdateKey(id, name, algorithm, publicKey, privateKey, passphrase, fingerprint, comment string) (SSHKey, error) {
	var out SSHKey
	err := r.doJSON(http.MethodPut, "/api/keys/"+url.PathEscape(id), map[string]string{
		"name":       name,
		"algorithm":  algorithm,
		"publicKey":  publicKey,
		"privateKey": privateKey,
		"passphrase": passphrase,
		"comment":    comment,
	}, &out)
	return out, err
}

func (r *RemoteStore) DeleteKey(id string) error {
	return r.doJSON(http.MethodDelete, "/api/keys/"+url.PathEscape(id), nil, nil)
}

func (r *RemoteStore) SetHostKeyAuth(hostID, keyID string) error {
	return r.doJSON(http.MethodPost, "/api/hosts/"+url.PathEscape(hostID)+"/set-key-auth", map[string]string{
		"keyId": keyID,
	}, nil)
}

func (r *RemoteStore) ListInvoices(hostID string) ([]Invoice, error) {
	path := "/api/invoices"
	if hostID != "" {
		path = "/api/hosts/" + url.PathEscape(hostID) + "/invoices"
	}
	var resp struct {
		Invoices []Invoice `json:"invoices"`
	}
	if err := r.doJSON(http.MethodGet, path, nil, &resp); err != nil {
		return nil, err
	}
	if resp.Invoices == nil {
		return []Invoice{}, nil
	}
	return resp.Invoices, nil
}

func (r *RemoteStore) GetInvoice(id string) (Invoice, error) {
	var out Invoice
	err := r.doJSON(http.MethodGet, "/api/invoices/"+url.PathEscape(id), nil, &out)
	return out, err
}

func (r *RemoteStore) ReadInvoiceBytes(id, _ string) (Invoice, []byte, error) {
	inv, err := r.GetInvoice(id)
	if err != nil {
		return Invoice{}, nil, err
	}
	for attempt := 0; attempt < 2; attempt++ {
		req, err := http.NewRequest(http.MethodGet, r.baseURL+"/api/invoices/"+url.PathEscape(id)+"/file", nil)
		if err != nil {
			return Invoice{}, nil, err
		}
		resp, err := r.client.Do(req)
		if err != nil {
			return Invoice{}, nil, err
		}
		data, readErr := io.ReadAll(io.LimitReader(resp.Body, 20*1024*1024))
		_ = resp.Body.Close()
		if readErr != nil {
			return Invoice{}, nil, readErr
		}
		if (resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusLocked) && attempt == 0 {
			if r.authenticate() == nil {
				continue
			}
		}
		if resp.StatusCode >= 400 {
			return Invoice{}, nil, fmt.Errorf("download invoice failed (HTTP %d)", resp.StatusCode)
		}
		return inv, data, nil
	}
	return Invoice{}, nil, errors.New("download invoice failed")
}

func (r *RemoteStore) CreateInvoice(inv Invoice) (Invoice, error) {
	return Invoice{}, errors.New("CreateInvoice via RemoteStore requires multipart upload")
}

func (r *RemoteStore) DeleteInvoice(id string) (Invoice, error) {
	err := r.doJSON(http.MethodDelete, "/api/invoices/"+url.PathEscape(id), nil, nil)
	return Invoice{ID: id}, err
}

func (r *RemoteStore) GetSetting(key string) (string, error) {
	var resp struct {
		Value string `json:"value"`
	}
	err := r.doJSON(http.MethodGet, "/api/settings/kv/"+url.PathEscape(key), nil, &resp)
	return resp.Value, err
}

func (r *RemoteStore) SetSetting(key, val string) error {
	return r.doJSON(http.MethodPut, "/api/settings/kv/"+url.PathEscape(key), map[string]string{
		"value": val,
	}, nil)
}

func (r *RemoteStore) UpsertHostEndpoint(hostID string, ep HostEndpoint) (Host, error) {
	var out Host
	err := r.doJSON(http.MethodPost, "/api/hosts/"+url.PathEscape(hostID)+"/endpoints", ep, &out)
	return out, err
}

func (r *RemoteStore) WriteMasterMeta(_, _ string) error {
	return errors.New("WriteMasterMeta is not supported on RemoteStore")
}

func (r *RemoteStore) UpdateHostSpecs(id, specs string) error {
	return r.doJSON(http.MethodPut, "/api/hosts/"+url.PathEscape(id)+"/specs", map[string]string{"specs": specs}, nil)
}

func (r *RemoteStore) UpdateHostRegion(id, region string) error {
	return r.doJSON(http.MethodPut, "/api/hosts/"+url.PathEscape(id)+"/region", map[string]string{"region": region}, nil)
}

func (r *RemoteStore) MergeHostTags(id string, newTags []string) ([]string, error) {
	var resp struct {
		Tags []string `json:"tags"`
	}
	err := r.doJSON(http.MethodPost, "/api/hosts/"+url.PathEscape(id)+"/tags", map[string][]string{"tags": newTags}, &resp)
	return resp.Tags, err
}

func (r *RemoteStore) GetMeta(key string) (string, error) {
	var resp struct {
		Value string `json:"value"`
	}
	err := r.doJSON(http.MethodGet, "/api/meta/"+url.PathEscape(key), nil, &resp)
	return resp.Value, err
}

func (r *RemoteStore) SetMeta(key, val string) error {
	return r.doJSON(http.MethodPut, "/api/meta/"+url.PathEscape(key), map[string]string{"value": val}, nil)
}

// GetRemoteJSON issues an authenticated GET request to the remote VPSCoop server and decodes JSON into out.
func (r *RemoteStore) GetRemoteJSON(path string, out any) error {
	return r.doJSON(http.MethodGet, path, nil, out)
}

// PostRemoteJSON issues an authenticated POST request to the remote VPSCoop server.
func (r *RemoteStore) PostRemoteJSON(path string, payload any, out any) error {
	return r.doJSON(http.MethodPost, path, payload, out)
}

// PutRemoteJSON issues an authenticated PUT request to the remote VPSCoop server.
func (r *RemoteStore) PutRemoteJSON(path string, payload any, out any) error {
	return r.doJSON(http.MethodPut, path, payload, out)
}

// OpenRemoteStream opens a long-lived HTTP stream (e.g. SSE) to the remote VPSCoop server using the authenticated cookie jar.
func (r *RemoteStore) OpenRemoteStream(ctx context.Context, path string) (*http.Response, error) {
	streamClient := &http.Client{
		Jar: r.client.Jar,
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, r.baseURL+path, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "text/event-stream")
	resp, err := streamClient.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusLocked {
		_ = resp.Body.Close()
		if authErr := r.authenticate(); authErr != nil {
			return nil, authErr
		}
		req2, err := http.NewRequestWithContext(ctx, http.MethodGet, r.baseURL+path, nil)
		if err != nil {
			return nil, err
		}
		req2.Header.Set("Accept", "text/event-stream")
		resp, err = streamClient.Do(req2)
		if err != nil {
			return nil, err
		}
	}
	return resp, nil
}
