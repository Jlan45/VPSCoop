package monitor

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strings"
	"sync"
	"time"

	"vpscoop/internal/store"
)

const (
	maxInMemoryHistory = 40
	persistInterval    = 60 * time.Second
	idleStopGrace      = 30 * time.Second
	maxConcurrentDials = 8
	agentTimeout       = 20 * time.Second
)

const (
	alertConfigSettingKey = "monitor_alerts_v1"
	agentSecretSettingKey = "monitor_agent_secret_v1"
)

// Manager orchestrates agent push ingestion, fallback SSH monitoring workers, in-memory sparkline history,
// optional SQLite 24h/7d persistence, monthly traffic tracking, alerting, and SSE fan-out.
type Manager struct {
	mu            sync.RWMutex
	getStore      func() store.DataStore
	isDesktop     bool
	storage       *Storage
	evaluator     *alertEvaluator
	alertCfg      AlertConfig
	agentSecret   string
	paused        bool
	running       bool
	idleTimer     *time.Timer
	workers       map[string]context.CancelFunc
	metrics       map[string]*HostMetrics
	lastPersisted map[string]time.Time
	lastAgentPush map[string]time.Time
	subscribers   map[chan HostMetrics]struct{}
	dialSem       chan struct{}
}

// NewManager creates a monitoring manager. In server mode (isDesktop=false), storage is opened
// for 24h/7d history, monthly traffic, and alert events.
func NewManager(dataDir string, isDesktop bool, getStore func() store.DataStore) *Manager {
	var st *Storage
	if !isDesktop && dataDir != "" {
		st, _ = OpenStorage(dataDir)
	}
	m := &Manager{
		getStore:      getStore,
		isDesktop:     isDesktop,
		storage:       st,
		evaluator:     newAlertEvaluator(st),
		alertCfg:      DefaultAlertConfig(),
		workers:       make(map[string]context.CancelFunc),
		metrics:       make(map[string]*HostMetrics),
		lastPersisted: make(map[string]time.Time),
		lastAgentPush: make(map[string]time.Time),
		subscribers:   make(map[chan HostMetrics]struct{}),
		dialSem:       make(chan struct{}, maxConcurrentDials),
	}
	if st != nil {
		go m.pruneLoop()
	}
	go m.agentWatchdogLoop()
	return m
}

func (m *Manager) agentWatchdogLoop() {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for range ticker.C {
		now := time.Now()
		var expired []struct {
			id   string
			name string
		}
		m.mu.RLock()
		for id, last := range m.lastAgentPush {
			if hm, ok := m.metrics[id]; ok && hm.Source == "agent" && hm.Online && now.Sub(last) > agentTimeout {
				expired = append(expired, struct {
					id   string
					name string
				}{id: id, name: hm.HostName})
			}
		}
		m.mu.RUnlock()
		for _, item := range expired {
			m.recordOffline(item.id, item.name, "探针心跳超时 (>20s)")
		}
	}
}

func (m *Manager) ensureAgentSecret() string {
	m.mu.RLock()
	if m.agentSecret != "" {
		sec := m.agentSecret
		m.mu.RUnlock()
		return sec
	}
	m.mu.RUnlock()

	ds := m.getStore()
	if ds != nil {
		if raw, err := ds.GetSetting(agentSecretSettingKey); err == nil && strings.TrimSpace(raw) != "" {
			m.mu.Lock()
			m.agentSecret = strings.TrimSpace(raw)
			m.mu.Unlock()
			return strings.TrimSpace(raw)
		}
	}
	buf := make([]byte, 32)
	_, _ = rand.Read(buf)
	sec := hex.EncodeToString(buf)
	if ds != nil {
		_ = ds.SetSetting(agentSecretSettingKey, sec)
	}
	m.mu.Lock()
	m.agentSecret = sec
	m.mu.Unlock()
	return sec
}

