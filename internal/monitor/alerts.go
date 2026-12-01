package monitor

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"
)

type alertEvaluator struct {
	mu       sync.Mutex
	lastSent map[string]time.Time // key: hostID + ":" + kind
	storage  *Storage
	client   *http.Client
}

func newAlertEvaluator(storage *Storage) *alertEvaluator {
	return &alertEvaluator{
		lastSent: make(map[string]time.Time),
		storage:  storage,
		client:   &http.Client{Timeout: 10 * time.Second},
	}
}

func (a *alertEvaluator) Evaluate(cfg AlertConfig, m HostMetrics, wasOnline bool) {
	if !cfg.Enabled {
		return
	}
	cooldown := time.Duration(cfg.CooldownMinutes) * time.Minute
	if cooldown <= 0 {
		cooldown = 15 * time.Minute
	}

	if !m.Online && wasOnline && cfg.OfflineEnabled {
		msg := fmt.Sprintf("主机 [%s] 已离线: %s", m.HostName, m.Error)
		a.maybeFire(cfg, m.HostID, m.HostName, "offline", "critical", msg, cooldown)
		return
	}
	if !m.Online {
		return
	}

	if cfg.CPUThreshold > 0 && m.CPUPercent >= cfg.CPUThreshold {
		msg := fmt.Sprintf("主机 [%s] CPU 过高: %.1f%% (阈值 %.0f%%)", m.HostName, m.CPUPercent, cfg.CPUThreshold)
		a.maybeFire(cfg, m.HostID, m.HostName, "cpu", "warn", msg, cooldown)
	}
	if cfg.MemThreshold > 0 && m.MemPercent >= cfg.MemThreshold {
		msg := fmt.Sprintf("主机 [%s] 内存占用过高: %.1f%% (阈值 %.0f%%)", m.HostName, m.MemPercent, cfg.MemThreshold)
		a.maybeFire(cfg, m.HostID, m.HostName, "mem", "warn", msg, cooldown)
	}
	if cfg.DiskThreshold > 0 && m.DiskPercent >= cfg.DiskThreshold {
		msg := fmt.Sprintf("主机 [%s] 磁盘空间不足: %.1f%% (阈值 %.0f%%)", m.HostName, m.DiskPercent, cfg.DiskThreshold)
		a.maybeFire(cfg, m.HostID, m.HostName, "disk", "critical", msg, cooldown)
	}
	if cfg.TrafficWarnPercent > 0 && m.TrafficQuotaGB > 0 {
		usedGB := float64(m.MonthRxBytes+m.MonthTxBytes) / (1024 * 1024 * 1024)
		pct := usedGB / m.TrafficQuotaGB * 100
		if pct >= cfg.TrafficWarnPercent {
			msg := fmt.Sprintf("主机 [%s] 本月流量已用 %.2f GB / %.0f GB (%.1f%%)", m.HostName, usedGB, m.TrafficQuotaGB, pct)
			a.maybeFire(cfg, m.HostID, m.HostName, "traffic", "warn", msg, cooldown)
		}
	}
}

func (a *alertEvaluator) maybeFire(cfg AlertConfig, hostID, hostName, kind, severity, msg string, cooldown time.Duration) {
	key := hostID + ":" + kind
	now := time.Now()

	a.mu.Lock()
	if prev, ok := a.lastSent[key]; ok && now.Sub(prev) < cooldown {
		a.mu.Unlock()
		return
	}
	a.lastSent[key] = now
	a.mu.Unlock()

	ev := AlertEvent{
		HostID:    hostID,
		HostName:  hostName,
		Kind:      kind,
		Severity:  severity,
		Message:   msg,
		CreatedAt: now.Unix(),
	}
	if a.storage != nil {
		_, _ = a.storage.InsertAlertEvent(ev)
	}
	go func() {
		_ = SendAlertNotification(a.client, cfg, ev)
	}()
}

// SendAlertNotification dispatches an alert event to Telegram and/or Webhook if configured.
func SendAlertNotification(client *http.Client, cfg AlertConfig, ev AlertEvent) error {
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	var firstErr error
	icon := "⚠️"
	if ev.Severity == "critical" {
		icon = "🚨"
	} else if ev.Severity == "info" {
		icon = "✅"
	}
	text := fmt.Sprintf("%s [VPSCoop 监控告警]\n%s\n时间: %s", icon, ev.Message, time.Unix(ev.CreatedAt, 0).Format("2006-01-02 15:04:05"))

	if strings.TrimSpace(cfg.TelegramBotToken) != "" && strings.TrimSpace(cfg.TelegramChatID) != "" {
		tgURL := fmt.Sprintf("https://api.telegram.org/bot%s/sendMessage", strings.TrimSpace(cfg.TelegramBotToken))
		payload, _ := json.Marshal(map[string]any{
			"chat_id": strings.TrimSpace(cfg.TelegramChatID),
			"text":    text,
		})
		resp, err := client.Post(tgURL, "application/json", bytes.NewReader(payload))
		if err != nil {
			firstErr = fmt.Errorf("telegram send: %w", err)
		} else {
			_ = resp.Body.Close()
			if resp.StatusCode >= 400 {
				firstErr = fmt.Errorf("telegram http %d", resp.StatusCode)
			}
		}
	}

	if strings.TrimSpace(cfg.WebhookURL) != "" {
		payload, _ := json.Marshal(map[string]any{
			"source":    "vpscoop",
			"hostId":    ev.HostID,
			"hostName":  ev.HostName,
			"kind":      ev.Kind,
			"severity":  ev.Severity,
			"message":   ev.Message,
			"text":      text,
			"createdAt": ev.CreatedAt,
		})
		resp, err := client.Post(strings.TrimSpace(cfg.WebhookURL), "application/json", bytes.NewReader(payload))
		if err != nil && firstErr == nil {
			firstErr = fmt.Errorf("webhook send: %w", err)
		} else if resp != nil {
			_ = resp.Body.Close()
			if resp.StatusCode >= 400 && firstErr == nil {
				firstErr = fmt.Errorf("webhook http %d", resp.StatusCode)
			}
		}
	}
	return firstErr
}
