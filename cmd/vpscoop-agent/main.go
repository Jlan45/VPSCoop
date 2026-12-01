//go:build linux

package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"math"
	"net/http"
	"os"
	"strconv"
	"strings"
	"syscall"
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

func readCPU() (cpuSnap, error) {
	f, err := os.Open("/proc/stat")
	if err != nil {
		return cpuSnap{}, err
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	if !sc.Scan() {
		return cpuSnap{}, fmt.Errorf("empty /proc/stat")
	}
	fields := strings.Fields(sc.Text())
	if len(fields) < 5 {
		return cpuSnap{}, fmt.Errorf("invalid /proc/stat")
	}
	var vals []uint64
	for _, s := range fields[1:] {
		v, _ := strconv.ParseUint(s, 10, 64)
		vals = append(vals, v)
	}
	var total uint64
	for _, v := range vals {
		total += v
	}
	idle := vals[3]
	if len(vals) >= 5 {
		idle += vals[4]
	}
	return cpuSnap{total: total, idle: idle}, nil
}

func readMem() (used, total, swapUsed, swapTotal uint64, pct float64) {
	f, err := os.Open("/proc/meminfo")
	if err != nil {
		return
	}
	defer f.Close()
	var memTotalKB, memAvailKB, memFreeKB, buffersKB, cachedKB, swapTotalKB, swapFreeKB uint64
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		fields := strings.Fields(sc.Text())
		if len(fields) < 2 {
			continue
		}
		v, _ := strconv.ParseUint(fields[1], 10, 64)
		switch fields[0] {
		case "MemTotal:":
			memTotalKB = v
		case "MemAvailable:":
			memAvailKB = v
		case "MemFree:":
			memFreeKB = v
		case "Buffers:":
			buffersKB = v
		case "Cached:":
			cachedKB = v
		case "SwapTotal:":
			swapTotalKB = v
		case "SwapFree:":
			swapFreeKB = v
		}
	}
	total = memTotalKB * 1024
	if memTotalKB > 0 {
		avail := memAvailKB
		if avail == 0 {
			avail = memFreeKB + buffersKB + cachedKB
		}
		if avail > memTotalKB {
			avail = memTotalKB
		}
		usedKB := memTotalKB - avail
		used = usedKB * 1024
		pct = math.Round(float64(usedKB)/float64(memTotalKB)*1000) / 10
	}
	swapTotal = swapTotalKB * 1024
	if swapTotalKB >= swapFreeKB {
		swapUsed = (swapTotalKB - swapFreeKB) * 1024
	}
	return
}

func readNet() (rx, tx uint64) {
	f, err := os.Open("/proc/net/dev")
	if err != nil {
		return
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	lineNo := 0
	for sc.Scan() {
		lineNo++
		if lineNo <= 2 {
			continue
		}
		line := strings.ReplaceAll(sc.Text(), ":", " ")
		fields := strings.Fields(line)
		if len(fields) < 10 {
			continue
		}
		iface := fields[0]
		if iface == "lo" || strings.HasPrefix(iface, "veth") || strings.HasPrefix(iface, "docker") || strings.HasPrefix(iface, "br-") {
			continue
		}
		r, _ := strconv.ParseUint(fields[1], 10, 64)
		t, _ := strconv.ParseUint(fields[9], 10, 64)
		rx += r
		tx += t
	}
	return
}

func readLoad() (l1, l5, l15 float64) {
	b, err := os.ReadFile("/proc/loadavg")
	if err != nil {
		return
	}
	fields := strings.Fields(string(b))
	if len(fields) >= 3 {
		l1, _ = strconv.ParseFloat(fields[0], 64)
		l5, _ = strconv.ParseFloat(fields[1], 64)
		l15, _ = strconv.ParseFloat(fields[2], 64)
	}
	return
}

func readUptime() uint64 {
	b, err := os.ReadFile("/proc/uptime")
	if err != nil {
		return 0
	}
	fields := strings.Fields(string(b))
	if len(fields) >= 1 {
		if f, err := strconv.ParseFloat(fields[0], 64); err == nil && f >= 0 {
			return uint64(f)
		}
	}
	return 0
}

func readDisk() (used, total uint64, pct float64) {
	var st syscall.Statfs_t
	if err := syscall.Statfs("/", &st); err != nil {
		return
	}
	bsize := uint64(st.Bsize)
	total = st.Blocks * bsize
	free := st.Bfree * bsize
	if total >= free {
		used = total - free
	}
	if total > 0 {
		pct = math.Round(float64(used)/float64(total)*1000) / 10
	}
	return
}

func main() {
	serverURL := flag.String("server", os.Getenv("VPSCOOP_SERVER"), "VPSCoop server base URL (e.g. https://panel.example.com)")
	hostID := flag.String("host-id", os.Getenv("VPSCOOP_HOST_ID"), "Host ID in VPSCoop")
	token := flag.String("token", os.Getenv("VPSCOOP_AGENT_TOKEN"), "Agent authentication token")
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
		if err == nil && curCPU.total > prevCPU.total {
			dTotal := curCPU.total - prevCPU.total
			var dIdle uint64
			if curCPU.idle >= prevCPU.idle {
				dIdle = curCPU.idle - prevCPU.idle
			}
			cpuPct = math.Round(float64(dTotal-dIdle)/float64(dTotal)*1000) / 10
			if cpuPct < 0 {
				cpuPct = 0
			}
			if cpuPct > 100 {
				cpuPct = 100
			}
		}
		prevCPU = curCPU

		curRx, curTx := readNet()
		dt := now.Sub(prevAt).Seconds()
		var dRx, dTx uint64
		var rxBps, txBps float64
		if dt > 0.2 {
			if curRx >= prevRx {
				dRx = curRx - prevRx
				rxBps = math.Round(float64(dRx) / dt)
			}
			if curTx >= prevTx {
				dTx = curTx - prevTx
				txBps = math.Round(float64(dTx) / dt)
			}
		}
		prevRx, prevTx, prevAt = curRx, curTx, now

		memUsed, memTotal, swapUsed, swapTotal, memPct := readMem()
		diskUsed, diskTotal, diskPct := readDisk()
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
