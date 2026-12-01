package monitor

// MetricsPoint represents a compact time-series sample for sparklines and 24h/7d charts.
type MetricsPoint struct {
	TS        int64   `json:"ts"` // Unix seconds
	CPU       float64 `json:"cpu"`
	Mem       float64 `json:"mem"`
	Disk      float64 `json:"disk"`
	RxBps     float64 `json:"rxBps"`
	TxBps     float64 `json:"txBps"`
	LatencyMs int64   `json:"latencyMs"`
	Online    bool    `json:"online"`
}

// HostMetrics represents the live telemetry state of a single VPS host.
type HostMetrics struct {
	HostID          string         `json:"hostId"`
	HostName        string         `json:"hostName"`
	Source          string         `json:"source,omitempty"` // "agent" | "ssh"
	AgentVersion    string         `json:"agentVersion,omitempty"`
	Online          bool           `json:"online"`
	Error           string         `json:"error,omitempty"`
	LatencyMs       int64          `json:"latencyMs"`
	CPUPercent      float64        `json:"cpuPercent"`
	MemUsedBytes    uint64         `json:"memUsedBytes"`
	MemTotalBytes   uint64         `json:"memTotalBytes"`
	MemPercent      float64        `json:"memPercent"`
	SwapUsedBytes   uint64         `json:"swapUsedBytes"`
	SwapTotalBytes  uint64         `json:"swapTotalBytes"`
	DiskUsedBytes   uint64         `json:"diskUsedBytes"`
	DiskTotalBytes  uint64         `json:"diskTotalBytes"`
	DiskPercent     float64        `json:"diskPercent"`
	NetRxBps        float64        `json:"netRxBps"`
	NetTxBps        float64        `json:"netTxBps"`
	NetRxTotal      uint64         `json:"netRxTotal"`
	NetTxTotal      uint64         `json:"netTxTotal"`
	MonthRxBytes    uint64         `json:"monthRxBytes"`
	MonthTxBytes    uint64         `json:"monthTxBytes"`
	TrafficQuotaGB  float64        `json:"trafficQuotaGB,omitempty"`
	Load1           float64        `json:"load1"`
	Load5           float64        `json:"load5"`
	Load15          float64        `json:"load15"`
	UptimeSec       uint64         `json:"uptimeSec"`
	UpdatedAt       int64          `json:"updatedAt"`
	History         []MetricsPoint `json:"history"`
}

// MonitorCapabilities describes which monitor features are active in the current runtime mode.
type MonitorCapabilities struct {
	Mode              string `json:"mode"` // "server" | "desktop-remote" | "desktop-local"
	PersistentHistory bool   `json:"persistentHistory"`
	Alerts            bool   `json:"alerts"`
	MonthlyTraffic    bool   `json:"monthlyTraffic"`
	LocalInspect      bool   `json:"localInspect"`
}

// SnapshotPayload is returned by GET /api/monitor/snapshot and initial SSE events.
type SnapshotPayload struct {
	Capabilities MonitorCapabilities `json:"capabilities"`
	Metrics      []HostMetrics       `json:"metrics"`
	Paused       bool                `json:"paused"`
}

// ProcessInfo represents a single row from `ps`.
type ProcessInfo struct {
	PID     int     `json:"pid"`
	User    string  `json:"user"`
	CPU     float64 `json:"cpu"`
	Mem     float64 `json:"mem"`
	RSSKB   uint64  `json:"rssKb"`
	Command string  `json:"command"`
}

// PortInfo represents a listening socket from `ss -tulpn` / `netstat -tulpn`.
type PortInfo struct {
	Proto     string `json:"proto"`
	LocalAddr string `json:"localAddr"`
	Public    bool   `json:"public"`
	Process   string `json:"process"`
}

// ContainerInfo represents a Docker container on the host.
type ContainerInfo struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Image  string `json:"image"`
	Status string `json:"status"`
	State  string `json:"state"`
}

// HostInspect bundles on-demand single-host diagnostic tables.
type HostInspect struct {
	HostID      string          `json:"hostId"`
	CollectedAt int64           `json:"collectedAt"`
	Processes   []ProcessInfo   `json:"processes"`
	Ports       []PortInfo      `json:"ports"`
	Containers  []ContainerInfo `json:"containers"`
	HasDocker   bool            `json:"hasDocker"`
}

// AlertConfig stores user-configured monitoring thresholds, notification channels, and traffic quotas.
type AlertConfig struct {
	Enabled             bool               `json:"enabled"`
	OfflineEnabled      bool               `json:"offlineEnabled"`
	CPUThreshold        float64            `json:"cpuThreshold"`        // e.g. 90
	MemThreshold        float64            `json:"memThreshold"`        // e.g. 90
	DiskThreshold       float64            `json:"diskThreshold"`       // e.g. 90
	TrafficWarnPercent  float64            `json:"trafficWarnPercent"`  // e.g. 80
	CooldownMinutes     int                `json:"cooldownMinutes"`     // e.g. 15
	TelegramBotToken    string             `json:"telegramBotToken"`
	TelegramChatID      string             `json:"telegramChatId"`
	WebhookURL          string             `json:"webhookUrl"`
	HostTrafficQuotasGB map[string]float64 `json:"hostTrafficQuotasGB"` // hostId -> monthly GB quota
}

// DefaultAlertConfig returns sensible defaults.
func DefaultAlertConfig() AlertConfig {
	return AlertConfig{
		Enabled:             false,
		OfflineEnabled:      true,
		CPUThreshold:        90,
		MemThreshold:        90,
		DiskThreshold:       90,
		TrafficWarnPercent:  80,
		CooldownMinutes:     15,
		HostTrafficQuotasGB: map[string]float64{},
	}
}

// AlertEvent records a triggered monitoring alert.
type AlertEvent struct {
	ID        int64  `json:"id"`
	HostID    string `json:"hostId"`
	HostName  string `json:"hostName"`
	Kind      string `json:"kind"`     // offline | cpu | mem | disk | traffic | test
	Severity  string `json:"severity"` // warn | critical | info
	Message   string `json:"message"`
	CreatedAt int64  `json:"createdAt"`
}

// AgentPushPayload is sent periodically by vpscoop-agent to POST /api/monitor/agent/push.
type AgentPushPayload struct {
	HostID         string  `json:"hostId"`
	AgentVersion   string  `json:"agentVersion"`
	CPUPercent     float64 `json:"cpuPercent"`
	MemUsedBytes   uint64  `json:"memUsedBytes"`
	MemTotalBytes  uint64  `json:"memTotalBytes"`
	MemPercent     float64 `json:"memPercent"`
	SwapUsedBytes  uint64  `json:"swapUsedBytes"`
	SwapTotalBytes uint64  `json:"swapTotalBytes"`
	DiskUsedBytes  uint64  `json:"diskUsedBytes"`
	DiskTotalBytes uint64  `json:"diskTotalBytes"`
	DiskPercent    float64 `json:"diskPercent"`
	NetRxBps       float64 `json:"netRxBps"`
	NetTxBps       float64 `json:"netTxBps"`
	NetRxTotal     uint64  `json:"netRxTotal"`
	NetTxTotal     uint64  `json:"netTxTotal"`
	DeltaRx        uint64  `json:"deltaRx"`
	DeltaTx        uint64  `json:"deltaTx"`
	Load1          float64 `json:"load1"`
	Load5          float64 `json:"load5"`
	Load15         float64 `json:"load15"`
	UptimeSec      uint64  `json:"uptimeSec"`
}
