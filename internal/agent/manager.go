package agent

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// ErrNotRunning is returned by SendCommand when pi has exited; callers may restart it.
var ErrNotRunning = errors.New("agent process is not running")

// A pi that dies this soon after spawn is a startup failure (missing node, bad config).
const startupGrace = 1200 * time.Millisecond

const opsSystemPrompt = `You are the built-in VPSCoop Operations Assistant (运维助理).
You manage the user's VPS fleet, billing/invoices, SSH keys, Tailscale mesh, and remote diagnostics exclusively through the vpscoop MCP tools.

Guidelines:
1. When the user asks to organize, tag, group, or audit their VPS hosts, first call list_hosts (and list_expiring_hosts if relevant), present a clear plan or summary, and use update_host to apply changes.
2. When the user provides a screenshot or asks you to inspect an uploaded invoice:
   - For uploaded invoices, call list_invoices and read_invoice to inspect the image or extracted text.
   - Extract key billing fields: cost (amount), currency (USD/CNY/EUR/GBP/JPY), billingCycle (monthly/quarterly/semiannual/annual/biennial/triennial/onetime), expiresAt (YYYY-MM-DD), purchasedAt (YYYY-MM-DD), provider, and specs if visible.
   - Match the target host via list_hosts, then call update_host to update only the extracted fields.
   - Clearly report what values were extracted and which host fields were updated.
3. For destructive or high-impact actions (delete_host, ssh_exec, scp_write_file, inject_host_key, tailscale_inject), briefly state what you are about to do and why; if the user's intent is ambiguous, ask for confirmation first.
4. Always reply in the same language as the user (defaulting to concise Chinese when addressed in Chinese).`

// Status describes whether the pi runtime is available on this machine.
type Status struct {
	Available bool   `json:"available"`
	PiPath    string `json:"piPath,omitempty"`
	Running   bool   `json:"running"`
	Error     string `json:"error,omitempty"`
}

// Manager supervises a persistent `pi --mode rpc` subprocess and broadcasts its JSONL events.
type Manager struct {
	dataDir string

	startMu     sync.Mutex
	mu          sync.Mutex
	cmd         *exec.Cmd
	stdin       io.WriteCloser
	running     bool
	subscribers map[chan []byte]struct{}
}

// NewManager creates an agent Manager storing workspace and session state under dataDir.
func NewManager(dataDir string) *Manager {
	return &Manager{
		dataDir:     dataDir,
		subscribers: make(map[chan []byte]struct{}),
	}
}

// FindPiBinary locates the pi executable.
func FindPiBinary() (string, error) {
	if custom := strings.TrimSpace(os.Getenv("VPSCOOP_PI_BIN")); custom != "" {
		if info, err := os.Stat(custom); err == nil && !info.IsDir() {
			return custom, nil
		}
		return "", fmt.Errorf("VPSCOOP_PI_BIN not found: %s", custom)
	}
	if p, err := exec.LookPath("pi"); err == nil {
		return p, nil
	}
	if p, err := lookPathIn("pi", augmentedPath()); err == nil {
		return p, nil
	}
	home, _ := os.UserHomeDir()
	if home != "" {
		candidates := []string{
			filepath.Join(home, ".local", "bin", "pi"),
			filepath.Join(home, ".pi", "agent", "bin", "pi"),
		}
		for _, c := range candidates {
			if info, err := os.Stat(c); err == nil && !info.IsDir() {
				return c, nil
			}
		}
	}
	return "", errors.New("pi CLI not found in PATH or ~/.local/bin/pi")
}

// Status returns the current availability and running state of the pi agent.
func (m *Manager) Status() Status {
	p, err := FindPiBinary()
	m.mu.Lock()
	running := m.running
	m.mu.Unlock()
	if err != nil {
		return Status{Available: false, Running: running, Error: err.Error()}
	}
	return Status{Available: true, PiPath: p, Running: running}
}

