package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"math"
	"net/http"
	"os"
	"strings"
	"time"
)

// Version is overridden at build time via -ldflags.
var Version = "dev"

type agentPushPayload struct {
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

type cpuSnap struct {
	total uint64
	idle  uint64
}

func calcCPUPercent(prev, cur cpuSnap) float64 {
	if cur.total <= prev.total {
		return 0
	}
	dTotal := cur.total - prev.total
	var dIdle uint64
	if cur.idle >= prev.idle {
		dIdle = cur.idle - prev.idle
	}
	if dIdle > dTotal {
		dIdle = dTotal
	}
	pct := math.Round(float64(dTotal-dIdle)/float64(dTotal)*1000) / 10
	if pct < 0 {
		return 0
	}
	if pct > 100 {
		return 100
	}
	return pct
}

func calcNetRate(prevRx, prevTx, curRx, curTx uint64, dtSeconds float64) (dRx, dTx uint64, rxBps, txBps float64) {
	if dtSeconds <= 0.2 {
		return 0, 0, 0, 0
	}
	if curRx >= prevRx {
		dRx = curRx - prevRx
		rxBps = math.Round(float64(dRx) / dtSeconds)
	}
	if curTx >= prevTx {
		dTx = curTx - prevTx
		txBps = math.Round(float64(dTx) / dtSeconds)
	}
	return dRx, dTx, rxBps, txBps
}

func main() {
	serverURL := flag.String("server", os.Getenv("VPSCOOP_SERVER"), "VPSCoop server base URL (e.g. https://panel.example.com)")
	hostID := flag.String("host-id", os.Getenv("VPSCOOP_HOST_ID"), "Host ID in VPSCoop")
	token := flag.String("token", os.Getenv("VPSCOOP_AGENT_TOKEN"), "Agent authentication token")
	diskPath := flag.String("disk-path", defaultDiskPath(), "Filesystem mount or drive path to measure disk usage")
	interval := flag.Duration("interval", 2*time.Second, "Reporting interval")
	showVersion := flag.Bool("version", false, "Print agent version")
	flag.Parse()

	if *showVersion {
		fmt.Println(Version)
		return
	}

	base := strings.TrimRight(strings.TrimSpace(*serverURL), "/")
	if base == "" || strings.TrimSpace(*hostID) == "" || strings.TrimSpace(*token) == "" {
		log.Fatalf("required flags: --server, --host-id, --token")
	}
	endpoint := base + "/api/monitor/agent/push"
	client := &http.Client{Timeout: 8 * time.Second}

	log.Printf("vpscoop-agent %s started (host=%s, endpoint=%s, interval=%s)", Version, *hostID, endpoint, interval.String())

	prevCPU, _ := readCPU()
	prevRx, prevTx := readNet()
	prevAt := time.Now()

	ticker := time.NewTicker(*interval)
	defer ticker.Stop()

	for range ticker.C {
		now := time.Now()
		curCPU, err := readCPU()
		var cpuPct float64
		if err == nil {
			cpuPct = calcCPUPercent(prevCPU, curCPU)
			prevCPU = curCPU
		}

		curRx, curTx := readNet()
		dRx, dTx, rxBps, txBps := calcNetRate(prevRx, prevTx, curRx, curTx, now.Sub(prevAt).Seconds())
		prevRx, prevTx, prevAt = curRx, curTx, now

		memUsed, memTotal, swapUsed, swapTotal, memPct := readMem()
		diskUsed, diskTotal, diskPct := readDisk(*diskPath)
		l1, l5, l15 := readLoad()

		payload := agentPushPayload{
			HostID:         *hostID,
			AgentVersion:   Version,
			CPUPercent:     cpuPct,
			MemUsedBytes:   memUsed,
			MemTotalBytes:  memTotal,
			MemPercent:     memPct,
			SwapUsedBytes:  swapUsed,
			SwapTotalBytes: swapTotal,
			DiskUsedBytes:  diskUsed,
			DiskTotalBytes: diskTotal,
			DiskPercent:    diskPct,
			NetRxBps:       rxBps,
			NetTxBps:       txBps,
			NetRxTotal:     curRx,
			NetTxTotal:     curTx,
			DeltaRx:        dRx,
			DeltaTx:        dTx,
			Load1:          math.Round(l1*100) / 100,
			Load5:          math.Round(l5*100) / 100,
			Load15:         math.Round(l15*100) / 100,
			UptimeSec:      readUptime(),
		}

		body, _ := json.Marshal(payload)
		req, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(body))
		if err != nil {
			continue
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+*token)
		req.Header.Set("User-Agent", "vpscoop-agent/"+Version)

		resp, err := client.Do(req)
		if err != nil {
			log.Printf("push failed: %v", err)
			continue
		}
		_ = resp.Body.Close()
		if resp.StatusCode >= 400 {
			log.Printf("push rejected: HTTP %d", resp.StatusCode)
		}
	}
}
