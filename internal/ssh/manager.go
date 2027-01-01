package sshclient

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"golang.org/x/crypto/ssh"

	"vpscoop/internal/store"
)

const ringBufferSize = 32 * 1024

type ringBuffer struct {
	buf []byte
	max int
}

func newRingBuffer(max int) *ringBuffer {
	return &ringBuffer{max: max}
}

func (r *ringBuffer) Write(p []byte) {
	if len(p) >= r.max {
		r.buf = append([]byte(nil), p[len(p)-r.max:]...)
		return
	}
	r.buf = append(r.buf, p...)
	if len(r.buf) > r.max {
		r.buf = append([]byte(nil), r.buf[len(r.buf)-r.max:]...)
	}
}

func (r *ringBuffer) Bytes() []byte {
	out := make([]byte, len(r.buf))
	copy(out, r.buf)
	return out
}

// ManagedSession represents an active SSH PTY session kept alive in backend memory.
type ManagedSession struct {
	ID       string
	HostID   string
	HostAddr string
	route    Route
	scope    string
	tmuxID   string
	fallback bool
	client   *ssh.Client
	session  *ssh.Session
	stdin    io.WriteCloser

	mu         sync.Mutex
	activeConn *websocket.Conn
	ring       *ringBuffer
	closed     bool
	done       chan struct{}
	once       sync.Once
	onClose    func(id string)
}

func (m *ManagedSession) closeDone() {
	m.once.Do(func() {
		close(m.done)
	})
}

// Attach binds a WebSocket connection to this live SSH session and replays recent terminal output.
func (m *ManagedSession) Attach(conn *websocket.Conn, cols, rows int) bool {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return false
	}
	old := m.activeConn
	m.activeConn = conn
	if old != nil && old != conn {
		_ = old.Close()
	}
	if history := m.ring.Bytes(); len(history) > 0 {
		_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
		_ = conn.WriteMessage(websocket.BinaryMessage, history)
	}
	m.mu.Unlock()
	if cols > 0 && rows > 0 && cols <= 1000 && rows <= 1000 {
		_ = m.session.WindowChange(rows, cols)
	}
	return true
}

// Detach unbinds the WebSocket without closing the underlying SSH session.
func (m *ManagedSession) Detach(conn *websocket.Conn) {
	m.mu.Lock()
	if m.activeConn == conn {
		m.activeConn = nil
	}
	m.mu.Unlock()
}

func (m *ManagedSession) sendBinary(data []byte) {
	m.mu.Lock()
	conn := m.activeConn
	if m.tmuxID == "" || conn == nil {
		m.ring.Write(data)
	}
	if conn != nil {
		_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
		if err := conn.WriteMessage(websocket.BinaryMessage, data); err != nil {
			m.activeConn = nil
			_ = conn.Close()
		}
	}
	m.mu.Unlock()
}

func (m *ManagedSession) sendText(msg string) {
	m.mu.Lock()
	conn := m.activeConn
	if conn != nil {
		_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
		_ = conn.WriteMessage(websocket.TextMessage, []byte(msg))
	}
	m.mu.Unlock()
}

// Close terminates the SSH session and cleans up resources.
func (m *ManagedSession) Close() {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return
	}
	m.closed = true
	conn := m.activeConn
	m.activeConn = nil
	m.mu.Unlock()

	m.closeDone()
	if conn != nil {
		_ = conn.Close()
	}
	_ = m.stdin.Close()
	_ = m.session.Close()
	_ = m.client.Close()
	if m.onClose != nil {
		m.onClose(m.ID)
	}
}

// Manager holds persistent SSH sessions in memory so browser refreshes do not disconnect them.
type Manager struct {
	mu       sync.RWMutex
	sessions map[string]*ManagedSession   // reusable plain SSH shells only
	clients  map[*ManagedSession]struct{} // includes independent tmux attachments
	epoch    uint64
}

// NewManager creates an in-memory SSH session Manager.
func NewManager() *Manager {
	return &Manager{
		sessions: make(map[string]*ManagedSession),
		clients:  make(map[*ManagedSession]struct{}),
	}
}

