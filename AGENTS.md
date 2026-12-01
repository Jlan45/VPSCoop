# AGENTS.md — VPSCoop 项目架构与开发规范

本文件为 AI Coding Agents 与开发者提供 VPSCoop 的架构全景、关键约束、避坑指南与发版流程。

---

## 1. 项目概览

**VPSCoop** 是一款集 **加密主机库（Vault）+ Web/桌面 SSH 终端 + SCP 文件管理 + 实时监控与轻量探针 + 账单/到期管理 + HTTP MCP / 内置 AI 运维助理** 于一体的个人 VPS 管理与监控指挥台。

### 三种运行形态
1. **常驻服务端 (`main.go`, `//go:build !desktop`)**
   - 单二进制运行（默认 `:8090`），内嵌 `web/dist` 静态前端。
   - 持有主库 `data/vpscoop.db`（AES-GCM 加密凭证）和独立监控库 `data/monitor.db`（WAL 模式，存 24h/7d 历史曲线、月流量、告警事件）。
   - 24×7 持续运行监控接收（探针上报 + SSH 兜底）与告警引擎（Telegram / Webhook）。
2. **桌面客户端 (`main_desktop.go`, `//go:build desktop`)**
   - 基于 Wails v2，本地起 `127.0.0.1:0` 后端服务。
   - **纯本地模式**：使用本地 SQLite，监控采用按需引用计数（前端断开 30s 自动释放连接）。
   - **远程模式 (`RemoteStore` · 远程数据·本地出口)**：Vault 数据与监控 SSE 流透传自远程 VPSCoop 服务端，而 SSH 终端、SCP、单机透视（htop/Docker/端口）与 AI 助理走本机直连出口。
3. **独立轻量探针 (`cmd/vpscoop-agent/main.go`)**
   - 纯 Go 零依赖静态二进制（`linux-amd64` / `linux-arm64`），每 2 秒通过 `POST /api/monitor/agent/push` 携带单主机 HMAC Bearer Token 主动推送系统指标。

---

## 2. 目录结构

```text
.
├── main.go                       # 服务端入口 (!desktop)
├── main_desktop.go               # Wails 桌面端入口 (desktop)
├── cmd/vpscoop-agent/main.go     # 独立轻量监控探针
├── internal/
│   ├── api/                      # HTTP/WS/SSE API handlers (handlers.go, monitor.go, remote.go, upgrade.go, agent.go)
│   ├── app/                      # 启动引导、DataDir 解析、内嵌 SPA 路由
│   ├── monitor/                  # 实时监控引擎 (types, storage, collector, inspector, alerts, manager, agent_deploy)
│   ├── store/                    # DataStore 接口、SQLite Store、RemoteStore 远程代理
│   ├── ssh/                      # SSH Dial、持久化终端会话 Manager、三网链路探测
│   ├── scp/                      # SFTP/SCP 文件管理
│   ├── keys/                     # SSH 密钥库与自动注入
│   ├── tailscale/                # Tailscale 检测与组网
│   ├── backup/ & webdav/         # 加密备份与 WebDAV 云同步
│   ├── mcp/                      # HTTP / Stdio MCP Server
│   ├── agent/                    # 内置 AI 运维助理 (pi)
│   └── version/version.go        # 唯一版本号源码声明
├── web/                          # React 19 + TypeScript + Vite 6 + Tailwind CSS v4
│   └── src/
│       ├── App.tsx               # 主布局、侧边栏、全局 SSE 订阅、工作区多标签
│       ├── index.css             # 深色默认主题 + html.light 浅色主题全局覆写规则
│       ├── api.ts & types.ts     # API 客户端与类型定义
│       └── components/           # 各功能视图、弹窗、抽屉组件
└── .github/workflows/release.yml # CI 测试与全平台发布流水线
```

---

## 3. 核心开发规范与避坑指南

### 3.1 前端主题规范（极易踩坑！）
- 本项目默认使用深色 Tailwind 任意色值（如 `bg-[#09090b]`、`bg-[#111114]`、`bg-white/[0.04]`），并通过 [web/src/index.css](web/src/index.css) 里的 `html.light` 规则统一覆写为浅色主题。
- **严禁使用未在 `index.css` 中注册的深色任意背景色或带透明度后缀**（例如曾因 `bg-[#111114]/80`、`bg-[#141418]`、`bg-white/[0.06]` 未在 `html.light` 中覆写，导致浅色模式出现“黑底黑字”）。
- 新增任何深色背景类时，**必须同步检查并补全 `web/src/index.css` 中 `html.light` 的对应映射**。
- 布局防挤压原则：
  - 侧边栏（`w-64`）与卡片头部凡有左右并排元素，左侧文本容器必须加 `min-w-0 flex-1`，右侧按钮组与图标必须加 `shrink-0`。
  - 主机名等用户自定义长文本优先独占整行并允许 `break-words` 换行，同时加 `title` 悬浮提示，避免与过多操作按钮挤在同一行。

