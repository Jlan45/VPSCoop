# VPSCoop

> 现代化的自托管 VPS 管理面板 —— 融合 **Termius** 布局与 **beautifului.dev** 极简暗色/亮色设计语言，单文件 Go 二进制即可部署。

## 核心特性

- **在线 SSH 终端**：基于 WebSocket + `xterm.js`，支持普通 Shell 和远程 tmux 会话，可跨设备恢复、分屏、预览和只读旁观。
- **基于 SCP 的文件管理**：原生 `scp -f` / `scp -t` 协议传输，支持目录浏览、拖拽上传、下载、新建文件夹、重命名、删除及在线文本预览/编辑。
- **主机库与账单到期管理**：记录主机名称、分组、购买商、机房地区、硬件配置、标签、购买/到期时间、花费与计费周期，提供月度/年度折算总览与即将到期预警。
- **多 IP / 多入口登录**：单台 VPS 可配置主入口 + 多个备用入口（IPv4、原生 IPv6、中转线路、DDNS、Tailscale 等），SSH / SCP / 监控默认在所有入口间自动竞速选路并记住上次成功的通道，也可锁定单一入口连接。
- **SSH 密钥管理 (Keychain)**：支持在线生成 **Ed25519 / ECDSA (P-256/P-384/P-521) / RSA (2048/3072/4096)** 密钥对或导入已有私钥；支持**密钥自动注入到远程主机并验证免密登录**。
- **Tailscale 自动联动**：一键在远程 VPS 安装并加入 Tailnet（`tailscale up`），自动回填 `100.x.y.z` 为备用登录入口。
- **Invoice 账单凭证**：支持为每台 VPS 上传 PDF / 图片账单凭证，支持在线预览与下载。
- **Termius 一键迁移**：支持直接导入 Termius 导出的 OpenSSH Config（`~/.ssh/config`）、CSV 或 JSON，自动去重。
- **单库主密钥加密 & 云盘同步**：
  - 首次启动由用户设置**主密钥（Master Key）**，通过 `PBKDF2-SHA256` 派生 `AES-256-GCM` 密钥，既用于解锁面板也用于加密数据库中的所有敏感凭据。跨设备迁移只需拷贝 `vpscoop.db` 并用同一主密钥解锁。
  - 支持本地 `.vpscoop` 全量加密导出/恢复，以及 **WebDAV 云盘跨端同步**（坚果云、Nextcloud、AList、群晖 NAS 等）。
- **AI 运维接入（MCP + Skill）**：内置 `./vpscoop mcp` 标准 stdio MCP Server（15 个工具）与 `skills/vpscoop/SKILL.md`。

---

## 远程终端与 tmux

在主机编辑页的「新建终端模式」选择连接方式。已有主机默认使用自动模式，修改设置仅影响新终端。VPSCoop 不会自动安装远程软件。

| 模式 | 连接行为 |
| --- | --- |
| 自动 | 优先在目标主机创建 tmux 会话，初始化失败时使用普通 Shell 并显示回退标识 |
| 仅 tmux | 需要远端已安装 tmux 且支持 SSH 执行命令，无法启动时显示错误 |
| 普通 Shell | 直接启动 SSH Shell，浏览器刷新可接回后端仍在运行的会话 |

在主机库点击「远程会话」，或在终端工具栏点击「会话」。按主机和登录端点查看当前账户的会话，可以重命名、查看当前面板目录和近期输出、恢复或旁观。旁观模式禁用终端输入，不改变面板账户权限。桌面远程模式从远端读取主机和标签，SSH 仍从当前设备直连。

- 点击「转后台」保留远程程序。关闭标签时可选择保留或确认结束整个会话。结束会话会同时关闭所有窗口和分屏。
- 切换到其他标签 60 秒后，原 tmux 标签释放 SSH 连接，切回时重新附加。意外断线后最多自动重试 5 次。恢复失败时可以手动重连，已结束的会话不会自动重建。
- 使用工具栏左右分屏、上下分屏或切换面板。也可按 `Ctrl+B` 后按方向键切换面板，按 `[` 查看滚动历史，按 `q` 退出历史浏览。
- 打开 SCP 侧栏或拖入文件时，VPSCoop 查询当前 tmux 面板的工作目录。无法确认目录时，侧栏提示并打开主目录，拖拽上传停止。

**锁定面板、退出客户端和升级 VPSCoop 会断开本端连接，远程 tmux 会话仍可能运行。** VPS 重启、tmux 服务退出或远端注销时清理进程都会导致会话丢失。删除主机或更换地址、端点、登录用户前，建议先检查后台任务。

VPSCoop 使用独立的 `vpscoop` 套接字和默认配置，不加载个人 tmux 配置。也可用同一 SSH 账户执行 `tmux -L vpscoop list-sessions`，再使用预览中的 `tmux -L vpscoop attach -t <会话 ID>` 命令接入。重命名只改变显示名称。

## 一键部署（Linux / macOS）

发布 Release Tag（如 `v1.0.0`）后，在目标服务器运行：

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
