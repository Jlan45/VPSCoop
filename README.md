# VPSCoop

> 自托管的 VPS 运维控制台：主机库、SSH 终端、文件、监控告警、账单与密钥集中在一处，单个 Go 二进制即可部署，也提供 macOS / Windows / Linux 桌面客户端。

## 核心特性

- **主机总览**：表格与卡片两种视图，按分组折叠，可排序、筛选（在线 / 告警 / 离线 / 30 天内到期）和全文搜索；支持键盘操作（`↑↓` / `j k` 选择、`Enter` 详情、`T` 终端、`F` 文件）。
- **大屏模式**：全屏展示全部主机的实时负载，异常主机排在最前，适合挂在副屏或机房显示器上。
- **实时监控与告警**：CPU、内存、磁盘、网络、负载、SSH 延迟、月度流量与配额。服务端模式保存 7 天历史，按阈值、离线和流量配额告警，可推送 Telegram 或 Webhook。未安装探针时通过 SSH 采集，也可一键安装轻量探针 `vpscoop-agent`。
- **主机详情**：概览、进程（结束 / 强杀）、Docker 容器（日志 / 启停 / 重启）、监听端口与公网暴露、网络出口与三网回程、tmux 会话、账单凭证和设置集中在一个页面。
- **在线 SSH 终端**：基于 WebSocket + `xterm.js`，支持远程 tmux 会话跨设备恢复、分屏、只读旁观、鼠标滚轮回看与复制，侧栏显示实时指标；拖入文件即可上传到当前目录。
- **基于 SCP 的文件管理**：原生 `scp -f` / `scp -t` 协议传输，支持目录浏览、拖拽上传、下载、新建文件夹、重命名、删除及在线文本预览 / 编辑。
- **多 IP / 多入口登录**：单台 VPS 可配置主入口和多个备用入口（IPv4、原生 IPv6、中转线路、DDNS、Tailscale 等）。SSH / SCP / 监控默认在所有入口间自动竞速并记住上次成功的通道，也可锁定单一入口。
- **账单与到期管理**：记录服务商、地区、配置、价格与计费周期，按币种汇总月度 / 年度支出，提示即将到期主机，可上传 PDF / 图片账单凭证并导出 CSV。
- **SSH 密钥库**：在线生成 **Ed25519 / ECDSA (P-256/P-384/P-521) / RSA (2048/3072/4096)** 密钥对或导入已有私钥，可自动注入远程主机并验证免密登录。
- **Tailscale 联动**：一键在远程 VPS 安装并加入 Tailnet（`tailscale up`），自动把 `100.x.y.z` 回填为备用入口。
- **一键迁移**：导入 Termius 导出的 OpenSSH Config（`~/.ssh/config`）、CSV 或 JSON，自动去重。
- **命令面板与内置助手**：`Ctrl+K`（macOS 为 `⌘K`）搜索主机、跳转页面和执行操作；`Ctrl+J`（`⌘J`）打开内置运维助手，可诊断主机、执行命令和管理主机库。
- **主密钥加密与同步**：
  - 首次启动设置**主密钥（Master Key）**，通过 `PBKDF2-SHA256` 派生 `AES-256-GCM` 密钥，既用于解锁面板也用于加密数据库中的全部敏感凭据。跨设备迁移只需拷贝 `vpscoop.db` 并用同一主密钥解锁。
  - 支持本地 `.vpscoop` 全量加密导出 / 恢复，以及 **WebDAV 云盘同步**（坚果云、Nextcloud、AList、群晖 NAS 等）。
- **AI 运维接入（MCP + Skill）**：内置 `./vpscoop mcp` 标准 stdio MCP Server（19 个工具）与 `skills/vpscoop/SKILL.md`。
- **在线升级**：在「设置 → 版本与升级」检查新版本、查看更新日志并一键升级重启。
- **浅色 / 深色主题**：默认浅色，可在侧栏底部切换；终端在两种主题下都保持深色。

## 桌面客户端

[Releases](https://github.com/Jlan45/VPSCoop/releases/latest) 提供 macOS（Apple Silicon，`.dmg`）、Windows 和 Linux 桌面客户端。客户端可以单独使用本地数据库，也可以连接一台 VPSCoop 服务端作为数据源。连接服务端时主机、告警和历史监控来自服务端，SSH 仍从当前设备直连。

单独使用时监控只在客户端打开期间采集，不保存历史也不发送告警；需要长期历史和告警时请部署服务端。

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

## 一键部署（Linux / macOS）

在目标服务器运行（自动下载最新 Release）：

```bash
curl -fsSL https://raw.githubusercontent.com/Jlan45/VPSCoop/main/scripts/install.sh | bash
```

Linux（systemd）会自动安装到 `/usr/local/bin/vpscoop` 并启动 `vpscoop.service`，默认监听 `http://localhost:8090`，数据目录 `/var/lib/vpscoop`。

---

## 从源码编译运行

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

## AI 助手集成（MCP Server）

在支持 MCP 的客户端（Antigravity / Cursor / Claude Desktop 等）中配置：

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
