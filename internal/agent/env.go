package agent

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// GUI launches (Wails/launchd/systemd) get a minimal PATH without nvm/volta/brew,
// so pi's `#!/usr/bin/env node` shebang exits 127. Rebuild a PATH a login shell would see.

var (
	loginPathOnce sync.Once
	loginPath     string
)

func loginShellPath() string {
	loginPathOnce.Do(func() {
		if runtime.GOOS == "windows" {
			return
		}
		shell := os.Getenv("SHELL")
		if shell == "" {
			shell = "/bin/sh"
		}
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		const marker = "__VPSCOOP_PATH__"
		cmd := exec.CommandContext(ctx, shell, "-ilc", "printf '"+marker+"%s"+marker+"' \"$PATH\"")
		cmd.Stdin = nil
		out, err := cmd.Output()
		if err != nil && len(out) == 0 {
			return
		}
		s := string(out)
		if i := strings.Index(s, marker); i >= 0 {
			s = s[i+len(marker):]
			if j := strings.Index(s, marker); j >= 0 {
				loginPath = s[:j]
			}
		}
	})
	return loginPath
}

// newestNodeBins globs versioned node dirs (…/v24.1.0/…) newest first.
func newestNodeBins(pattern string) []string {
	matches, _ := filepath.Glob(pattern)
	key := func(p string) [3]int {
		var v [3]int
		for _, seg := range strings.Split(p, string(filepath.Separator)) {
			if !strings.HasPrefix(seg, "v") {
				continue
			}
			nums := strings.SplitN(seg[1:], ".", 3)
			ok := len(nums) == 3
			for i := 0; ok && i < 3; i++ {
				n, err := strconv.Atoi(nums[i])
				ok = err == nil
				v[i] = n
			}
			if ok {
				return v
			}
			v = [3]int{}
		}
		return v
	}
	sort.SliceStable(matches, func(i, j int) bool {
		a, b := key(matches[i]), key(matches[j])
		for k := 0; k < 3; k++ {
			if a[k] != b[k] {
				return a[k] > b[k]
			}
		}
		return false
	})
	return matches
}

func nodeManagerDirs(home string) []string {
	var dirs []string
	if v := os.Getenv("NVM_BIN"); v != "" {
		dirs = append(dirs, v)
	}
	if home == "" {
		return dirs
	}
	dataHome := os.Getenv("XDG_DATA_HOME")
	if dataHome == "" {
		dataHome = filepath.Join(home, ".local", "share")
	}
	dirs = append(dirs,
		filepath.Join(dataHome, "pi-node", "current", "bin"),
		filepath.Join(home, ".local", "bin"),
		filepath.Join(home, ".pi", "agent", "bin"),
		filepath.Join(home, ".volta", "bin"),
		filepath.Join(home, ".bun", "bin"),
		filepath.Join(home, ".asdf", "shims"),
		filepath.Join(dataHome, "mise", "shims"),
		filepath.Join(dataHome, "fnm", "aliases", "default", "bin"),
		filepath.Join(home, ".fnm", "aliases", "default", "bin"),
		filepath.Join(home, ".npm-global", "bin"),
	)
	dirs = append(dirs, newestNodeBins(filepath.Join(home, ".nvm", "versions", "node", "*", "bin"))...)
	dirs = append(dirs, newestNodeBins(filepath.Join(dataHome, "fnm", "node-versions", "*", "installation", "bin"))...)
	return dirs
}

var systemDirs = []string{"/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"}

// augmentedPath merges the process PATH, the login shell PATH and well-known node locations.
func augmentedPath() string {
	home, _ := os.UserHomeDir()
	var parts []string
	if v := strings.TrimSpace(os.Getenv("VPSCOOP_NODE_BIN")); v != "" {
		parts = append(parts, filepath.Dir(v))
	}
	parts = append(parts, filepath.SplitList(os.Getenv("PATH"))...)
	parts = append(parts, filepath.SplitList(loginShellPath())...)
	parts = append(parts, nodeManagerDirs(home)...)
	if runtime.GOOS != "windows" {
		parts = append(parts, systemDirs...)
	}
	seen := map[string]bool{}
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p == "" || seen[p] {
			continue
		}
		if info, err := os.Stat(p); err != nil || !info.IsDir() {
			continue
		}
		seen[p] = true
		out = append(out, p)
	}
	return strings.Join(out, string(os.PathListSeparator))
}

// lookPathIn is exec.LookPath against an explicit PATH.
func lookPathIn(name, path string) (string, error) {
	for _, dir := range filepath.SplitList(path) {
		candidates := []string{filepath.Join(dir, name)}
		if runtime.GOOS == "windows" {
			candidates = []string{filepath.Join(dir, name+".cmd"), filepath.Join(dir, name+".exe"), filepath.Join(dir, name)}
		}
		for _, c := range candidates {
			if info, err := os.Stat(c); err == nil && !info.IsDir() && (runtime.GOOS == "windows" || info.Mode()&0111 != 0) {
				return c, nil
			}
		}
	}
	return "", exec.ErrNotFound
}

// withPath replaces PATH in env.
func withPath(env []string, path string) []string {
	out := make([]string, 0, len(env)+1)
	for _, kv := range env {
		if len(kv) >= 5 && strings.EqualFold(kv[:5], "PATH=") {
			continue
		}
		out = append(out, kv)
	}
	return append(out, "PATH="+path)
}