### 3.2 React Hooks 与接口请求规范
- **严禁在 `useEffect` 中把回调会更新的父级 prop（如 `initialInfo`）放进触发异步请求的依赖数组**，否则会造成死循环请求（例如打开升级弹窗时无限刷 GitHub API 导致 403 限流）。
- 新增重量级视图或弹窗组件时，在 `App.tsx` 中统一使用 `React.lazy` + `Suspense` 按需加载，保持首屏包体积精简。

### 3.3 后端 SSH 脚本执行规范
- **严禁通过 `sh -c '<script>'` 拼接多行或含单引号（如 `awk '...'`、`docker --format '...'`）的远程脚本**，必然触发单引号冲突导致远程 shell 直接退出。
- 执行多行远程脚本时，**统一使用 `session.Stdin = strings.NewReader(script + "\n")` 配合 `session.Start("sh -s")` / `session.Run("sh -s")`**，并捕获 `session.Stderr` 透出真实错误。
- 远程执行破坏性命令（如 `KillProcess`、`DockerAction`）必须在 Go 侧做严格白名单参数校验（例如 `pid > 1`、正则校验容器 ID、信号仅允许 `TERM/KILL`），前端操作前必须有二次确认。

### 3.4 端云架构与存储边界
- **主库 vs 监控库分离**：`vpscoop.db` 只存核心加密资产（主机、密钥、账单、加密 settings）；高频时序样本、月流量累计、告警历史存放在独立的 `monitor.db`（WAL 模式），避免锁竞争和加密备份膨胀。
- **新增接口必须考虑 `RemoteStore` 远程模式**：
  - 数据读取/历史/SSE 实时流/告警配置在 `s.remoteStore() != nil` 时应优先代理远程服务端。
  - SSH 终端、SCP、单机透视（htop/Docker/端口）、探针 SSH 下发走当前端本地出口。
- **区分桌面端与服务端**：升级检查（`internal/api/upgrade.go`）必须根据 `s.desktopOS != ""` 区分产物名（macOS 桌面端为 `VPSCoop-darwin-{arch}.dmg`，Linux/Windows 桌面端为 `vpscoop-desktop-*`，服务端为 `vpscoop-*`），且 GitHub REST API 需有缓存与 `releases/latest` 302 重定向降级兜底。

---

## 4. 本地构建与验证命令

提交代码前必须确保以下检查全部通过：

```bash
# 1. 前端类型检查与生产构建
cd web && npm run build && cd ..

# 2. Go 单元测试与静态检查
go test -v ./...
CGO_ENABLED=0 go vet ./...

# 3. 编译服务端与独立探针二进制（验证零 CGO 交叉编译）
CGO_ENABLED=0 go build -o /tmp/vpscoop-test .
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -ldflags="-s -w" -o /tmp/vpscoop-agent-test ./cmd/vpscoop-agent
rm -f /tmp/vpscoop-test /tmp/vpscoop-agent-test
```

---

## 5. Git 提交与发版规范

- **不要提交构建缓存文件**：如 `web/tsconfig.tsbuildinfo`、`web/dist`（如未被追踪）、本地编译出的二进制或 `data/` 目录。
- **Commit 风格**：遵循 Conventional Commits，例如：
  - `feat(monitor): ...`
  - `fix(web): ...`
  - `fix(upgrade): ...`
  - `chore(release): bump version to v1.0.x`
- **发版步骤**：
  1. 更新 [internal/version/version.go](internal/version/version.go) 中的 `Version = "v1.0.x"`。
  2. 执行上述前后端构建与测试验证。
  3. 还原 `web/tsconfig.tsbuildinfo`（如有变动），提交源码改动。
  4. 打同名 tag 并推送：`git tag v1.0.x && git push origin main v1.0.x`，由 `.github/workflows/release.yml` 自动构建并发布服务端、桌面端及探针产物。