// AgentTokenForHost returns the deterministic per-host bearer token derived from the vault's agent secret.
func (m *Manager) AgentTokenForHost(hostID string) string {
	sec := m.ensureAgentSecret()
	mac := hmac.New(sha256.New, []byte(sec))
	mac.Write([]byte(hostID))
	return hex.EncodeToString(mac.Sum(nil))[:40]
}

// VerifyAgentToken checks whether token matches the expected per-host agent token.
func (m *Manager) VerifyAgentToken(hostID, token string) bool {
	if strings.TrimSpace(hostID) == "" || strings.TrimSpace(token) == "" {
		return false
	}
	expected := m.AgentTokenForHost(hostID)
	return hmac.Equal([]byte(expected), []byte(strings.TrimSpace(token)))
}

// RecordAgentPush ingests a live metrics push from vpscoop-agent and stops any fallback SSH worker for that host.
func (m *Manager) RecordAgentPush(p AgentPushPayload) {
	hostName := p.HostID
	if ds := m.getStore(); ds != nil {
		if hosts, err := ds.ListHosts(); err == nil {
			for _, h := range hosts {
				if h.ID == p.HostID {
					hostName = h.Name
					break
				}
			}
		}
	}

	// Stop fallback SSH worker if active so agent-enabled hosts consume zero SSH sessions.
	m.mu.Lock()
	if cancel, ok := m.workers[p.HostID]; ok {
		cancel()
		delete(m.workers, p.HostID)
	}
	m.lastAgentPush[p.HostID] = time.Now()
	m.mu.Unlock()

	sample := HostMetrics{
		HostID:         p.HostID,
		HostName:       hostName,
		Source:         "agent",
		AgentVersion:   p.AgentVersion,
		Online:         true,
		LatencyMs:      0,
		CPUPercent:     round1(p.CPUPercent),
		MemUsedBytes:   p.MemUsedBytes,
		MemTotalBytes:  p.MemTotalBytes,
		MemPercent:     round1(p.MemPercent),
		SwapUsedBytes:  p.SwapUsedBytes,
		SwapTotalBytes: p.SwapTotalBytes,
		DiskUsedBytes:  p.DiskUsedBytes,
		DiskTotalBytes: p.DiskTotalBytes,
		DiskPercent:    round1(p.DiskPercent),
		NetRxBps:       p.NetRxBps,
		NetTxBps:       p.NetTxBps,
		NetRxTotal:     p.NetRxTotal,
		NetTxTotal:     p.NetTxTotal,
		Load1:          round1(p.Load1),
		Load5:          round1(p.Load5),
		Load15:         round1(p.Load15),
		UptimeSec:      p.UptimeSec,
		UpdatedAt:      time.Now().Unix(),
	}
	m.recordSample(sample, p.DeltaRx, p.DeltaTx)
}

// SetDesktopMode switches the manager between server (continuous) and desktop (on-demand) behavior.
func (m *Manager) SetDesktopMode(isDesktop bool) {
	m.mu.Lock()
	m.isDesktop = isDesktop
	m.mu.Unlock()
}

// Close stops all workers and closes monitor.db.
func (m *Manager) Close() {
	m.StopAll()
	if m.storage != nil {
		_ = m.storage.Close()
	}
}

func (m *Manager) pruneLoop() {
	ticker := time.NewTicker(6 * time.Hour)
	defer ticker.Stop()
	for range ticker.C {
		_ = m.storage.PruneOldSamples(7 * 24 * time.Hour)
	}
}

// Capabilities reports what monitor features are active in this mode.
func (m *Manager) Capabilities() MonitorCapabilities {
	ds := m.getStore()
	m.mu.RLock()
	desktop := m.isDesktop
	hasStorage := m.storage != nil
	m.mu.RUnlock()

	if ds != nil && ds.IsRemote() {
		return MonitorCapabilities{
			Mode:              "desktop-remote",
			PersistentHistory: true,
			Alerts:            true,
			MonthlyTraffic:    true,
			LocalInspect:      true,
		}
	}
	if desktop {
		return MonitorCapabilities{
			Mode:              "desktop-local",
			PersistentHistory: false,
			Alerts:            false,
			MonthlyTraffic:    false,
			LocalInspect:      true,
		}
	}
	return MonitorCapabilities{
		Mode:              "server",
		PersistentHistory: hasStorage,
		Alerts:            hasStorage,
		MonthlyTraffic:    hasStorage,
		LocalInspect:      true,
	}
}

