package monitor

import (
	"bytes"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	sshclient "vpscoop/internal/ssh"
	"vpscoop/internal/store"
)

const inspectScript = `echo "===PROCS==="
ps -eo pid,user,pcpu,pmem,rss,args --sort=-pcpu 2>/dev/null | head -n 26 || ps -eo pid,user,pcpu,pmem,rss,args 2>/dev/null | head -n 26
echo "===PORTS==="
if command -v ss >/dev/null 2>&1; then
  ss -tulpn 2>/dev/null | tail -n +2
elif command -v netstat >/dev/null 2>&1; then
  netstat -tulpn 2>/dev/null | tail -n +3
fi
echo "===DOCKER==="
if command -v docker >/dev/null 2>&1; then
  echo "HAS_DOCKER=1"
  docker ps -a --format '{{.ID}}\t{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.State}}' 2>/dev/null
else
  echo "HAS_DOCKER=0"
fi`

var validContainerID = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$`)

func runSSHCommand(host store.HostWithSecrets, cmd string) (string, error) {
	client, err := sshclient.Dial(host)
	if err != nil {
		return "", err
	}
	defer client.Close()

	session, err := client.NewSession()
	if err != nil {
		return "", err
	}
	defer session.Close()

	var stdout, stderr bytes.Buffer
	session.Stdout = &stdout
	session.Stderr = &stderr
	if err := session.Run(cmd); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = err.Error()
		}
		return stdout.String(), fmt.Errorf("%s", msg)
	}
	return stdout.String(), nil
}

func runSSHScript(host store.HostWithSecrets, script string) (string, error) {
	client, err := sshclient.Dial(host)
	if err != nil {
		return "", err
	}
	defer client.Close()

	session, err := client.NewSession()
	if err != nil {
		return "", err
	}
	defer session.Close()

	var stdout, stderr bytes.Buffer
	session.Stdin = strings.NewReader(script + "\n")
	session.Stdout = &stdout
	session.Stderr = &stderr
	if err := session.Run("sh -s"); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = err.Error()
		}
		return stdout.String(), fmt.Errorf("%s", msg)
	}
	return stdout.String(), nil
}

// InspectHost collects live processes, listening ports, and Docker containers via a single SSH call.
func InspectHost(host store.HostWithSecrets) (*HostInspect, error) {
	out, err := runSSHScript(host, inspectScript)
	if err != nil && strings.TrimSpace(out) == "" {
		return nil, err
	}
	res := parseInspectOutput(host.ID, out)
	res.CollectedAt = time.Now().Unix()
	return res, nil
}

func parseInspectOutput(hostID, out string) *HostInspect {
	res := &HostInspect{
		HostID:     hostID,
		Processes:  []ProcessInfo{},
		Ports:      []PortInfo{},
		Containers: []ContainerInfo{},
	}

	section := ""
	for _, rawLine := range strings.Split(out, "\n") {
		line := strings.TrimRight(rawLine, "\r")
		switch strings.TrimSpace(line) {
		case "===PROCS===":
			section = "procs"
			continue
		case "===PORTS===":
			section = "ports"
			continue
		case "===DOCKER===":
			section = "docker"
			continue
		}
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}

		switch section {
		case "procs":
			if strings.HasPrefix(strings.ToUpper(trimmed), "PID") {
				continue
			}
			fields := strings.Fields(trimmed)
			if len(fields) < 6 {
				continue
			}
			pid, err := strconv.Atoi(fields[0])
			if err != nil {
				continue
			}
			cpuVal, _ := strconv.ParseFloat(fields[2], 64)
			memVal, _ := strconv.ParseFloat(fields[3], 64)
			rssKB, _ := strconv.ParseUint(fields[4], 10, 64)
			cmd := strings.Join(fields[5:], " ")
			res.Processes = append(res.Processes, ProcessInfo{
				PID:     pid,
				User:    fields[1],
				CPU:     cpuVal,
				Mem:     memVal,
				RSSKB:   rssKB,
				Command: cmd,
			})

		case "ports":
			fields := strings.Fields(trimmed)
			if len(fields) < 5 {
				continue
			}
			proto := strings.ToUpper(fields[0])
			var localAddr, proc string
			if strings.HasPrefix(proto, "TCP") || strings.HasPrefix(proto, "UDP") {
				// ss -tulpn: Netid State Recv-Q Send-Q Local_Address:Port Peer_Address:Port [Process]
				// netstat -tulpn: Proto Recv-Q Send-Q Local_Address Foreign_Address [State] PID/Program
				if len(fields) >= 5 && (fields[1] == "LISTEN" || fields[1] == "UNCONN") {
					localAddr = fields[4]
					if len(fields) >= 7 {
						proc = extractSSProcess(strings.Join(fields[6:], " "))
					}
				} else if len(fields) >= 4 {
					localAddr = fields[3]
					proc = fields[len(fields)-1]
				}
			}
			if localAddr == "" {
				continue
			}
			res.Ports = append(res.Ports, PortInfo{
				Proto:     proto,
				LocalAddr: localAddr,
				Public:    isPublicListenAddr(localAddr),
				Process:   proc,
			})

		case "docker":
			if trimmed == "HAS_DOCKER=1" {
				res.HasDocker = true
				continue
			}
			if trimmed == "HAS_DOCKER=0" {
				res.HasDocker = false
				continue
			}
			parts := strings.Split(line, "\t")
			if len(parts) >= 5 {
				res.Containers = append(res.Containers, ContainerInfo{
					ID:     strings.TrimSpace(parts[0]),
					Name:   strings.TrimSpace(parts[1]),
					Image:  strings.TrimSpace(parts[2]),
					Status: strings.TrimSpace(parts[3]),
					State:  strings.TrimSpace(parts[4]),
				})
			}
		}
	}
	return res
}

func extractSSProcess(raw string) string {
	// users:(("nginx",pid=912,fd=6)) -> nginx (pid=912)
	if idx := strings.Index(raw, "((\""); idx >= 0 {
		rest := raw[idx+3:]
		if end := strings.Index(rest, "\""); end > 0 {
			name := rest[:end]
			if pIdx := strings.Index(rest, "pid="); pIdx >= 0 {
				pRest := rest[pIdx+4:]
				pEnd := strings.IndexAny(pRest, ",)")
				if pEnd > 0 {
					return fmt.Sprintf("%s (pid %s)", name, pRest[:pEnd])
				}
			}
			return name
		}
	}
	return raw
}

func isPublicListenAddr(addr string) bool {
	return strings.HasPrefix(addr, "0.0.0.0:") ||
		strings.HasPrefix(addr, "*:") ||
		strings.HasPrefix(addr, "[::]:") ||
		strings.HasPrefix(addr, ":::")
}

// KillProcess sends SIGTERM or SIGKILL to pid (>1) on host.
func KillProcess(host store.HostWithSecrets, pid int, signal string) error {
	if pid <= 1 {
		return fmt.Errorf("拒绝终止系统关键进程 (PID %d)", pid)
	}
	sig := strings.ToUpper(strings.TrimSpace(signal))
	if sig == "" {
		sig = "TERM"
	}
	if sig != "TERM" && sig != "KILL" {
		return fmt.Errorf("不支持的信号: %s (仅支持 TERM / KILL)", sig)
	}
	_, err := runSSHCommand(host, fmt.Sprintf("kill -s %s %d", sig, pid))
	return err
}

// DockerAction executes start, stop, or restart on a Docker container.
func DockerAction(host store.HostWithSecrets, containerID, action string) error {
	if !validContainerID.MatchString(containerID) {
		return fmt.Errorf("非法容器 ID")
	}
	switch action {
	case "start", "stop", "restart":
	default:
		return fmt.Errorf("不支持的容器操作: %s", action)
	}
	_, err := runSSHCommand(host, fmt.Sprintf("docker %s %s", action, containerID))
	return err
}

// DockerLogs fetches the last `tail` lines of container logs.
func DockerLogs(host store.HostWithSecrets, containerID string, tail int) (string, error) {
	if !validContainerID.MatchString(containerID) {
		return "", fmt.Errorf("非法容器 ID")
	}
	if tail <= 0 || tail > 500 {
		tail = 100
	}
	return runSSHCommand(host, fmt.Sprintf("docker logs --tail %d %s 2>&1", tail, containerID))
}