// A tmux attachment has its own PTY and WebSocket. Never replay a different
// client's output or share stdin with an observer.
func (mgr *Manager) getOrCreate(sessionID string, host store.HostWithSecrets, cols, rows int, opts TerminalOptions, onConnect func()) (*ManagedSession, bool, error) {
	scope := terminalScope(host, opts.EndpointID)
	if (opts.TmuxID != "" && !validTarget(scope, opts.TmuxID)) || (opts.ReadOnly && opts.TmuxID == "") {
		return nil, false, ErrInvalidTmux
	}
	mgr.mu.RLock()
	epoch := mgr.epoch
	existing := mgr.sessions[sessionID]
	mgr.mu.RUnlock()
	if opts.Authorized != nil && !opts.Authorized() {
		return nil, false, errors.New("面板已锁定或登录已失效")
	}
	if existing != nil && opts.TmuxID == "" {
		if existing.scope != scope {
			return nil, false, errors.New("终端目标已变更，请关闭标签并重新连接")
		}
		select {
		case <-existing.done:
			existing.Close()
		default:
			return existing, true, nil
		}
	}
	if cols <= 0 || cols > 1000 {
		cols = 100
	}
	if rows <= 0 || rows > 1000 {
		rows = 30
	}
	client, route, err := DialRoute(host)
	if err != nil {
		return nil, false, err
	}
	if onConnect != nil {
		onConnect()
	}

	var tmuxID string
	fallback := false
	if opts.TmuxID != "" || host.TerminalMode == "tmux" || (opts.ProtocolV2 && sessionID != "" && host.TerminalMode != "shell") {
		tmuxID, err = prepareTmux(client, scope, sessionID, opts, cols, rows)
		if err != nil {
			if opts.TmuxID != "" || host.TerminalMode == "tmux" {
				_ = client.Close()
				return nil, false, err
			}
			fallback = true
			tmuxID = ""
		}
	}
	session, err := client.NewSession()
	if err != nil {
		_ = client.Close()
		return nil, false, err
	}

	modes := ssh.TerminalModes{
		ssh.ECHO:          1,
		ssh.TTY_OP_ISPEED: 14400,
		ssh.TTY_OP_OSPEED: 14400,
	}
	if err := session.RequestPty("xterm-256color", rows, cols, modes); err != nil {
		_ = session.Close()
		_ = client.Close()
		return nil, false, fmt.Errorf("request PTY: %w", err)
	}

	stdin, err := session.StdinPipe()
	if err != nil {
		_ = session.Close()
		_ = client.Close()
		return nil, false, err
	}
	stdout, err := session.StdoutPipe()
	if err != nil {
		_ = session.Close()
		_ = client.Close()
		return nil, false, err
	}
	stderr, err := session.StderrPipe()
	if err != nil {
		_ = session.Close()
		_ = client.Close()
		return nil, false, err
	}

	if tmuxID != "" {
		command := tmux + " attach-session"
		if opts.ReadOnly {
			command += " -r"
		}
		err = session.Start(command + " -t =" + tmuxID)
	} else {
		err = session.Shell()
	}
	if err != nil {
		_ = session.Close()
		_ = client.Close()
		return nil, false, fmt.Errorf("start shell: %w", err)
	}

	ms := &ManagedSession{
		scope:    scope,
		tmuxID:   tmuxID,
		fallback: fallback,
		ID:       sessionID,
		HostID:   host.ID,
		HostAddr: fmt.Sprintf("%s@%s:%d", host.Username, host.Host.Host, host.Port),
		route:    route,
		client:   client,
		session:  session,
		stdin:    stdin,
		ring:     newRingBuffer(ringBufferSize),
		done:     make(chan struct{}),
	}
	ms.onClose = func(id string) {
		mgr.mu.Lock()
		defer mgr.mu.Unlock()
		delete(mgr.clients, ms)
		if mgr.sessions[id] == ms {
			delete(mgr.sessions, id)
		}
	}
	mgr.mu.Lock()
	if epoch != mgr.epoch {
		mgr.mu.Unlock()
		ms.Close()
		return nil, false, errors.New("终端连接已取消")
	}
	if tmuxID == "" && sessionID != "" {
		if current := mgr.sessions[sessionID]; current != nil {
			mgr.mu.Unlock()
			ms.Close()
			if current.scope != scope {
				return nil, false, errors.New("终端目标不匹配")
			}
			return current, true, nil
		}
		mgr.sessions[sessionID] = ms
	}
	mgr.clients[ms] = struct{}{}
	mgr.mu.Unlock()

	pump := func(r io.Reader) {
		buf := make([]byte, 8192)
		for {
			n, readErr := r.Read(buf)
			if n > 0 {
				ms.sendBinary(buf[:n])
			}
			if readErr != nil {
				return
			}
		}
	}

	go pump(stdout)
	go pump(stderr)

	go func() {
		err := session.Wait()
		var exitErr *ssh.ExitError
		if tmuxID != "" && (err == nil || errors.As(err, &exitErr)) {
			ms.sendText(`{"type":"exit"}`)
		}
		ms.sendText("\r\n\x1b[38;5;244m[SSH session closed]\x1b[0m\r\n")
		ms.Close()
	}()

	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ms.done:
				return
			case <-ticker.C:
				timeout := time.AfterFunc(15*time.Second, ms.Close)
				_, _, err := client.SendRequest("keepalive@openssh.com", true, nil)
				timeout.Stop()
				if err != nil {
					ms.Close()
					return
				}
			}
		}
	}()

	return ms, false, nil
}

