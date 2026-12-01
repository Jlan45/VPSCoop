import React, { useMemo, useState } from 'react';
import {
  Activity,
  Bell,
  Cpu,
  FolderOpen,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Radar,
  Search,
  Terminal as TerminalIcon,
  WifiOff,
} from 'lucide-react';
import type { Host, HostMetrics, MetricsPoint, MonitorCapabilities } from '../types';

interface MonitorViewProps {
  hosts: Host[];
  metricsMap: Record<string, HostMetrics>;
  capabilities: MonitorCapabilities | null;
  connected: boolean;
  paused: boolean;
  onTogglePause: () => void;
  onOpenInspect: (host: Host) => void;
  onOpenAgentInstall: (host: Host) => void;
  onOpenSsh: (host: Host) => void;
  onOpenScp: (host: Host) => void;
  onOpenAlertSettings: () => void;
}

export function formatBytesRate(bps: number): string {
  if (!bps || bps < 0) return '0 B/s';
  if (bps < 1024) return `${bps.toFixed(0)} B/s`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  if (bps < 1024 * 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
  return `${(bps / (1024 * 1024 * 1024)).toFixed(2)} GB/s`;
}

export function formatBytesShort(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes < 1024 * 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024 * 1024 * 1024)).toFixed(2)} TB`;
}

export function formatUptime(sec: number): string {
  if (!sec || sec <= 0) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function barColor(pct: number): string {
  if (pct >= 85) return 'bg-red-400';
  if (pct >= 70) return 'bg-amber-400';
  return 'bg-emerald-400';
}

function strokeColor(pct: number): string {
  if (pct >= 85) return '#f87171';
  if (pct >= 70) return '#fbbf24';
  return '#34d399';
}

const Sparkline: React.FC<{ points: MetricsPoint[]; currentCpu: number }> = ({ points, currentCpu }) => {
  if (!points || points.length < 2) {
    return (
      <svg className="h-7 w-24 shrink-0 opacity-30" viewBox="0 0 100 28">
        <line x1="2" y1="22" x2="98" y2="22" stroke="#71717a" strokeWidth="1.5" strokeDasharray="3 3" />
      </svg>
    );
  }
  const slice = points.slice(-24);
  const coords = slice
    .map((p, i) => {
      const x = (i / Math.max(1, slice.length - 1)) * 96 + 2;
      const y = 25 - (Math.min(100, Math.max(0, p.cpu)) / 100) * 21;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg className="h-7 w-24 shrink-0" viewBox="0 0 100 28">
      <polyline
        fill="none"
        stroke={strokeColor(currentCpu)}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords}
      />
    </svg>
  );
};

export const MonitorView: React.FC<MonitorViewProps> = ({
  hosts,
  metricsMap,
  capabilities,
  connected,
  paused,
  onTogglePause,
  onOpenInspect,
  onOpenAgentInstall,
  onOpenSsh,
  onOpenScp,
  onOpenAlertSettings,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'warn' | 'offline'>('all');
  const [sortBy, setSortBy] = useState<'default' | 'cpu' | 'mem' | 'disk' | 'net' | 'latency'>('default');
  const [search, setSearch] = useState('');
  const [wallboard, setWallboard] = useState(false);

  const summary = useMemo(() => {
    let onlineCount = 0;
    let warnCount = 0;
    let cpuSum = 0;
    let memUsed = 0;
    let memTotal = 0;
    let rxSum = 0;
    let txSum = 0;

    hosts.forEach((h) => {
      const m = metricsMap[h.id];
      if (m?.online) {
        onlineCount++;
        cpuSum += m.cpuPercent;
        memUsed += m.memUsedBytes;
        memTotal += m.memTotalBytes;
        rxSum += m.netRxBps;
        txSum += m.netTxBps;
        if (m.cpuPercent >= 80 || m.memPercent >= 80 || m.diskPercent >= 85) {
          warnCount++;
        }
      }
    });

    return {
      onlineCount,
      offlineCount: hosts.length - onlineCount,
      warnCount,
      avgCpu: onlineCount > 0 ? cpuSum / onlineCount : 0,
      memUsed,
      memTotal,
      memPct: memTotal > 0 ? (memUsed / memTotal) * 100 : 0,
      rxSum,
      txSum,
    };
  }, [hosts, metricsMap]);

  const displayedHosts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = hosts.filter((h) => {
      const m = metricsMap[h.id];
      const online = Boolean(m?.online);
      const isWarn = online && (m.cpuPercent >= 80 || m.memPercent >= 80 || m.diskPercent >= 85);
      if (statusFilter === 'online' && !online) return false;
      if (statusFilter === 'offline' && online) return false;
      if (statusFilter === 'warn' && !isWarn) return false;
      if (!q) return true;
      return (
        h.name.toLowerCase().includes(q) ||
        h.host.toLowerCase().includes(q) ||
        h.provider.toLowerCase().includes(q) ||
        h.region.toLowerCase().includes(q) ||
        h.groupName.toLowerCase().includes(q)
      );
    });

    if (sortBy === 'default') return filtered;
    return [...filtered].sort((a, b) => {
      const ma = metricsMap[a.id];
      const mb = metricsMap[b.id];
      const va = ma?.online ? 1 : 0;
      const vb = mb?.online ? 1 : 0;
      if (va !== vb) return vb - va;
      switch (sortBy) {
        case 'cpu':
          return (mb?.cpuPercent || 0) - (ma?.cpuPercent || 0);
        case 'mem':
          return (mb?.memPercent || 0) - (ma?.memPercent || 0);
        case 'disk':
          return (mb?.diskPercent || 0) - (ma?.diskPercent || 0);
        case 'net':
          return (mb?.netRxBps || 0) + (mb?.netTxBps || 0) - ((ma?.netRxBps || 0) + (ma?.netTxBps || 0));
        case 'latency':
          return (ma?.latencyMs || 99999) - (mb?.latencyMs || 99999);
        default:
          return 0;
      }
    });
  }, [hosts, metricsMap, search, statusFilter, sortBy]);

  const modeBadge = useMemo(() => {
    switch (capabilities?.mode) {
      case 'server':
        return { text: '服务端常驻采集', cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' };
      case 'desktop-remote':
        return { text: '远程服务端流 · 本地出口透视', cls: 'border-sky-500/30 bg-sky-500/10 text-sky-300' };
      default:
        return { text: '本地按需采集 (闲置30s释放)', cls: 'border-amber-500/30 bg-amber-500/10 text-amber-300' };
    }
  }, [capabilities]);

  const content = (
    <div className={wallboard ? 'fixed inset-0 z-50 overflow-y-auto bg-[#09090b] p-5' : 'h-full overflow-y-auto px-6 py-6'}>
      <div className={wallboard ? 'mx-auto max-w-[1600px] space-y-5' : 'mx-auto max-w-6xl space-y-5'}>
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-zinc-100">实时监控大盘</h1>
            <span className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[11px] font-medium ${modeBadge.cls}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${connected && !paused ? 'animate-pulse bg-emerald-400' : 'bg-zinc-500'}`} />
              {modeBadge.text}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenAlertSettings}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.08]"
            >
              <Bell className="h-3.5 w-3.5 text-amber-400" />
              告警与配额
            </button>
            <button
              type="button"
              onClick={onTogglePause}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                paused
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                  : 'border-white/[0.08] bg-white/[0.03] text-zinc-200 hover:bg-white/[0.08]'
              }`}
            >
              {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              {paused ? '恢复采集' : '暂停采集'}
            </button>
            <button
              type="button"
              onClick={() => setWallboard((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                wallboard
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-white/[0.08] bg-white/[0.03] text-zinc-200 hover:bg-white/[0.08]'
              }`}
            >
              {wallboard ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              {wallboard ? '退出大屏' : '大屏模式'}
            </button>
          </div>
        </div>

        {/* Cluster KPI Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-white/[0.08] bg-[#111114] px-4 py-3">
            <div className="text-[11px] text-zinc-500">在线节点</div>
            <div className="mt-1 flex items-baseline gap-2 font-mono text-lg font-semibold text-emerald-400">
              <span>{summary.onlineCount} / {hosts.length}</span>
              {summary.warnCount > 0 && (
                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                  {summary.warnCount} 偏高
                </span>
              )}
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#111114] px-4 py-3">
            <div className="text-[11px] text-zinc-500">集群平均 CPU</div>
            <div className="mt-1 font-mono text-lg font-semibold text-sky-400">
              {summary.avgCpu.toFixed(1)}%
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#111114] px-4 py-3">
            <div className="text-[11px] text-zinc-500">集群内存占用</div>
            <div className="mt-1 truncate font-mono text-lg font-semibold text-violet-400">
              {summary.memTotal > 0 ? `${summary.memPct.toFixed(1)}%` : '—'}
              {summary.memTotal > 0 && (
                <span className="ml-1.5 text-[11px] font-normal text-zinc-500">
                  ({formatBytesShort(summary.memUsed)} / {formatBytesShort(summary.memTotal)})
                </span>
              )}
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#111114] px-4 py-3">
            <div className="text-[11px] text-zinc-500">实时总吞吐</div>
            <div className="mt-1 truncate font-mono text-sm font-semibold text-zinc-100">
              <span className="text-emerald-400">↑ {formatBytesRate(summary.txSum)}</span>
              <span className="mx-1.5 text-zinc-600">·</span>
              <span className="text-sky-400">↓ {formatBytesRate(summary.rxSum)}</span>
            </div>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['all', `全部 (${hosts.length})`],
              ['online', `在线 (${summary.onlineCount})`],
              ['warn', `高负载 (${summary.warnCount})`],
              ['offline', `离线 (${summary.offlineCount})`],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  statusFilter === key
                    ? 'bg-white/[0.1] text-zinc-100'
                    : 'border border-white/[0.06] bg-white/[0.02] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-48 sm:w-56">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="筛选主机..."
                className="w-full rounded-lg border border-white/[0.08] bg-[#111114] py-1.5 pl-8 pr-3 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-emerald-500/50"
              />
            </div>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="rounded-lg border border-white/[0.08] bg-[#111114] px-2.5 py-1.5 text-xs text-zinc-300 outline-none focus:border-emerald-500/50"
            >
              <option value="default">默认排序</option>
              <option value="cpu">按 CPU 降序</option>
              <option value="mem">按内存降序</option>
              <option value="disk">按磁盘降序</option>
              <option value="net">按实时带宽降序</option>
              <option value="latency">按延迟升序</option>
            </select>
          </div>
        </div>

        {/* Monitoring Cards Grid */}
        {displayedHosts.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-[#101013] py-16 text-center">
            <Activity className="mb-3 h-8 w-8 text-zinc-600" />
            <div className="text-sm font-medium text-zinc-300">暂无匹配主机</div>
            <p className="mt-1 text-xs text-zinc-500">请先在主机库添加 VPS，或调整筛选条件</p>
          </div>
        ) : (
          <div className={`grid grid-cols-1 gap-4 md:grid-cols-2 ${wallboard ? 'xl:grid-cols-4' : 'xl:grid-cols-3'}`}>
            {displayedHosts.map((h) => {
              const m = metricsMap[h.id];
              const online = Boolean(m?.online);
              const isWarn = online && (m.cpuPercent >= 80 || m.memPercent >= 80 || m.diskPercent >= 85);
              const monthTotalBytes = (m?.monthRxBytes || 0) + (m?.monthTxBytes || 0);
              const monthGB = monthTotalBytes / (1024 * 1024 * 1024);
              const quotaGB = m?.trafficQuotaGB || 0;
              const quotaPct = quotaGB > 0 ? Math.min(100, (monthGB / quotaGB) * 100) : 0;

              return (
                <div
                  key={h.id}
                  onClick={() => onOpenInspect(h)}
                  className={`group flex cursor-pointer flex-col justify-between rounded-2xl border p-4 transition hover:border-white/[0.18] ${
                    !m
                      ? 'border-white/[0.08] bg-[#111114]'
                      : online
                      ? isWarn
                        ? 'border-amber-500/30 bg-[#111114]'
                        : 'border-white/[0.08] bg-[#111114]'
                      : 'border-red-500/20 bg-[#111114]/80'
                  }`}
                >
                  <div className="space-y-3">
                    {/* Top Header */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              !m
                                ? 'animate-pulse bg-zinc-500'
                                : online
                                ? isWarn
                                  ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]'
                                  : 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
                                : 'bg-red-400'
                            }`}
                          />
                          <h3 className="break-words text-sm font-semibold leading-snug text-zinc-100">
                            {h.name}
                          </h3>
                          {m?.source === 'agent' ? (
                            <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                              探针
                            </span>
                          ) : m?.source === 'ssh' ? (
                            <span className="rounded border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-zinc-400">
                              SSH
                            </span>
                          ) : null}
                          {isWarn && (
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                              高负载
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-zinc-500">
                          {h.provider ? `${h.provider}${h.region ? ` · ${h.region}` : ''} · ` : ''}
                          <span className="font-mono">{h.host}</span>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className={`font-mono text-xs font-medium ${online ? 'text-emerald-400' : m ? 'text-red-400' : 'text-zinc-500'}`}>
                          {online ? `${m.latencyMs} ms` : m ? '离线' : '连接中...'}
                        </div>
                        <div className="font-mono text-[10px] text-zinc-500">
                          {online ? `up ${formatUptime(m.uptimeSec)}` : '—'}
                        </div>
                      </div>
                    </div>

                    {/* Bars */}
                    {online ? (
                      <>
                        <div className="space-y-2">
                          <div>
                            <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
                              <span>CPU · Load {m.load1.toFixed(2)}</span>
                              <span className="font-mono text-zinc-200">{m.cpuPercent.toFixed(1)}%</span>
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                              <div
                                className={`h-full rounded-full transition-all duration-500 ${barColor(m.cpuPercent)}`}
                                style={{ width: `${Math.min(100, m.cpuPercent)}%` }}
                              />
                            </div>
                          </div>

                          <div>
                            <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
                              <span>
                                内存 ({formatBytesShort(m.memUsedBytes)} / {formatBytesShort(m.memTotalBytes)})
                              </span>
                              <span className="font-mono text-zinc-200">{m.memPercent.toFixed(1)}%</span>
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                              <div
                                className={`h-full rounded-full transition-all duration-500 ${barColor(m.memPercent)}`}
                                style={{ width: `${Math.min(100, m.memPercent)}%` }}
                              />
                            </div>
                          </div>

                          <div>
                            <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
                              <span>
                                磁盘 / ({formatBytesShort(m.diskUsedBytes)} / {formatBytesShort(m.diskTotalBytes)})
                              </span>
                              <span className="font-mono text-zinc-200">{m.diskPercent.toFixed(1)}%</span>
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                              <div
                                className={`h-full rounded-full transition-all duration-500 ${barColor(m.diskPercent)}`}
                                style={{ width: `${Math.min(100, m.diskPercent)}%` }}
                              />
                            </div>
                          </div>

                          {quotaGB > 0 && (
                            <div>
                              <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
                                <span>本月流量 ({monthGB.toFixed(2)} / {quotaGB} GB)</span>
                                <span className="font-mono text-zinc-200">{quotaPct.toFixed(1)}%</span>
                              </div>
                              <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                                <div
                                  className={`h-full rounded-full transition-all duration-500 ${barColor(quotaPct)}`}
                                  style={{ width: `${quotaPct}%` }}
                                />
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Live Net & Sparkline */}
                        <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
                          <div className="min-w-0 font-mono text-[11px]">
                            <div className="truncate text-emerald-400">↑ {formatBytesRate(m.netTxBps)}</div>
                            <div className="truncate text-sky-400">↓ {formatBytesRate(m.netRxBps)}</div>
                          </div>
                          <Sparkline points={m.history} currentCpu={m.cpuPercent} />
                        </div>
                      </>
                    ) : (
                      <div className="flex items-center gap-2 rounded-xl border border-dashed border-white/[0.08] bg-white/[0.02] px-3 py-5 text-xs text-zinc-400">
                        <WifiOff className="h-4 w-4 shrink-0 text-red-400" />
                        <span className="line-clamp-2">
                          {m?.error || (paused ? '监控已暂停' : '正在建立零侵入 SSH 采样通道...')}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Quick Actions */}
                  <div
                    className="mt-3 grid grid-cols-4 gap-1.5 border-t border-white/[0.06] pt-2.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => onOpenAgentInstall(h)}
                      className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 text-[11px] font-medium transition ${
                        m?.source === 'agent' && online
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                          : 'border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                      }`}
                      title="安装或管理轻量探针"
                    >
                      <Cpu className="h-3 w-3" />
                      探针
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenInspect(h)}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-violet-500/25 bg-violet-500/10 py-1.5 text-[11px] font-medium text-violet-300 transition hover:bg-violet-500/20"
                    >
                      <Radar className="h-3 w-3" />
                      透视
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenSsh(h)}
                      className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-500/15 py-1.5 text-[11px] font-medium text-emerald-300 transition hover:bg-emerald-500/25"
                    >
                      <TerminalIcon className="h-3 w-3" />
                      SSH
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenScp(h)}
                      className="inline-flex items-center justify-center gap-1 rounded-lg bg-sky-500/10 py-1.5 text-[11px] font-medium text-sky-300 transition hover:bg-sky-500/20"
                    >
                      <FolderOpen className="h-3 w-3" />
                      SCP
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  return content;
};