// LoadAlertConfig reloads AlertConfig from the encrypted settings store.
func (m *Manager) LoadAlertConfig() AlertConfig {
	ds := m.getStore()
	cfg := DefaultAlertConfig()
	if ds != nil {
		if raw, err := ds.GetSetting(alertConfigSettingKey); err == nil && raw != "" {
			_ = json.Unmarshal([]byte(raw), &cfg)
			if cfg.HostTrafficQuotasGB == nil {
				cfg.HostTrafficQuotasGB = map[string]float64{}
			}
		}
	}
	m.mu.Lock()
	m.alertCfg = cfg
	// Reflect updated quotas on cached metrics immediately.
	for id, hm := range m.metrics {
		hm.TrafficQuotaGB = cfg.HostTrafficQuotasGB[id]
	}
	m.mu.Unlock()
	return cfg
}

// SaveAlertConfig persists AlertConfig to the encrypted settings store and updates in-memory state.
func (m *Manager) SaveAlertConfig(cfg AlertConfig) error {
	if cfg.HostTrafficQuotasGB == nil {
		cfg.HostTrafficQuotasGB = map[string]float64{}
	}
	ds := m.getStore()
	if ds != nil {
		b, err := json.Marshal(cfg)
		if err != nil {
			return err
		}
		if err := ds.SetSetting(alertConfigSettingKey, string(b)); err != nil {
			return err
		}
	}
	m.mu.Lock()
	m.alertCfg = cfg
	for id, hm := range m.metrics {
		hm.TrafficQuotaGB = cfg.HostTrafficQuotasGB[id]
	}
	m.mu.Unlock()
	return nil
}

// SetPaused pauses or resumes background monitoring.
func (m *Manager) SetPaused(paused bool) {
	m.mu.Lock()
	m.paused = paused
	m.mu.Unlock()
	if paused {
		m.stopWorkersOnly()
	} else {
		m.SyncHosts()
	}
}

// IsPaused reports whether monitoring is currently paused.
func (m *Manager) IsPaused() bool {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.paused
}

// SyncHosts ensures workers match the current host list (when active and not paused).
func (m *Manager) SyncHosts() {
	ds := m.getStore()
	if ds == nil || ds.IsRemote() {
		m.stopWorkersOnly()
		return
	}

	m.LoadAlertConfig()

	m.mu.Lock()
	if m.paused {
		m.mu.Unlock()
		return
	}
	if m.isDesktop && len(m.subscribers) == 0 {
		m.mu.Unlock()
		return
	}
	m.running = true
	m.mu.Unlock()

	hosts, err := ds.ListHosts()
	if err != nil {
		return
	}

	activeIDs := make(map[string]store.Host, len(hosts))
	for _, h := range hosts {
		activeIDs[h.ID] = h
	}

	month := time.Now().Format("2006-01")
	m.mu.Lock()
	// Cancel removed hosts
	for id, cancel := range m.workers {
		if _, ok := activeIDs[id]; !ok {
			cancel()
			delete(m.workers, id)
			delete(m.metrics, id)
		}
	}
	// Start new hosts
	for id, h := range activeIDs {
		if _, exists := m.metrics[id]; !exists {
			rxM, txM := m.storage.GetMonthlyTraffic(id, month)
			m.metrics[id] = &HostMetrics{
				HostID:         id,
				HostName:       h.Name,
				MonthRxBytes:   rxM,
				MonthTxBytes:   txM,
				TrafficQuotaGB: m.alertCfg.HostTrafficQuotasGB[id],
				History:        []MetricsPoint{},
			}
		} else {
			m.metrics[id].HostName = h.Name
			m.metrics[id].TrafficQuotaGB = m.alertCfg.HostTrafficQuotasGB[id]
		}
		// Skip starting SSH fallback worker if this host is actively reporting via vpscoop-agent.
		if lastPush, hasAgent := m.lastAgentPush[id]; hasAgent && time.Since(lastPush) <= agentTimeout*3 {
			continue
		}
		if _, running := m.workers[id]; !running {
			ctx, cancel := context.WithCancel(context.Background())
			m.workers[id] = cancel
			go m.runHostWorker(ctx, id, h.Name)
		}
	}
	m.mu.Unlock()
}

