export type AuthType = 'password' | 'key';
export type Currency = 'USD' | 'CNY' | 'EUR' | 'GBP' | 'JPY';
export type BillingCycle =
  | 'monthly'
  | 'quarterly'
  | 'semiannual'
  | 'annual'
  | 'biennial'
  | 'triennial'
  | 'onetime';

export interface HostEndpoint {
  id: string;
  label: string;
  host: string;
  port: number;
}

export type TerminalMode = 'auto' | 'tmux' | 'shell';

export interface TmuxSession {
  id: string;
  label: string;
  created: number;
  attached: number;
  windows: number;
}

export type TmuxRequest =
  | { action: 'list' }
  | { action: 'cwd' | 'preview' | 'split-horizontal' | 'split-vertical' | 'next-pane'; id: string }
  | { action: 'rename'; id: string; label: string }
  | { action: 'kill'; id: string; confirm: true };

export interface Host {
  id: string;
  name: string;
  groupName: string;
  provider: string;
  region: string;
  host: string;
  port: number;
  endpoints: HostEndpoint[];
  username: string;
  terminalMode?: TerminalMode;
  authType: AuthType;
  keyId: string;
  hasPassword: boolean;
  hasPrivateKey: boolean;
  cost: number;
  currency: Currency;
  billingCycle: BillingCycle;
  expiresAt: string;
  purchasedAt: string;
  specs: string;
  tags: string[];
  notes: string;
  lastConnectedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface HostInput {
  name: string;
  groupName: string;
  provider: string;
  region: string;
  host: string;
  port: number;
  endpoints?: HostEndpoint[];
  username: string;
  terminalMode?: TerminalMode;
  authType: AuthType;
  keyId?: string;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  cost: number;
  currency: Currency;
  billingCycle: BillingCycle;
  expiresAt: string;
  purchasedAt: string;
  specs: string;
  tags: string[];
  notes: string;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  mode: string;
  modTime: string;
  owner: string;
  group: string;
}

export interface WorkspaceTab {
  id: string;
  kind: 'ssh' | 'scp';
  tmuxId?: string;
  readOnly?: boolean;
  hostId: string;
  endpointId?: string;
  endpointLabel?: string;
  title: string;
  subtitle: string;
}

export interface SSHKey {
  id: string;
  name: string;
  algorithm: string;
  publicKey: string;
  fingerprint: string;
  comment: string;
  hasPassphrase: boolean;
  createdAt: string;
}

export interface KeyCheckResult {
  keyId: string;
  keyName: string;
  inAuthorizedKeys: boolean;
  authWorks: boolean;
  latencyMs?: number;
  error?: string;
}

export interface Invoice {
  id: string;
  hostId: string;
  title: string;
  filename: string;
  mimeType: string;
  size: number;
  amount: number;
  currency: string;
  billedAt: string;
  notes: string;
  createdAt: string;
}

export interface TailscaleStatus {
  installed: boolean;
  running: boolean;
  tailscaleIp: string;
  hostname: string;
  output?: string;
}

export interface CarrierRoute {
  carrier: string;
  target: string;
  lineType: string;
  latencyMs?: number;
  hops: string[];
}

export interface NetworkReport {
  ipv4: string;
  ipv6: string;
  country: string;
  region: string;
  city: string;
  isp: string;
  asn: string;
  routes: CarrierRoute[];
}

export interface MetricsPoint {
  ts: number;
  cpu: number;
  mem: number;
  disk: number;
  rxBps: number;
  txBps: number;
  latencyMs: number;
  online: boolean;
}

export interface HostMetrics {
  hostId: string;
  hostName: string;
  source?: 'agent' | 'ssh';
  agentVersion?: string;
  online: boolean;
  error?: string;
  latencyMs: number;
  cpuPercent: number;
  memUsedBytes: number;
  memTotalBytes: number;
  memPercent: number;
  swapUsedBytes: number;
  swapTotalBytes: number;
  diskUsedBytes: number;
  diskTotalBytes: number;
  diskPercent: number;
  netRxBps: number;
  netTxBps: number;
  netRxTotal: number;
  netTxTotal: number;
  monthRxBytes: number;
  monthTxBytes: number;
  trafficQuotaGB?: number;
  load1: number;
  load5: number;
  load15: number;
  uptimeSec: number;
  updatedAt: number;
  history: MetricsPoint[];
}

export interface MonitorCapabilities {
  mode: 'server' | 'desktop-remote' | 'desktop-local';
  persistentHistory: boolean;
  alerts: boolean;
  monthlyTraffic: boolean;
  localInspect: boolean;
}

export interface MonitorSnapshot {
  capabilities: MonitorCapabilities;
  metrics: HostMetrics[];
  paused: boolean;
}

export interface ProcessInfo {
  pid: number;
  user: string;
  cpu: number;
  mem: number;
  rssKb: number;
  command: string;
}

export interface PortInfo {
  proto: string;
  localAddr: string;
  public: boolean;
  process: string;
}

export interface ContainerInfo {
  id: string;
  name: string;
  image: string;
  status: string;
  state: string;
}

export interface HostInspect {
  hostId: string;
  collectedAt: number;
  processes: ProcessInfo[];
  ports: PortInfo[];
  containers: ContainerInfo[];
  hasDocker: boolean;
}

export interface AlertConfig {
  enabled: boolean;
  offlineEnabled: boolean;
  cpuThreshold: number;
  memThreshold: number;
  diskThreshold: number;
  trafficWarnPercent: number;
  cooldownMinutes: number;
  telegramBotToken: string;
  telegramChatId: string;
  webhookUrl: string;
  hostTrafficQuotasGB: Record<string, number>;
}

export interface AlertEvent {
  id: number;
  hostId: string;
  hostName: string;
  kind: string;
  severity: string;
  message: string;
  createdAt: number;
}

export interface RouteProbe {
  label: string;
  addr: string;
  ok: boolean;
  latencyMs: number;
  error?: string;
}
