<div align="center">

<img src="web/public/icons/icon.svg" width="88" alt="VPSCoop" />

# VPSCoop

**自托管的 VPS 运维控制台**

主机库 · SSH 终端 · 文件 · 监控告警 · 账单 · 密钥，一个 Go 二进制全部搞定

[![Release](https://img.shields.io/github/v/release/Jlan45/VPSCoop?style=flat-square&color=18181b)](https://github.com/Jlan45/VPSCoop/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/Jlan45/VPSCoop/release.yml?style=flat-square&label=CI)](https://github.com/Jlan45/VPSCoop/actions/workflows/release.yml)
[![Go](https://img.shields.io/github/go-mod/go-version/Jlan45/VPSCoop?style=flat-square&color=00ADD8)](go.mod)
![Platforms](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-52525b?style=flat-square)

[快速开始](#快速开始) · [功能](#功能) · [界面预览](#界面预览) · [桌面客户端](#桌面客户端) · [AI 接入](#ai-接入mcp) · [从源码构建](#从源码构建)

<br />

<img src="docs/screenshots/fleet.webp" alt="主机总览" />

</div>

---

## 快速开始

在 Linux / macOS 服务器上运行（自动下载最新 Release）：

```bash
curl -fsSL https://raw.githubusercontent.com/Jlan45/VPSCoop/main/scripts/install.sh | bash
```

Linux（systemd）会安装到 `/usr/local/bin/vpscoop` 并启动 `vpscoop.service`，监听 `http://localhost:8090`，数据保存在 `/var/lib/vpscoop`。打开页面设置主密钥即可开始使用。

> 想在自己电脑上直接用？下载 [桌面客户端](#桌面客户端)。

---

## 功能

<table>
  <tr><th align="left">特性</th><th align="left">说明</th></tr>
  <tr><td nowrap>🖥️ <b>主机总览</b></td><td>表格 / 卡片两种视图，按分组折叠，排序、筛选（在线 / 告警 / 离线 / 30 天内到期）、全文搜索，<code>j</code> <code>k</code> <code>Enter</code> <code>T</code> <code>F</code> 键盘直达</td></tr>
  <tr><td nowrap>📺 <b>大屏模式</b></td><td>全屏展示全部主机实时负载，异常主机置顶，适合挂在副屏</td></tr>
  <tr><td nowrap>📈 <b>监控告警</b></td><td>CPU / 内存 / 磁盘 / 网络 / 负载 / SSH 延迟 / 月度流量与配额，保存 7 天历史；阈值、离线、流量告警推送 Telegram 或 Webhook；SSH 免安装采集，或一键部署轻量探针 <code>vpscoop-agent</code></td></tr>
  <tr><td nowrap>🔍 <b>主机详情</b></td><td>进程（结束 / 强杀）、Docker 容器（日志 / 启停）、监听端口与公网暴露、出口 IP 与三网回程、tmux 会话、账单凭证，集中在一个页面</td></tr>
  <tr><td nowrap>⌨️ <b>在线终端</b></td><td><code>xterm.js</code> + 远程 tmux：跨设备恢复、分屏、只读旁观、滚轮回看与复制；侧栏实时指标；拖入文件直接上传到当前目录</td></tr>
  <tr><td nowrap>📁 <b>文件管理</b></td><td>原生 SCP 协议：浏览、拖拽上传、下载、新建、重命名、删除、在线编辑文本</td></tr>
  <tr><td nowrap>🛣️ <b>多入口登录</b></td><td>主地址 + 任意备用入口（IPv6、中转、DDNS、Tailscale…），SSH / SCP / 监控自动竞速并记住最快通道</td></tr>
  <tr><td nowrap>💰 <b>账单到期</b></td><td>服务商、配置、价格与周期，按币种汇总月度 / 年度支出，到期提醒，PDF / 图片凭证，导出 CSV</td></tr>
  <tr><td nowrap>🔑 <b>密钥库</b></td><td>生成 Ed25519 / ECDSA / RSA 密钥或导入私钥，一键注入远程主机并验证免密登录</td></tr>
  <tr><td nowrap>🔗 <b>Tailscale</b></td><td>一键在 VPS 上安装并加入 Tailnet，自动回填 <code>100.x</code> 地址为备用入口</td></tr>
  <tr><td nowrap>🤖 <b>内置助手</b></td><td><code>Ctrl/⌘ + J</code> 打开运维助手：诊断主机、执行命令、管理主机库；<code>Ctrl/⌘ + K</code> 命令面板搜索一切</td></tr>
  <tr><td nowrap>🔒 <b>加密与同步</b></td><td>主密钥经 PBKDF2-SHA256 派生 AES-256-GCM 加密全部凭据；<code>.vpscoop</code> 加密备份，WebDAV 云盘同步</td></tr>
  <tr><td nowrap>♻️ <b>迁移与升级</b></td><td>导入 Termius / OpenSSH Config / CSV / JSON 并自动去重；设置页一键在线升级</td></tr>
</table>

---

## 界面预览

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/host-overview.webp" alt="主机详情" /><p align="center"><sub>主机详情 · 24 小时趋势与配置</sub></p></td>
    <td width="50%"><img src="docs/screenshots/terminal.webp" alt="终端" /><p align="center"><sub>tmux 终端 · 侧栏实时指标与会话</sub></p></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/bigscreen.webp" alt="大屏" /><p align="center"><sub>大屏模式 · 异常主机置顶</sub></p></td>
    <td><img src="docs/screenshots/fleet-cards.webp" alt="卡片视图" /><p align="center"><sub>卡片视图</sub></p></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/host-processes.webp" alt="进程" /><p align="center"><sub>进程 · 排序、过滤、结束 / 强杀</sub></p></td>
    <td><img src="docs/screenshots/alerts.webp" alt="告警" /><p align="center"><sub>告警事件与推送规则</sub></p></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/billing.webp" alt="账单" /><p align="center"><sub>账单 · 按币种汇总与到期排序</sub></p></td>
    <td><img src="docs/screenshots/palette.webp" alt="命令面板" /><p align="center"><sub>命令面板</sub></p></td>
  </tr>
</table>

<details>
<summary>深色主题</summary>
<br />
<img src="docs/screenshots/fleet-dark.webp" alt="深色主题" />
</details>

<sub>截图使用演示数据，主机地址均为文档保留网段。默认浅色主题，可在侧栏底部切换。</sub>

---

## 桌面客户端

[Releases](https://github.com/Jlan45/VPSCoop/releases/latest) 提供三个平台的桌面客户端：

| 平台 | 文件 |
| --- | --- |
| macOS（Apple Silicon） | `VPSCoop-darwin-arm64.dmg` |
| Windows | `vpscoop-desktop-windows-amd64.exe` |
| Linux | `vpscoop-desktop-linux-amd64` |

客户端可以**单独使用**本地数据库，也可以**连接一台 VPSCoop 服务端**作为数据源：此时主机、告警和历史监控来自服务端，SSH 仍从当前设备直连。单独使用时监控只在客户端打开期间采集，不保存历史也不发送告警。

> macOS 版本未经公证，首次打开需在「系统设置 → 隐私与安全性」中允许运行。

---

## 远程终端与 tmux

在主机详情的「设置」页选择「新建终端模式」。已有主机默认使用自动模式，修改设置仅影响新终端。VPSCoop 不会自动安装远程软件。

| 模式 | 连接行为 |
| --- | --- |
| 自动 | 优先在目标主机创建 tmux 会话，初始化失败时使用普通 Shell 并显示回退标识 |
| 仅 tmux | 需要远端已安装 tmux 且支持 SSH 执行命令，无法启动时显示错误 |
| 普通 Shell | 直接启动 SSH Shell，浏览器刷新可接回后端仍在运行的会话 |

在主机详情的「会话」页，或终端工具栏的「会话」按钮，按登录端点查看当前账户的会话，可以重命名、查看当前目录和近期输出、恢复或旁观。旁观模式禁用终端输入，不改变面板账户权限。

- **滚动与复制**：滚轮向上即进入 tmux 历史回看（保留 5 万行），滚回底部自动退出；`less`、`man` 等全屏程序中滚轮仍滚动其内容。直接拖动选择即复制到系统剪贴板；按住 `Shift`（macOS 为 `Option`）拖动为浏览器原生选择，之后用 `Ctrl+C`（`⌘C`）复制，无选中内容时 `Ctrl+C` 仍发送中断。
- 点击「转后台」保留远程程序。关闭标签时可选择保留或确认结束整个会话。结束会话会同时关闭所有窗口和分屏。
- 切换到其他标签 60 秒后，原 tmux 标签释放 SSH 连接，切回时重新附加。意外断线后最多自动重试 5 次。恢复失败时可以手动重连，已结束的会话不会自动重建。
- 使用工具栏左右分屏、上下分屏或切换面板，也可以直接点击面板切换，或按 `Ctrl+B` 后按方向键。
- 打开文件侧栏或拖入文件时，VPSCoop 查询当前 tmux 面板的工作目录。无法确认目录时，侧栏提示并打开主目录，拖拽上传停止。

**锁定面板、退出客户端和升级 VPSCoop 会断开本端连接，远程 tmux 会话仍可能运行。** VPS 重启、tmux 服务退出或远端注销时清理进程都会导致会话丢失。删除主机或更换地址、端点、登录用户前，建议先检查后台任务。

VPSCoop 使用独立的 `vpscoop` 套接字，不加载个人 tmux 配置，只为自己的会话开启鼠标模式和更长的历史。也可用同一 SSH 账户执行 `tmux -L vpscoop list-sessions`，再使用预览中的 `tmux -L vpscoop attach -t <会话 ID>` 命令接入。重命名只改变显示名称。

---

## 从源码构建

环境要求：Go `1.22+`（测试使用 `1.26`）、Node.js `20+`。

```bash
# 1. 构建前端并嵌入 Go 二进制
cd web && npm ci && npm run build && cd ..

# 2. 编译纯 Go 静态二进制（无需 CGO）
CGO_ENABLED=0 go build -ldflags="-s -w" -o vpscoop .

# 3. 启动服务
./vpscoop
```

### 环境变量

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `VPSCOOP_ADDR` | `:8090` | HTTP 监听地址 |
| `VPSCOOP_DATA_DIR` | `./data` | 数据库 `vpscoop.db` 与 Invoice 附件存储目录 |
| `VPSCOOP_MASTER_KEY` | 无 | 可选：无头模式 / MCP 启动时自动解锁数据库的主密钥 |
| `VPSCOOP_ALLOWED_ORIGINS` | 无 | 可选：额外允许的 WebSocket 来源（逗号分隔，如 `https://vps.example.com`），反向代理改写了 Host 且未传 `X-Forwarded-Host` 时使用 |
| `VPSCOOP_PI_BIN` | 自动查找 | 可选：内置运维助理 `pi` 可执行文件路径 |
| `VPSCOOP_NODE_BIN` | 自动查找 | 可选：`pi` 使用的 `node` 路径（GUI / systemd 启动找不到 node 导致 exit 127 时使用） |

---

## AI 接入（MCP）

`./vpscoop mcp` 是标准 stdio MCP Server，提供 19 个工具（主机增删改查、SSH 执行、SCP 读写、密钥注入、网络测试、Tailscale、账单凭证等），另附 [`skills/vpscoop/SKILL.md`](skills/vpscoop/SKILL.md)。在支持 MCP 的客户端（Cursor / Claude Desktop 等）中配置：

```json
{
  "mcpServers": {
    "vpscoop": {
      "command": "/usr/local/bin/vpscoop",
      "args": ["mcp"],
      "env": {
        "VPSCOOP_DATA_DIR": "/var/lib/vpscoop",
        "VPSCOOP_MASTER_KEY": "你的主密钥"
      }
    }
  }
}
```