// StopAll stops all host workers and clears cached metrics (e.g. on lock/shutdown).
func (m *Manager) StopAll() {
	m.stopWorkersOnly()
	m.mu.Lock()
	m.metrics = make(map[string]*HostMetrics)
	m.mu.Unlock()
}

func (m *Manager) stopWorkersOnly() {
	m.mu.Lock()
	for id, cancel := range m.workers {
		cancel()
		delete(m.workers, id)
	}
	m.running = false
	m.mu.Unlock()
}

// Subscribe registers an SSE subscriber channel and starts on-demand collection if in desktop local mode.
func (m *Manager) Subscribe() (chan HostMetrics, func()) {
	ch := make(chan HostMetrics, 32)
	m.mu.Lock()
	if m.idleTimer != nil {
		m.idleTimer.Stop()
		m.idleTimer = nil
	}
	m.subscribers[ch] = struct{}{}
	needStart := !m.running && !m.paused
	m.mu.Unlock()

	if needStart {
		go m.SyncHosts()
	}

	unsub := func() {
		m.mu.Lock()
		delete(m.subscribers, ch)
		if m.isDesktop && len(m.subscribers) == 0 && m.idleTimer == nil {
			m.idleTimer = time.AfterFunc(idleStopGrace, func() {
				m.mu.Lock()
				empty := len(m.subscribers) == 0
				m.idleTimer = nil
				m.mu.Unlock()
				if empty {
					m.stopWorkersOnly()
				}
			})
		}
		m.mu.Unlock()
	}
	return ch, unsub
}

// Snapshot returns a copy of all cached host metrics and capabilities.
func (m *Manager) Snapshot() SnapshotPayload {
	m.mu.RLock()
	out := make([]HostMetrics, 0, len(m.metrics))
	for _, hm := range m.metrics {
		cp := *hm
		if len(hm.History) > 0 {
			cp.History = append([]MetricsPoint(nil), hm.History...)
		} else {
			cp.History = []MetricsPoint{}
		}
		out = append(out, cp)
	}
	paused := m.paused
	m.mu.RUnlock()

	return SnapshotPayload{
		Capabilities: m.Capabilities(),
		Metrics:      out,
		Paused:       paused,
	}
}

