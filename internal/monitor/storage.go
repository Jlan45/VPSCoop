package monitor

import (
	"database/sql"
	"path/filepath"
	"sync"
	"time"

	_ "modernc.org/sqlite"
)

// Storage persists downsampled 24h/7d time-series metrics, monthly traffic counters, and alert events
// in a dedicated SQLite database (monitor.db) to avoid lock contention with vpscoop.db.
type Storage struct {
	mu sync.Mutex
	db *sql.DB
}

// OpenStorage opens or creates monitor.db under dataDir.
func OpenStorage(dataDir string) (*Storage, error) {
	dbPath := filepath.Join(dataDir, "monitor.db")
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	s := &Storage{db: db}
	if err := s.migrate(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return s, nil
}

func (s *Storage) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

func (s *Storage) migrate() error {
	const schema = `
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;

CREATE TABLE IF NOT EXISTS monitor_samples (
	host_id TEXT NOT NULL,
	ts INTEGER NOT NULL,
	cpu REAL NOT NULL,
	mem REAL NOT NULL,
	disk REAL NOT NULL,
	rx_bps REAL NOT NULL,
	tx_bps REAL NOT NULL,
	latency_ms INTEGER NOT NULL,
	online INTEGER NOT NULL DEFAULT 1,
	PRIMARY KEY (host_id, ts)
);

CREATE INDEX IF NOT EXISTS idx_monitor_samples_ts ON monitor_samples(ts);

CREATE TABLE IF NOT EXISTS monitor_traffic_monthly (
	host_id TEXT NOT NULL,
	month TEXT NOT NULL,
	rx_bytes INTEGER NOT NULL DEFAULT 0,
	tx_bytes INTEGER NOT NULL DEFAULT 0,
	updated_at INTEGER NOT NULL,
	PRIMARY KEY (host_id, month)
);

CREATE TABLE IF NOT EXISTS monitor_alert_events (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	host_id TEXT NOT NULL,
	host_name TEXT NOT NULL,
	kind TEXT NOT NULL,
	severity TEXT NOT NULL,
	message TEXT NOT NULL,
	created_at INTEGER NOT NULL
);`
	_, err := s.db.Exec(schema)
	return err
}

// InsertSample records a downsampled time-series point and prunes records older than 7 days periodically.
func (s *Storage) InsertSample(hostID string, p MetricsPoint) error {
	if s == nil || s.db == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	onlineInt := 0
	if p.Online {
		onlineInt = 1
	}
	_, err := s.db.Exec(
		`INSERT OR REPLACE INTO monitor_samples (host_id, ts, cpu, mem, disk, rx_bps, tx_bps, latency_ms, online)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		hostID, p.TS, p.CPU, p.Mem, p.Disk, p.RxBps, p.TxBps, p.LatencyMs, onlineInt,
	)
	return err
}

// PruneOldSamples deletes time-series rows older than maxAge.
func (s *Storage) PruneOldSamples(maxAge time.Duration) error {
	if s == nil || s.db == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	cutoff := time.Now().Add(-maxAge).Unix()
	_, err := s.db.Exec(`DELETE FROM monitor_samples WHERE ts < ?`, cutoff)
	return err
}

// QueryHistory returns downsampled points for hostID over the requested duration (e.g. 24h or 7d).
func (s *Storage) QueryHistory(hostID string, span time.Duration, maxPoints int) ([]MetricsPoint, error) {
	if s == nil || s.db == nil {
		return []MetricsPoint{}, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	since := time.Now().Add(-span).Unix()
	rows, err := s.db.Query(
		`SELECT ts, cpu, mem, disk, rx_bps, tx_bps, latency_ms, online
		 FROM monitor_samples
		 WHERE host_id = ? AND ts >= ?
		 ORDER BY ts ASC`,
		hostID, since,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var raw []MetricsPoint
	for rows.Next() {
		var p MetricsPoint
		var onlineInt int
		if err := rows.Scan(&p.TS, &p.CPU, &p.Mem, &p.Disk, &p.RxBps, &p.TxBps, &p.LatencyMs, &onlineInt); err != nil {
			return nil, err
		}
		p.Online = onlineInt == 1
		raw = append(raw, p)
	}
	if len(raw) == 0 {
		return []MetricsPoint{}, nil
	}
	if maxPoints <= 0 || len(raw) <= maxPoints {
		return raw, nil
	}
	// Bucket average downsampling to keep frontend SVG charts crisp & fast.
	bucketSize := float64(len(raw)) / float64(maxPoints)
	out := make([]MetricsPoint, 0, maxPoints)
	for i := 0; i < maxPoints; i++ {
		start := int(float64(i) * bucketSize)
		end := int(float64(i+1) * bucketSize)
		if end > len(raw) {
			end = len(raw)
		}
		if start >= end {
			continue
		}
		var agg MetricsPoint
		var count float64
		var onlineCount int
		for j := start; j < end; j++ {
			agg.CPU += raw[j].CPU
			agg.Mem += raw[j].Mem
			agg.Disk += raw[j].Disk
			agg.RxBps += raw[j].RxBps
			agg.TxBps += raw[j].TxBps
			agg.LatencyMs += raw[j].LatencyMs
			if raw[j].Online {
				onlineCount++
			}
			count++
		}
		agg.TS = raw[end-1].TS
		agg.CPU /= count
		agg.Mem /= count
		agg.Disk /= count
		agg.RxBps /= count
		agg.TxBps /= count
		agg.LatencyMs = int64(float64(agg.LatencyMs) / count)
		agg.Online = onlineCount > 0
		out = append(out, agg)
	}
	return out, nil
}

// AddMonthlyTraffic increments cumulative Rx/Tx bytes for the current YYYY-MM month and returns the new totals.
func (s *Storage) AddMonthlyTraffic(hostID string, month string, deltaRx, deltaTx uint64) (rxTotal, txTotal uint64, err error) {
	if s == nil || s.db == nil {
		return 0, 0, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now().Unix()
	_, err = s.db.Exec(
		`INSERT INTO monitor_traffic_monthly (host_id, month, rx_bytes, tx_bytes, updated_at)
		 VALUES (?, ?, ?, ?, ?)
		 ON CONFLICT(host_id, month) DO UPDATE SET
		   rx_bytes = rx_bytes + excluded.rx_bytes,
		   tx_bytes = tx_bytes + excluded.tx_bytes,
		   updated_at = excluded.updated_at`,
		hostID, month, int64(deltaRx), int64(deltaTx), now,
	)
	if err != nil {
		return 0, 0, err
	}
	var rx, tx int64
	err = s.db.QueryRow(
		`SELECT rx_bytes, tx_bytes FROM monitor_traffic_monthly WHERE host_id = ? AND month = ?`,
		hostID, month,
	).Scan(&rx, &tx)
	if err != nil {
		return 0, 0, err
	}
	if rx < 0 {
		rx = 0
	}
	if tx < 0 {
		tx = 0
	}
	return uint64(rx), uint64(tx), nil
}

// GetMonthlyTraffic returns current month's Rx/Tx bytes for hostID.
func (s *Storage) GetMonthlyTraffic(hostID, month string) (uint64, uint64) {
	if s == nil || s.db == nil {
		return 0, 0
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	var rx, tx int64
	if err := s.db.QueryRow(
		`SELECT rx_bytes, tx_bytes FROM monitor_traffic_monthly WHERE host_id = ? AND month = ?`,
		hostID, month,
	).Scan(&rx, &tx); err != nil {
		return 0, 0
	}
	if rx < 0 {
		rx = 0
	}
	if tx < 0 {
		tx = 0
	}
	return uint64(rx), uint64(tx)
}

// InsertAlertEvent persists a triggered alert and keeps the latest 200 rows.
func (s *Storage) InsertAlertEvent(ev AlertEvent) (AlertEvent, error) {
	if s == nil || s.db == nil {
		return ev, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if ev.CreatedAt == 0 {
		ev.CreatedAt = time.Now().Unix()
	}
	res, err := s.db.Exec(
		`INSERT INTO monitor_alert_events (host_id, host_name, kind, severity, message, created_at)
		 VALUES (?, ?, ?, ?, ?, ?)`,
		ev.HostID, ev.HostName, ev.Kind, ev.Severity, ev.Message, ev.CreatedAt,
	)
	if err != nil {
		return ev, err
	}
	if id, idErr := res.LastInsertId(); idErr == nil {
		ev.ID = id
	}
	_, _ = s.db.Exec(`DELETE FROM monitor_alert_events WHERE id NOT IN (SELECT id FROM monitor_alert_events ORDER BY id DESC LIMIT 200)`)
	return ev, nil
}

// ListAlertEvents returns the most recent alert events.
func (s *Storage) ListAlertEvents(limit int) ([]AlertEvent, error) {
	if s == nil || s.db == nil {
		return []AlertEvent{}, nil
	}
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	rows, err := s.db.Query(
		`SELECT id, host_id, host_name, kind, severity, message, created_at
		 FROM monitor_alert_events ORDER BY id DESC LIMIT ?`,
		limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]AlertEvent, 0)
	for rows.Next() {
		var ev AlertEvent
		if err := rows.Scan(&ev.ID, &ev.HostID, &ev.HostName, &ev.Kind, &ev.Severity, &ev.Message, &ev.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, ev)
	}
	return out, nil
}
