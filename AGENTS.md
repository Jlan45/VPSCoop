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
│       ├── App.tsx               # 仅认证闸门（SetupScreen）→ AppProvider → Shell
│       ├── app/                  # context.tsx（全局数据/SSE/标签页/导航，useApp()）、Shell.tsx（侧栏/标签栏/状态栏）、CommandPalette.tsx
│       ├── views/                # 页面：FleetView（表格/卡片）、BigScreen、host/（主机详情各标签）、Billing/Keys/Alerts/Settings
│       ├── components/ui/        # 基础组件（shadcn 风格，Radix）：Button、Dialog、Tabs、Field、Input、Select、confirm()、toast
│       ├── components/ops/       # 运维展示原子：StatusDot、Meter、Sparkline、AreaChart、Th/Td、hostStatus() 等
│       ├── components/           # 终端、文件管理、AI 助手、主机表单、导入/备份/初始化等
│       ├── index.css             # 设计 token（--vp-*）与 Tailwind 主题映射，深/浅色只靠变量切换
│       └── api.ts & types.ts     # API 客户端与类型定义
└── .github/workflows/release.yml # CI 测试与全平台发布流水线
```

---

## 3. 核心开发规范与避坑指南

### 3.1 前端设计规范（新 UI，2027-01 重写）
- **颜色只用 token 类**：`bg-app/surface/elevated/field/muted/hover/active`、`text-fg/fg-secondary/fg-muted/fg-subtle`、`border-border/border-strong`、状态色 `success/warning/danger/info`（可带 `/透明度`）、`bg-primary text-primary-fg`。token 定义在 [web/src/index.css](web/src/index.css)，深浅色只靠 `--vp-*` 变量切换；默认浅色（`index.html` 首帧脚本 + `vpscoop-theme` 记住用户选择）。
- **严禁**：`zinc-*`/`emerald-*` 等原始色阶、十六进制任意色值、`white/[..]`、渐变、`backdrop-blur`、发光阴影、`rounded-2xl/3xl`，以及任何 `html.light .xxx` 覆写规则。
- 颜色只表达状态（在线/告警/离线、阈值、到期），其余一律中性；每个视图最多一个白色主按钮（`variant="primary"`）。
- 组件优先复用 `components/ui`（Button/Dialog/Tabs/Field/Input/Select/Callout）与 `components/ops`（表格 Th/Td、Meter、StatusDot、图表）；数据与导航统一走 `useApp()`，视图内不要各自拉主机列表或开标签页。
- 复制到剪贴板一律用 `copyText()`（[web/src/lib/clipboard.ts](web/src/lib/clipboard.ts)）并按返回值提示成功或失败：局域网 HTTP 访问时 `navigator.clipboard` 不存在，直接调用会静默失败。
- 破坏性操作必须 `await confirm({ ..., destructive: true })`，禁止 `window.confirm/alert`；瞬时反馈用 `toast`，需要阅读的错误用 `<Callout tone="danger">` 留在页面上。
- 密集排版：正文 13px、次要 `text-xs`、表格数字 `tabular-nums`、IP/路径/命令 `font-mono`；行内操作悬停显示。
- 快捷键标签用 `modKey('K')`（macOS 显示 ⌘，其他平台 Ctrl+）；终端内 Ctrl+K/J 属于 shell，不要拦截。
- 布局防挤压：并排元素左侧 `min-w-0 flex-1`，右侧 `shrink-0`；用户自定义长文本加 `truncate` + `title`。

### 3.2 React Hooks 与接口请求规范
- **严禁在 `useEffect` 中把回调会更新的父级 prop（如 `initialInfo`）放进触发异步请求的依赖数组**，否则会造成死循环请求（例如打开升级弹窗时无限刷 GitHub API 导致 403 限流）。
- 新增重量级视图或弹窗组件时，在 `app/Shell.tsx` 中统一使用 `React.lazy` + `Suspense` 按需加载，保持首屏包体积精简。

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
