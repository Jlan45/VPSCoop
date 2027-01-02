package sshclient

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/crypto/ssh"

	"vpscoop/internal/store"
)

// Use a separate server, without the user's bindings, hooks or destroy-unattached settings.
const tmux = "tmux -L vpscoop -f /dev/null"

var (
	tmuxName       = regexp.MustCompile(`^vp-[a-f0-9]{20}-[a-f0-9]{32}$`)
	ErrInvalidTmux = errors.New("无效的 tmux 会话或操作")
	errNoSession   = errors.New("远程 tmux 会话已结束或不可用，请检查远程会话列表")
)

type TerminalOptions struct {
	EndpointID string
	TmuxID     string // Only attach to this existing session. Never create a replacement.
	ReadOnly   bool
	ProtocolV2 bool
	Authorized func() bool // Recheck after potentially slow RemoteStore lookups.
}

type TmuxSession struct {
	ID       string `json:"id"`
	Label    string `json:"label"`
	Attached int    `json:"attached"`
	Created  int64  `json:"created"`
	Windows  int    `json:"windows"`
}

type TmuxRequest struct {
	ID      string `json:"id"`
	Action  string `json:"action"`
	Label   string `json:"label"`
	Confirm bool   `json:"confirm"`
}

type TmuxResult struct {
	Sessions []TmuxSession `json:"sessions"`
	Cwd      string        `json:"cwd,omitempty"`
	Preview  string        `json:"preview,omitempty"`
}

func terminalScope(host store.HostWithSecrets, endpoint string) string {
	// Auto-routed and primary-pinned terminals reach the same address, so they share tmux sessions.
	if endpoint == store.PrimaryEndpointID {
		endpoint = ""
	}
	identity := fmt.Sprintf("%q/%q/%q/%q/%d", host.ID, endpoint, host.Username, host.Host.Host, host.Port)
	sum := sha256.Sum256([]byte(identity))
	return fmt.Sprintf("vp-%x-", sum[:10])
}

func scopedName(scope, id string) string {
	sum := sha256.Sum256([]byte(id))
	return fmt.Sprintf("%s%x", scope, sum[:16])
}

func validTarget(scope, name string) bool {
	return tmuxName.MatchString(name) && strings.HasPrefix(name, scope)
}

// Consume excess output so a verbose remote process cannot stall SSH flow control.
type boundedOutput struct {
	buf      bytes.Buffer
	overflow bool
}

func (b *boundedOutput) Write(p []byte) (int, error) {
	n := min(len(p), (256<<10)-b.buf.Len())
	b.buf.Write(p[:n])
	b.overflow = b.overflow || n < len(p)
	return len(p), nil
}

func runTmux(client *ssh.Client, script string) (string, error) {
	// This client is dedicated to setup or to a single manager request.
	timer := time.AfterFunc(8*time.Second, func() { _ = client.Close() })
	defer timer.Stop()
	s, err := client.NewSession()
	if err != nil {
		return "", err
	}
	defer s.Close()
	var out, stderr boundedOutput
	s.Stdin = strings.NewReader(script + "\n")
	s.Stdout, s.Stderr = &out, &stderr
	if err := s.Run("sh -s"); err != nil {
		var exit *ssh.ExitError
		if errors.As(err, &exit) && exit.ExitStatus() == 44 {
			return "", errNoSession
		}
		if msg := strings.TrimSpace(stderr.buf.String()); msg != "" {
			return "", fmt.Errorf("tmux: %.512s", msg)
		}
		return "", fmt.Errorf("tmux: %w", err)
	}
	if out.overflow {
		return "", errors.New("tmux 输出过长")
	}
	return strings.TrimSuffix(out.buf.String(), "\n"), nil
}

const checkTmux = `command -v tmux >/dev/null 2>&1 || { echo '未找到 tmux，请在目标主机安装 tmux 或选择普通 Shell' >&2; exit 1; }
`

// historyLimit only applies to panes created after it is set, so it is set in the same
// command that creates the session.
const historyLimit = " set-option -g history-limit 50000"

// With mouse off, xterm.js turns the wheel into arrow keys (tmux runs on the alternate
// screen, so the browser has no scrollback) and scrolling cycles shell history instead.
// Mouse mode lets the wheel scroll tmux's own history. Full-screen programs that do not
// track the mouse (less, man) still get arrow keys, as they did before. Each option is set
// separately and may fail: older tmux versions lack some of them and must still attach.
var tmuxMouseSetup = strings.Join([]string{
	tmux + " set-option -g mouse on",
	tmux + ` bind-key -n WheelUpPane if-shell -F '#{||:#{mouse_any_flag},#{pane_in_mode}}' 'send-keys -M' "if-shell -F '#{alternate_on}' 'send-keys -N 3 Up' 'copy-mode -e'"`,
	tmux + ` bind-key -n WheelDownPane if-shell -F '#{||:#{mouse_any_flag},#{pane_in_mode}}' 'send-keys -M' "if-shell -F '#{alternate_on}' 'send-keys -N 3 Down' ''"`,
}, " 2>/dev/null\n") + " 2>/dev/null\n:"