// QueryHistory returns persisted 24h/7d history for a host (or in-memory ring buffer if storage is absent).
func (m *Manager) QueryHistory(hostID string, span time.Duration) ([]MetricsPoint, error) {
	if m.storage != nil {
		return m.storage.QueryHistory(hostID, span, 160)
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	if hm, ok := m.metrics[hostID]; ok && len(hm.History) > 0 {
		return append([]MetricsPoint(nil), hm.History...), nil
	}
	return []MetricsPoint{}, nil
}

// ListAlertEvents returns recent alert events from monitor.db.
func (m *Manager) ListAlertEvents(limit int) ([]AlertEvent, error) {
	if m.storage == nil {
		return []AlertEvent{}, nil
	}
	return m.storage.ListAlertEvents(limit)
}

func (m *Manager) broadcast(hm HostMetrics) {
	m.mu.RLock()
	for ch := range m.subscribers {
		select {
		case ch <- hm:
		default:
			// drop oldest if slow consumer
		}
	}
	m.mu.RUnlock()
}

func (m *Manager) runHostWorker(ctx context.Context, hostID, initialName string) {
	backoff := 5 * time.Second
	for {
		if ctx.Err() != nil {
			return
		}
		ds := m.getStore()
		if ds == nil {
			return
		}
		host, err := ds.GetHostWithSecrets(hostID)
		if err != nil {
			return
		}

		// Limit concurrent SSH dials
		select {
		case m.dialSem <- struct{}{}:
		case <-ctx.Done():
			return
		}

		streamErr := streamHostOnce(ctx, host, func(sample HostMetrics, dRx, dTx uint64) {
			backoff = 5 * time.Second
			sample.Source = "ssh"
			m.recordSample(sample, dRx, dTx)
		})
		<-m.dialSem

		if ctx.Err() != nil {
			return
		}

		// Record offline state
		errMsg := "连接断开"
		if streamErr != nil {
			errMsg = streamErr.Error()
		}
		m.recordOffline(hostID, host.Name, errMsg)

		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		backoff *= 2
		if backoff > 60*time.Second {
			backoff = 60 * time.Second
		}
	}
}

func (m *Manager) recordSample(sample HostMetrics, dRx, dTx uint64) {
	month := time.Now().Format("2006-01")
	var monthRx, monthTx uint64
	if m.storage != nil && (dRx > 0 || dTx > 0) {
		monthRx, monthTx, _ = m.storage.AddMonthlyTraffic(sample.HostID, month, dRx, dTx)
	} else if m.storage != nil {
		monthRx, monthTx = m.storage.GetMonthlyTraffic(sample.HostID, month)
	}

	pt := MetricsPoint{
		TS:        sample.UpdatedAt,
		CPU:       sample.CPUPercent,
		Mem:       sample.MemPercent,
		Disk:      sample.DiskPercent,
		RxBps:     sample.NetRxBps,
		TxBps:     sample.NetTxBps,
		LatencyMs: sample.LatencyMs,
		Online:    true,
	}

	m.mu.Lock()
	prev := m.metrics[sample.HostID]
	wasOnline := prev != nil && prev.Online
	var hist []MetricsPoint
	if prev != nil {
		hist = append(prev.History, pt)
		if len(hist) > maxInMemoryHistory {
			hist = hist[len(hist)-maxInMemoryHistory:]
		}
	} else {
		hist = []MetricsPoint{pt}
	}
	sample.MonthRxBytes = monthRx
	sample.MonthTxBytes = monthTx
	sample.TrafficQuotaGB = m.alertCfg.HostTrafficQuotasGB[sample.HostID]
	sample.History = hist
	m.metrics[sample.HostID] = &sample

	shouldPersist := m.storage != nil && time.Since(m.lastPersisted[sample.HostID]) >= persistInterval
	if shouldPersist {
		m.lastPersisted[sample.HostID] = time.Now()
	}
	cfg := m.alertCfg
	cp := sample
	cp.History = append([]MetricsPoint(nil), hist...)
	m.mu.Unlock()

	if shouldPersist {
		_ = m.storage.InsertSample(sample.HostID, pt)
	}
	if m.storage != nil {
		m.evaluator.Evaluate(cfg, cp, wasOnline)
	}
	m.broadcast(cp)
}

func (m *Manager) recordOffline(hostID, hostName, errMsg string) {
	now := time.Now().Unix()
	m.mu.Lock()
	prev := m.metrics[hostID]
	wasOnline := prev != nil && prev.Online
	var hm HostMetrics
	if prev != nil {
		hm = *prev
	} else {
		hm = HostMetrics{HostID: hostID, HostName: hostName, History: []MetricsPoint{}}
	}
	hm.HostName = hostName
	hm.Online = false
	hm.Error = errMsg
	hm.CPUPercent = 0
	hm.NetRxBps = 0
	hm.NetTxBps = 0
	hm.UpdatedAt = now
	m.metrics[hostID] = &hm
	cfg := m.alertCfg
	cp := hm
	cp.History = append([]MetricsPoint(nil), hm.History...)
	m.mu.Unlock()

	if m.storage != nil {
		m.evaluator.Evaluate(cfg, cp, wasOnline)
	}
	m.broadcast(cp)
}