// CloseSession terminates a managed SSH session by ID.
func (mgr *Manager) CloseSession(sessionID string) {
	mgr.mu.RLock()
	ms, ok := mgr.sessions[sessionID]
	mgr.mu.RUnlock()
	if ok {
		ms.Close()
	}
}

// CloseAll terminates all active SSH sessions (e.g., when locking the panel).
func (mgr *Manager) CloseAll() {
	mgr.mu.Lock()
	mgr.epoch++
	list := make([]*ManagedSession, 0, len(mgr.clients))
	for ms := range mgr.clients {
		list = append(list, ms)
	}
	mgr.mu.Unlock()

	for _, ms := range list {
		ms.Close()
	}
}

// ServeWS attaches a WebSocket client to a persistent ManagedSession.
// Closing the WebSocket detaches without killing the SSH session for ordinary persistent shells.
func (mgr *Manager) ServeWS(conn *websocket.Conn, sessionID string, host store.HostWithSecrets, cols, rows int, opts TerminalOptions, onConnect func()) {
	defer conn.Close()

	if sessionID == "" {
		target := fmt.Sprintf("%s@%s:%d", host.Username, host.Host.Host, host.Port)
		if n := len(candidateRoutes(host)); n > 1 {
			target = fmt.Sprintf("%s (racing %d routes)", target, n)
		}
		_ = conn.WriteMessage(websocket.TextMessage, []byte(
			fmt.Sprintf("\x1b[38;5;244mConnecting to %s...\x1b[0m\r\n", target),
		))
	}

	ms, reattached, err := mgr.getOrCreate(sessionID, host, cols, rows, opts, onConnect)
	if err != nil {
		if opts.ProtocolV2 && (errors.Is(err, errNoSession) || errors.Is(err, ErrInvalidTmux)) {
			_ = conn.WriteJSON(map[string]string{"type": "exit"})
		}
		_ = conn.WriteMessage(websocket.TextMessage, []byte(
			fmt.Sprintf("\r\n\x1b[31mConnection failed: %v\x1b[0m\r\n", err),
		))
		return
	}

	if opts.ProtocolV2 {
		mode := "shell"
		if ms.tmuxID != "" {
			mode = "tmux"
		}
		_ = conn.WriteJSON(map[string]any{"type": "ready", "mode": mode, "tmuxId": ms.tmuxID, "fallback": ms.fallback, "route": ms.route})
	}
	if !reattached && ms.route.Addr != "" {
		_ = conn.WriteMessage(websocket.TextMessage, []byte(
			fmt.Sprintf("\x1b[38;5;244mConnected via %s\x1b[0m\r\n", ms.route),
		))
	}
	if reattached {
		_ = conn.WriteMessage(websocket.TextMessage, []byte(
			"\x1b[38;5;244m[Reattached to active SSH session]\x1b[0m\r\n",
		))
	}

	if !ms.Attach(conn, cols, rows) {
		return
	}
	defer func() {
		ms.Detach(conn)
		if sessionID == "" || ms.tmuxID != "" {
			ms.Close()
		}
	}()

	for {
		_ = conn.SetReadDeadline(time.Now().Add(75 * time.Second))
		msgType, payload, err := conn.ReadMessage()
		if err != nil {
			return
		}
		if msgType == websocket.TextMessage {
			var ctrl wsControlMsg
			if len(payload) > 0 && payload[0] == '{' && json.Unmarshal(payload, &ctrl) == nil && ctrl.Type != "" {
				switch ctrl.Type {
				case "resize":
					if ctrl.Cols > 0 && ctrl.Rows > 0 && ctrl.Cols <= 1000 && ctrl.Rows <= 1000 {
						_ = ms.session.WindowChange(ctrl.Rows, ctrl.Cols)
					}
				case "input":
					if !opts.ReadOnly && ctrl.Data != "" {
						_, _ = ms.stdin.Write([]byte(ctrl.Data))
					}
				case "close":
					ms.Close()
					return
				case "ping":
					if opts.ProtocolV2 {
						ms.sendText(`{"type":"pong"}`)
					}
				}
				continue
			}
		}
		if opts.ReadOnly {
			continue
		}
		if _, err := ms.stdin.Write(payload); err != nil {
			return
		}
	}
}
