package monitor

import (
	"bufio"
	"bytes"
	"context"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	sshclient "vpscoop/internal/ssh"
	"vpscoop/internal/store"
)

const streamProbeScript = `while true; do
awk 'NR==1{print "CPU",$2,$3,$4,$5,$6,$7,$8; exit}' /proc/stat 2>/dev/null
awk '/^MemTotal:|^MemAvailable:|^MemFree:|^Buffers:|^Cached:|^SwapTotal:|^SwapFree:/{print "MEM",$1,$2}' /proc/meminfo 2>/dev/null
awk 'NR>2{gsub(":"," "); if($1!="lo" && $1!~"^veth" && $1!~"^docker" && $1!~"^br-") {rx+=$2; tx+=$10}} END{printf "NET %.0f %.0f\n", rx+0, tx+0}' /proc/net/dev 2>/dev/null
awk '{print "LOAD",$1,$2,$3}' /proc/loadavg 2>/dev/null
awk '{print "UP",$1}' /proc/uptime 2>/dev/null
df -P -k / 2>/dev/null | awk 'NR==2{printf "DISK %.0f %.0f\n", $2*1024, $3*1024}'
echo "---END---"
sleep 3
done`

type rawSample struct {
	cpuTotal uint64
	cpuIdle  uint64
	hasCPU   bool

	memTotalKB uint64
	memAvailKB uint64
	memFreeKB  uint64
	buffersKB  uint64
	cachedKB   uint64
	swapTotal  uint64
	swapFree   uint64

	netRx uint64
	netTx uint64

	load1  float64
	load5  float64
	load15 float64

	uptimeSec uint64

	diskTotal uint64
	diskUsed  uint64

	sampledAt time.Time
}

func parseSampleBlock(lines []string, now time.Time) rawSample {
	s := rawSample{sampledAt: now}
	for _, line := range lines {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		switch fields[0] {
		case "CPU":
			// CPU user nice system idle iowait irq softirq
			if len(fields) >= 5 {
				var vals []uint64
				for _, f := range fields[1:] {
					v, _ := strconv.ParseUint(f, 10, 64)
					vals = append(vals, v)
				}
				var total uint64
				for _, v := range vals {
					total += v
				}
				idle := vals[3]
				if len(vals) >= 5 {
					idle += vals[4] // iowait
				}
				s.cpuTotal = total
				s.cpuIdle = idle
				s.hasCPU = true
			}
		case "MEM":
			if len(fields) >= 3 {
				v, _ := strconv.ParseUint(fields[2], 10, 64)
				switch fields[1] {
				case "MemTotal:":
					s.memTotalKB = v
				case "MemAvailable:":
					s.memAvailKB = v
				case "MemFree:":
					s.memFreeKB = v
				case "Buffers:":
					s.buffersKB = v
				case "Cached:":
					s.cachedKB = v
				case "SwapTotal:":
					s.swapTotal = v * 1024
				case "SwapFree:":
					s.swapFree = v * 1024
				}
			}
		case "NET":
			if len(fields) >= 3 {
				s.netRx, _ = strconv.ParseUint(fields[1], 10, 64)
				s.netTx, _ = strconv.ParseUint(fields[2], 10, 64)
			}
		case "LOAD":
			if len(fields) >= 4 {
				s.load1, _ = strconv.ParseFloat(fields[1], 64)
				s.load5, _ = strconv.ParseFloat(fields[2], 64)
				s.load15, _ = strconv.ParseFloat(fields[3], 64)
			}
		case "UP":
			if f, err := strconv.ParseFloat(fields[1], 64); err == nil && f >= 0 {
				s.uptimeSec = uint64(f)
			}
		case "DISK":
			if len(fields) >= 3 {
				s.diskTotal, _ = strconv.ParseUint(fields[1], 10, 64)
				s.diskUsed, _ = strconv.ParseUint(fields[2], 10, 64)
			}
		}
	}
	return s
}