// EnsureStarted starts the `pi --mode rpc` subprocess if it is not already running.
func (m *Manager) EnsureStarted(mcpURL, mcpToken string) error {
	m.startMu.Lock()
	defer m.startMu.Unlock()
	m.mu.Lock()
	if m.running {
		m.mu.Unlock()
		return nil
	}
	m.mu.Unlock()

	piPath, err := FindPiBinary()
	if err != nil {
		return err
	}

	workspaceDir := filepath.Join(m.dataDir, "pi-workspace")
	sessionDir := filepath.Join(m.dataDir, "pi-sessions")
	if err := os.MkdirAll(workspaceDir, 0700); err != nil {
		return fmt.Errorf("create pi workspace: %w", err)
	}
	if err := os.MkdirAll(sessionDir, 0700); err != nil {
		return fmt.Errorf("create pi sessions dir: %w", err)
	}

	if err := writeMCPConfig(workspaceDir, mcpURL); err != nil {
		return fmt.Errorf("write pi mcp config: %w", err)
	}
	if err := ensureTrustedWorkspace(workspaceDir); err != nil {
		log.Printf("warning: failed to update pi trust.json: %v", err)
	}

	args := []string{
		"--mode", "rpc",
		"--no-builtin-tools",
		"--session-dir", sessionDir,
		"--append-system-prompt", opsSystemPrompt,
	}
	if hasExistingSession(sessionDir) {
		args = append(args, "--continue")
	}

	cmd := exec.Command(piPath, args...)
	cmd.Dir = workspaceDir
	cmd.Env = append(withPath(os.Environ(), augmentedPath()), "VPSCOOP_MCP_TOKEN="+mcpToken)

	stdin, err := cmd.StdinPipe()
	if err != nil {
		return fmt.Errorf("pi stdin pipe: %w", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return fmt.Errorf("pi stdout pipe: %w", err)
	}
	// A Writer (not StderrPipe) so Wait flushes the tail before we report the exit.
	tail := &tailBuffer{max: 4096}
	cmd.Stderr = tail

	if err := cmd.Start(); err != nil {
		return fmt.Errorf("start pi: %w", err)
	}

	exited := make(chan error, 1)
	m.mu.Lock()
	m.cmd = cmd
	m.stdin = stdin
	m.running = true
	m.mu.Unlock()

	go m.readStdout(stdout)
	go m.waitExit(cmd, tail, exited)

	select {
	case err := <-exited:
		return describeExit(err, tail.String())
	case <-time.After(startupGrace):
	}
	log.Printf("[agent] started pi (pid=%d, mcp=%s)", cmd.Process.Pid, mcpURL)
	return nil
}

// describeExit turns a pi exit into an actionable message.
func describeExit(err error, stderr string) error {
	if err == nil {
		err = errors.New("exited")
	}
	msg := "pi 进程已退出: " + err.Error()
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) && exitErr.ExitCode() == 127 {
		msg = "pi 启动失败 (exit 127)：找不到 node 或 pi 可执行文件。已自动补全 nvm/volta/fnm/Homebrew 路径仍未找到，" +
			"可设置环境变量 VPSCOOP_NODE_BIN=/path/to/node 或 VPSCOOP_PI_BIN 后重启 VPSCoop"
	}
	if s := strings.TrimSpace(stderr); s != "" {
		msg += "\n" + s
	}
	return errors.New(msg)
}

type tailBuffer struct {
	mu  sync.Mutex
	buf []byte
	max int
}

func (t *tailBuffer) Write(p []byte) (int, error) {
	for _, line := range strings.Split(strings.TrimRight(string(p), "\n"), "\n") {
		if line != "" {
			log.Printf("[pi] %s", line)
		}
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	t.buf = append(t.buf, p...)
	if len(t.buf) > t.max {
		t.buf = append([]byte(nil), t.buf[len(t.buf)-t.max:]...)
	}
	return len(p), nil
}

func (t *tailBuffer) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return string(t.buf)
}

// Subscribe registers a channel to receive raw JSONL lines emitted by pi.
func (m *Manager) Subscribe() (chan []byte, func()) {
	ch := make(chan []byte, 128)
	m.mu.Lock()
	m.subscribers[ch] = struct{}{}
	m.mu.Unlock()
	return ch, func() {
		m.mu.Lock()
		delete(m.subscribers, ch)
		m.mu.Unlock()
	}
}