func prepareTmux(client *ssh.Client, scope, tab string, opts TerminalOptions, cols, rows int) (string, error) {
	name := opts.TmuxID
	if name != "" {
		if !validTarget(scope, name) {
			return "", ErrInvalidTmux
		}
		_, err := runTmux(client, checkTmux+tmux+" has-session -t ="+name+" || exit 44\n"+tmuxMouseSetup)
		return name, err
	}
	if opts.ReadOnly || tab == "" {
		return "", ErrInvalidTmux
	}
	name = scopedName(scope, tab)
	_, err := runTmux(client, createTmuxScript(name, cols, rows))
	return name, err
}

// attachCommand runs in the user's login shell, not sh: zsh expands a leading "=" in
// "=name" to the path of a command called name, so the exact-match target is quoted.
func attachCommand(name string, readOnly bool) string {
	command := tmux + " attach-session"
	if readOnly {
		command += " -r"
	}
	return command + " -t '=" + name + "'"
}

func createTmuxScript(name string, cols, rows int) string {
	// Detached creation lets us detect startup errors before starting the PTY.
	// Concurrent clients may race to create the same workspace tab.
	target := " -t =" + name
	return checkTmux + tmux + " has-session" + target + " 2>/dev/null ||\n" +
		fmt.Sprintf("%s start-server \\;%s \\; new-session -d -s %s -x %d -y %d \\; set-option status off", tmux, historyLimit, name, cols, rows) +
		" ||\n" + tmux + " has-session" + target + " || exit 1\n" + tmuxMouseSetup
}

func parseSessions(output, scope string) []TmuxSession {
	sessions := []TmuxSession{}
	for _, line := range strings.Split(output, "\n") {
		f := strings.Split(line, "|")
		if len(f) != 5 || !validTarget(scope, f[0]) {
			continue
		}
		created, e1 := strconv.ParseInt(f[1], 10, 64)
		attached, e2 := strconv.Atoi(f[2])
		windows, e3 := strconv.Atoi(f[3])
		if e1 != nil || e2 != nil || e3 != nil {
			continue
		}
		label, err := hex.DecodeString(strings.TrimPrefix(f[4], "b"))
		if err != nil {
			label = nil
		}
		sessions = append(sessions, TmuxSession{ID: f[0], Label: string(label), Created: created, Attached: attached, Windows: windows})
	}
	return sessions
}

func tmuxScript(scope string, req TmuxRequest) (string, error) {
	if req.Action == "list" {
		// Absence of a socket is normal before the first session and after the last one.
		return checkTmux + `export LC_ALL=C
result=$(` + tmux + ` list-sessions -F '#{session_name}|#{session_created}|#{session_attached}|#{session_windows}|#{@vpscoop_label}' 2>&1) || {
  case "$result" in
    "no server running on "*|"no sessions"|"error connecting to "*" (No such file or directory)") exit 0 ;;
    *) echo "$result" >&2; exit 1 ;;
  esac
}
printf '%s\n' "$result"`, nil
	}
	if !validTarget(scope, req.ID) {
		return "", ErrInvalidTmux
	}
	target := " -t =" + req.ID
	pane := target + ":"
	switch req.Action {
	case "cwd":
		return tmux + " display-message -p" + pane + " '#{pane_current_path}'", nil
	case "preview":
		return tmux + " capture-pane -p -S -80" + pane, nil
	case "split-horizontal", "split-vertical":
		axis := " -h"
		if req.Action == "split-vertical" {
			axis = " -v"
		}
		return tmux + " split-window" + axis + pane + " -c '#{pane_current_path}'", nil
	case "next-pane":
		return tmux + " select-pane" + pane + ".+", nil
	case "rename":
		label := strings.TrimSpace(req.Label)
		if label == "" || utf8.RuneCountInString(label) > 48 || strings.IndexFunc(label, unicode.IsControl) >= 0 {
			return "", ErrInvalidTmux
		}
		// A user option keeps the immutable target stable across devices and bookmarks.
		return tmux + " set-option" + pane + " @vpscoop_label b" + hex.EncodeToString([]byte(label)), nil
	case "kill":
		if req.Confirm {
			return tmux + " kill-session" + target, nil
		}
	}
	return "", ErrInvalidTmux
}

// ManageTmux always uses the current client's SSH egress, including RemoteStore.
func ManageTmux(host store.HostWithSecrets, endpoint string, req TmuxRequest) (TmuxResult, error) {
	var result TmuxResult
	scope := terminalScope(host, endpoint)
	script, err := tmuxScript(scope, req)
	if err != nil {
		return result, err
	}
	client, err := Dial(host)
	if err != nil {
		return result, err
	}
	defer client.Close()
	out, err := runTmux(client, script)
	if err != nil {
		return result, err
	}
	switch req.Action {
	case "list":
		result.Sessions = parseSessions(out, scope)
	case "cwd":
		if out != strings.TrimSpace(out) || !strings.HasPrefix(out, "/") || strings.ContainsAny(out, "\r\n\x00") || !utf8.ValidString(out) {
			return result, errors.New("无法确定 tmux 当前目录")
		}
		result.Cwd = out
	case "preview":
		result.Preview = strings.TrimRight(out, "\n")
	}
	return result, nil
}