func computeMetrics(hostID, hostName string, latencyMs int64, cur rawSample, prev *rawSample) (HostMetrics, uint64, uint64) {
	m := HostMetrics{
		HostID:         hostID,
		HostName:       hostName,
		Online:         true,
		LatencyMs:      latencyMs,
		MemTotalBytes:  cur.memTotalKB * 1024,
		SwapTotalBytes: cur.swapTotal,
		DiskTotalBytes: cur.diskTotal,
		DiskUsedBytes:  cur.diskUsed,
		NetRxTotal:     cur.netRx,
		NetTxTotal:     cur.netTx,
		Load1:          round1(cur.load1),
		Load5:          round1(cur.load5),
		Load15:         round1(cur.load15),
		UptimeSec:      cur.uptimeSec,
		UpdatedAt:      cur.sampledAt.Unix(),
	}

	if cur.memTotalKB > 0 {
		availKB := cur.memAvailKB
		if availKB == 0 {
			availKB = cur.memFreeKB + cur.buffersKB + cur.cachedKB
		}
		if availKB > cur.memTotalKB {
			availKB = cur.memTotalKB
		}
		usedKB := cur.memTotalKB - availKB
		m.MemUsedBytes = usedKB * 1024
		m.MemPercent = round1(float64(usedKB) / float64(cur.memTotalKB) * 100)
	}
	if cur.swapTotal >= cur.swapFree {
		m.SwapUsedBytes = cur.swapTotal - cur.swapFree
	}
	if cur.diskTotal > 0 {
		m.DiskPercent = round1(float64(cur.diskUsed) / float64(cur.diskTotal) * 100)
	}

	var deltaRx, deltaTx uint64
	if prev != nil {
		if cur.hasCPU && prev.hasCPU && cur.cpuTotal > prev.cpuTotal {
			dTotal := cur.cpuTotal - prev.cpuTotal
			var dIdle uint64
			if cur.cpuIdle >= prev.cpuIdle {
				dIdle = cur.cpuIdle - prev.cpuIdle
			}
			if dTotal > 0 {
				busy := float64(dTotal-dIdle) / float64(dTotal) * 100
				if busy < 0 {
					busy = 0
				}
				if busy > 100 {
					busy = 100
				}
				m.CPUPercent = round1(busy)
			}
		}

		dt := cur.sampledAt.Sub(prev.sampledAt).Seconds()
		if dt > 0.2 {
			if cur.netRx >= prev.netRx {
				deltaRx = cur.netRx - prev.netRx
				m.NetRxBps = math.Round(float64(deltaRx) / dt)
			}
			if cur.netTx >= prev.netTx {
				deltaTx = cur.netTx - prev.netTx
				m.NetTxBps = math.Round(float64(deltaTx) / dt)
			}
		}
	}

	return m, deltaRx, deltaTx
}

func round1(v float64) float64 {
	return math.Round(v*10) / 10
}

// streamHostOnce dials host over SSH and streams parsed samples until ctx is cancelled or the SSH stream ends.
func streamHostOnce(
	ctx context.Context,
	host store.HostWithSecrets,
	onSample func(m HostMetrics, deltaRx, deltaTx uint64),
) error {
	dialStart := time.Now()
	client, err := sshclient.Dial(host)
	if err != nil {
		return err
	}
	latencyMs := time.Since(dialStart).Milliseconds()
	defer client.Close()

	// Close SSH client promptly when context cancels.
	doneWatch := make(chan struct{})
	defer close(doneWatch)
	go func() {
		select {
		case <-ctx.Done():
			_ = client.Close()
		case <-doneWatch:
		}
	}()

	session, err := client.NewSession()
	if err != nil {
		return fmt.Errorf("new ssh session: %w", err)
	}
	defer session.Close()

	var stderrBuf bytes.Buffer
	session.Stderr = &stderrBuf
	session.Stdin = strings.NewReader(streamProbeScript + "\n")

	stdout, err := session.StdoutPipe()
	if err != nil {
		return fmt.Errorf("stdout pipe: %w", err)
	}
	if err := session.Start("sh -s"); err != nil {
		return fmt.Errorf("start probe: %w", err)
	}

	// Periodic lightweight SSH keepalive to refresh latency and detect half-open TCP connections.
	go func() {
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-doneWatch:
				return
			case <-ticker.C:
				t0 := time.Now()
				_, _, kaErr := client.SendRequest("keepalive@openssh.com", true, nil)
				if kaErr != nil {
					_ = client.Close()
					return
				}
				latencyMs = time.Since(t0).Milliseconds()
			}
		}
	}()

	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 0, 16*1024), 128*1024)

	var block []string
	var prev *rawSample
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "---END---" {
			cur := parseSampleBlock(block, time.Now())
			block = block[:0]
			m, dRx, dTx := computeMetrics(host.ID, host.Name, latencyMs, cur, prev)
			cp := cur
			prev = &cp
			onSample(m, dRx, dTx)
			continue
		}
		if line != "" {
			block = append(block, line)
		}
	}
	if err := scanner.Err(); err != nil && ctx.Err() == nil {
		return err
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	_ = session.Wait()
	if msg := strings.TrimSpace(stderrBuf.String()); msg != "" {
		return fmt.Errorf("probe error: %s", msg)
	}
	return fmt.Errorf("monitor stream ended")
}