// SendCommand validates and writes a single-line JSON RPC command to pi's stdin.
func (m *Manager) SendCommand(raw []byte) error {
	var compact bytes.Buffer
	if err := json.Compact(&compact, raw); err != nil {
		return fmt.Errorf("invalid json command: %w", err)
	}
	var meta struct {
		Type string `json:"type"`
	}
	_ = json.Unmarshal(compact.Bytes(), &meta)
	line := append(compact.Bytes(), '\n')

	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.running || m.stdin == nil {
		return ErrNotRunning
	}
	log.Printf("[agent] -> pi command: %s (%d bytes)", meta.Type, len(line))
	_, err := m.stdin.Write(line)
	return err
}

// Stop terminates the running pi subprocess if any.
func (m *Manager) Stop() {
	m.mu.Lock()
	cmd := m.cmd
	stdin := m.stdin
	m.cmd = nil
	m.stdin = nil
	m.running = false
	m.mu.Unlock()

	if stdin != nil {
		_ = stdin.Close()
	}
	if cmd != nil && cmd.Process != nil {
		_ = cmd.Process.Kill()
	}
}

func (m *Manager) broadcast(line []byte) {
	cp := make([]byte, len(line))
	copy(cp, line)

	m.mu.Lock()
	defer m.mu.Unlock()
	for ch := range m.subscribers {
		select {
		case ch <- cp:
		default:
			// Drop if subscriber is too slow to avoid blocking stdout reader.
		}
	}
}

func (m *Manager) readStdout(r io.ReadCloser) {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 64*1024), 10*1024*1024)
	for scanner.Scan() {
		line := bytes.TrimSpace(scanner.Bytes())
		if len(line) == 0 {
			continue
		}
		m.broadcast(line)
	}
	if err := scanner.Err(); err != nil {
		log.Printf("pi stdout read error: %v", err)
	}
}

func (m *Manager) waitExit(cmd *exec.Cmd, tail *tailBuffer, exited chan<- error) {
	err := cmd.Wait()
	exited <- err
	m.mu.Lock()
	wasCurrent := m.cmd == cmd
	if wasCurrent {
		m.cmd = nil
		m.stdin = nil
		m.running = false
	}
	m.mu.Unlock()

	if wasCurrent {
		log.Printf("[agent] pi exited: %v", err)
		msg, _ := json.Marshal(map[string]any{
			"type":  "agent_process_exit",
			"error": describeExit(err, tail.String()).Error(),
		})
		m.broadcast(msg)
	}
}

func hasExistingSession(sessionDir string) bool {
	entries, err := os.ReadDir(sessionDir)
	if err != nil {
		return false
	}
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".jsonl") {
			return true
		}
	}
	return false
}

func writeMCPConfig(workspaceDir, mcpURL string) error {
	piDir := filepath.Join(workspaceDir, ".pi")
	if err := os.MkdirAll(piDir, 0700); err != nil {
		return err
	}
	cfg := map[string]any{
		"mcpServers": map[string]any{
			"vpscoop": map[string]any{
				"url": mcpURL,
				"headers": map[string]string{
					"Authorization": "Bearer ${VPSCOOP_MCP_TOKEN}",
				},
				"exposure":    "direct",
				"description": "VPSCoop VPS management, SSH/SCP, Key Vault, Billing & Invoices",
			},
		},
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(piDir, "mcp.json"), data, 0600)
}

func ensureTrustedWorkspace(workspaceDir string) error {
	absDir, err := filepath.Abs(workspaceDir)
	if err != nil {
		return err
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return errors.New("cannot resolve user home directory")
	}
	agentDir := filepath.Join(home, ".pi", "agent")
	if err := os.MkdirAll(agentDir, 0700); err != nil {
		return err
	}
	trustPath := filepath.Join(agentDir, "trust.json")

	trusted := make(map[string]bool)
	if raw, err := os.ReadFile(trustPath); err == nil && len(bytes.TrimSpace(raw)) > 0 {
		_ = json.Unmarshal(raw, &trusted)
	}
	if trusted[absDir] {
		return nil
	}
	trusted[absDir] = true
	out, err := json.MarshalIndent(trusted, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(trustPath, out, 0600)
}
