package monitor

import (
	"fmt"
	"strings"

	"vpscoop/internal/store"
)

// BuildAgentInstallScript generates a self-contained POSIX install script for vpscoop-agent.
// It tries to download the prebuilt static Go binary from GitHub Releases first, and gracefully
// falls back to installing a zero-dependency shell daemon if GitHub is unreachable.
func BuildAgentInstallScript(serverURL, hostID, token, repo string) string {
	serverURL = strings.TrimRight(strings.TrimSpace(serverURL), "/")
	if strings.TrimSpace(repo) == "" {
		repo = "Jlan45/VPSCoop"
	}

	header := fmt.Sprintf("set -e\nSERVER_URL=%q\nHOST_ID=%q\nAGENT_TOKEN=%q\nREPO=%q\n", serverURL, hostID, token, repo)
	const body = `
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
else
  SUDO=""
fi

ARCH=$(uname -m)
case "$ARCH" in
  x86_64|amd64) GOARCH="amd64" ;;
  aarch64|arm64) GOARCH="arm64" ;;
  *) GOARCH="" ;;
esac

BIN_PATH="/usr/local/bin/vpscoop-agent"
MODE="binary"

if [ -n "$GOARCH" ]; then
  DL_URL="https://github.com/${REPO}/releases/latest/download/vpscoop-agent-linux-${GOARCH}"
  echo "Downloading ${DL_URL} ..."
  TMP_BIN="/tmp/vpscoop-agent.$$"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --connect-timeout 12 --max-time 60 -o "$TMP_BIN" "$DL_URL" || rm -f "$TMP_BIN"
  elif command -v wget >/dev/null 2>&1; then
    wget -q --timeout=15 -O "$TMP_BIN" "$DL_URL" || rm -f "$TMP_BIN"
  fi
  if [ -s "$TMP_BIN" ] && head -c 4 "$TMP_BIN" | grep -q ELF; then
    $SUDO mv "$TMP_BIN" "$BIN_PATH"
    $SUDO chmod +x "$BIN_PATH"
    echo "Installed Go static binary: ${BIN_PATH}"
  else
    rm -f "$TMP_BIN"
    MODE="shell"
  fi
else
  MODE="shell"
fi

if [ "$MODE" = "shell" ]; then
  echo "GitHub binary unavailable, installing built-in lightweight shell agent..."
  $SUDO tee "$BIN_PATH" >/dev/null <<'AGENT_EOF'
#!/bin/sh
SERVER=""
HOST_ID=""
TOKEN=""
INTERVAL=2
while [ "$#" -gt 0 ]; do
  case "$1" in
    --server) SERVER="$2"; shift 2 ;;
    --host-id) HOST_ID="$2"; shift 2 ;;
    --token) TOKEN="$2"; shift 2 ;;
    --interval) INTERVAL="${2%s}"; shift 2 ;;
    *) shift ;;
  esac
done
ENDPOINT="${SERVER%/}/api/monitor/agent/push"
PREV_TOTAL=0; PREV_IDLE=0; PREV_RX=0; PREV_TX=0; PREV_TS=0
while true; do
  NOW=$(date +%s)
  set -- $(awk 'NR==1{t=$2+$3+$4+$5+$6+$7+$8; i=$5+$6; printf "%.0f %.0f", t, i; exit}' /proc/stat)
  CT=$1; CI=$2
  CPU=0
  if [ "$PREV_TOTAL" -gt 0 ] && [ "$CT" -gt "$PREV_TOTAL" ]; then
    CPU=$(awk -v ct="$CT" -v pt="$PREV_TOTAL" -v ci="$CI" -v pi="$PREV_IDLE" 'BEGIN{dt=ct-pt; di=ci-pi; if(di<0)di=0; p=(dt-di)/dt*100; if(p<0)p=0; if(p>100)p=100; printf "%.1f", p}')
  fi
  PREV_TOTAL=$CT; PREV_IDLE=$CI

  set -- $(awk '/^MemTotal:/{mt=$2} /^MemAvailable:/{ma=$2} /^MemFree:/{mf=$2} /^Buffers:/{bf=$2} /^Cached:/{ca=$2} /^SwapTotal:/{st=$2} /^SwapFree:/{sf=$2} END{if(ma==0)ma=mf+bf+ca; if(ma>mt)ma=mt; mu=mt-ma; mp=(mt>0)?(mu/mt*100):0; su=(st>sf)?(st-sf):0; printf "%.0f %.0f %.1f %.0f %.0f", mu*1024, mt*1024, mp, su*1024, st*1024}' /proc/meminfo)
  MU=$1; MT=$2; MP=$3; SU=$4; ST=$5

  set -- $(df -P -k / 2>/dev/null | awk 'NR==2{dt=$2*1024; du=$3*1024; dp=(dt>0)?(du/dt*100):0; printf "%.0f %.0f %.1f", du, dt, dp}')
  DU=${1:-0}; DT=${2:-0}; DP=${3:-0}

  set -- $(awk 'NR>2{gsub(":"," "); if($1!="lo" && $1!~"^veth" && $1!~"^docker" && $1!~"^br-") {rx+=$2; tx+=$10}} END{printf "%.0f %.0f", rx+0, tx+0}' /proc/net/dev)
  RX=$1; TX=$2
  DRX=0; DTX=0; RXB=0; TXB=0
  if [ "$PREV_TS" -gt 0 ] && [ "$NOW" -gt "$PREV_TS" ]; then
    ELAPSED=$((NOW - PREV_TS))
    if [ "$RX" -ge "$PREV_RX" ]; then DRX=$((RX - PREV_RX)); RXB=$((DRX / ELAPSED)); fi
    if [ "$TX" -ge "$PREV_TX" ]; then DTX=$((TX - PREV_TX)); TXB=$((DTX / ELAPSED)); fi
  fi
  PREV_RX=$RX; PREV_TX=$TX; PREV_TS=$NOW

  set -- $(awk '{print $1,$2,$3}' /proc/loadavg)
  L1=${1:-0}; L5=${2:-0}; L15=${3:-0}
  UP=$(awk '{printf "%.0f", $1}' /proc/uptime)

  JSON="{\"hostId\":\"${HOST_ID}\",\"agentVersion\":\"shell\",\"cpuPercent\":${CPU},\"memUsedBytes\":${MU},\"memTotalBytes\":${MT},\"memPercent\":${MP},\"swapUsedBytes\":${SU},\"swapTotalBytes\":${ST},\"diskUsedBytes\":${DU},\"diskTotalBytes\":${DT},\"diskPercent\":${DP},\"netRxBps\":${RXB},\"netTxBps\":${TXB},\"netRxTotal\":${RX},\"netTxTotal\":${TX},\"deltaRx\":${DRX},\"deltaTx\":${DTX},\"load1\":${L1},\"load5\":${L5},\"load15\":${L15},\"uptimeSec\":${UP}}"
  curl -fsS -m 5 -X POST "$ENDPOINT" -H "Content-Type: application/json" -H "Authorization: Bearer ${TOKEN}" -d "$JSON" >/dev/null 2>&1 || true
  sleep "$INTERVAL"
done
AGENT_EOF
  $SUDO chmod +x "$BIN_PATH"
fi

if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  $SUDO tee /etc/systemd/system/vpscoop-agent.service >/dev/null <<SERVICE_EOF
[Unit]
Description=VPSCoop Lightweight Monitor Agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=${BIN_PATH} --server ${SERVER_URL} --host-id ${HOST_ID} --token ${AGENT_TOKEN} --interval 2s
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
SERVICE_EOF
  $SUDO systemctl daemon-reload
  $SUDO systemctl enable --now vpscoop-agent.service
  $SUDO systemctl restart vpscoop-agent.service
  echo "AGENT_MODE=${MODE}"
  echo "SYSTEMD_ACTIVE=$($SUDO systemctl is-active vpscoop-agent.service || true)"
else
  $SUDO pkill -f "/usr/local/bin/vpscoop-agent" >/dev/null 2>&1 || true
  $SUDO nohup "$BIN_PATH" --server "$SERVER_URL" --host-id "$HOST_ID" --token "$AGENT_TOKEN" --interval 2s >/var/log/vpscoop-agent.log 2>&1 </dev/null &
  echo "AGENT_MODE=${MODE}"
  echo "SYSTEMD_ACTIVE=nohup"
fi
`
	return header + body
}

// InstallAgentViaSSH deploys and starts vpscoop-agent on host using its stored SSH credentials.
func InstallAgentViaSSH(host store.HostWithSecrets, serverURL, token, repo string) (string, error) {
	script := BuildAgentInstallScript(serverURL, host.ID, token, repo)
	return runSSHScript(host, script)
}

// UninstallAgentViaSSH stops and removes vpscoop-agent from host.
func UninstallAgentViaSSH(host store.HostWithSecrets) (string, error) {
	const script = `if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
else
  SUDO=""
fi
if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  $SUDO systemctl disable --now vpscoop-agent.service >/dev/null 2>&1 || true
  $SUDO rm -f /etc/systemd/system/vpscoop-agent.service
  $SUDO systemctl daemon-reload >/dev/null 2>&1 || true
fi
$SUDO pkill -f "/usr/local/bin/vpscoop-agent" >/dev/null 2>&1 || true
$SUDO rm -f /usr/local/bin/vpscoop-agent
echo "uninstalled"`
	return runSSHScript(host, script)
}
