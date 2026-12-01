package monitor

import (
	"testing"
	"time"
)

func TestComputeMetrics(t *testing.T) {
	t0 := time.Unix(1700000000, 0)
	t1 := t0.Add(3 * time.Second)

	prev := parseSampleBlock([]string{
		"CPU 100 0 50 850 0 0 0",
		"MEM MemTotal: 4000000",
		"MEM MemAvailable: 2000000",
		"MEM SwapTotal: 1000000",
		"MEM SwapFree: 900000",
		"NET 1000000 500000",
		"LOAD 0.25 0.30 0.40",
		"UP 86400.5",
		"DISK 100000000 40000000",
	}, t0)

	cur := parseSampleBlock([]string{
		"CPU 130 0 70 900 0 0 0", // +30 user +20 sys +50 idle => 50/100 = 50%
		"MEM MemTotal: 4000000",
		"MEM MemAvailable: 1000000", // 75% used
		"MEM SwapTotal: 1000000",
		"MEM SwapFree: 800000",
		"NET 1300000 650000", // +300000 rx, +150000 tx over 3s => 100000 B/s, 50000 B/s
		"LOAD 0.45 0.35 0.40",
		"UP 86403.5",
		"DISK 100000000 45000000",
	}, t1)

	m, dRx, dTx := computeMetrics("h1", "Tokyo", 42, cur, &prev)
	if m.CPUPercent != 50.0 {
		t.Fatalf("expected CPU 50.0, got %.1f", m.CPUPercent)
	}
	if m.MemPercent != 75.0 {
		t.Fatalf("expected Mem 75.0, got %.1f", m.MemPercent)
	}
	if m.DiskPercent != 45.0 {
		t.Fatalf("expected Disk 45.0, got %.1f", m.DiskPercent)
	}
	if dRx != 300000 || dTx != 150000 {
		t.Fatalf("expected deltas 300000/150000, got %d/%d", dRx, dTx)
	}
	if m.NetRxBps != 100000 || m.NetTxBps != 50000 {
		t.Fatalf("expected bps 100000/50000, got %.0f/%.0f", m.NetRxBps, m.NetTxBps)
	}
	if m.UptimeSec != 86403 {
		t.Fatalf("expected uptime 86403, got %d", m.UptimeSec)
	}
}

func TestParseInspectOutput(t *testing.T) {
	raw := `===PROCS===
  PID USER     %CPU %MEM   RSS COMMAND
 1842 root     48.2 18.4 204800 node /srv/api/server.js --workers=4
  912 www-data  1.2  2.1  12000 nginx: worker process
===PORTS===
tcp   LISTEN 0      511          0.0.0.0:443       0.0.0.0:*    users:(("nginx",pid=912,fd=6))
tcp   LISTEN 0      128        127.0.0.1:8090      0.0.0.0:*    users:(("vpscoop",pid=101,fd=8))
===DOCKER===
HAS_DOCKER=1
abc123	nginx-proxy	nginx:1.27	Up 10 days	running
`
	ins := parseInspectOutput("h1", raw)
	if len(ins.Processes) != 2 || ins.Processes[0].PID != 1842 {
		t.Fatalf("unexpected processes: %+v", ins.Processes)
	}
	if len(ins.Ports) != 2 || !ins.Ports[0].Public || ins.Ports[1].Public {
		t.Fatalf("unexpected ports: %+v", ins.Ports)
	}
	if !ins.HasDocker || len(ins.Containers) != 1 || ins.Containers[0].Name != "nginx-proxy" {
		t.Fatalf("unexpected containers: %+v", ins.Containers)
	}
}

func TestStoragePersistence(t *testing.T) {
	dir := t.TempDir()
	st, err := OpenStorage(dir)
	if err != nil {
		t.Fatalf("open storage: %v", err)
	}
	defer st.Close()

	now := time.Now().Unix()
	if err := st.InsertSample("h1", MetricsPoint{TS: now - 60, CPU: 20, Mem: 40, Disk: 50, Online: true}); err != nil {
		t.Fatalf("insert sample 1: %v", err)
	}
	if err := st.InsertSample("h1", MetricsPoint{TS: now, CPU: 30, Mem: 45, Disk: 50, Online: true}); err != nil {
		t.Fatalf("insert sample 2: %v", err)
	}
	pts, err := st.QueryHistory("h1", 24*time.Hour, 100)
	if err != nil || len(pts) != 2 {
		t.Fatalf("query history: len=%d err=%v", len(pts), err)
	}

	rx, tx, err := st.AddMonthlyTraffic("h1", "2026-12", 1024, 2048)
	if err != nil || rx != 1024 || tx != 2048 {
		t.Fatalf("monthly traffic 1: %d/%d err=%v", rx, tx, err)
	}
	rx, tx, err = st.AddMonthlyTraffic("h1", "2026-12", 1000, 500)
	if err != nil || rx != 2024 || tx != 2548 {
		t.Fatalf("monthly traffic 2: %d/%d err=%v", rx, tx, err)
	}

	if _, err := st.InsertAlertEvent(AlertEvent{HostID: "h1", HostName: "Tokyo", Kind: "cpu", Severity: "warn", Message: "high cpu"}); err != nil {
		t.Fatalf("insert alert: %v", err)
	}
	evs, err := st.ListAlertEvents(10)
	if err != nil || len(evs) != 1 {
		t.Fatalf("list alerts: len=%d err=%v", len(evs), err)
	}
}
