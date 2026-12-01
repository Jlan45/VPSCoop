import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bot,
  Box,
  Cpu,
  FileText,
  Loader2,
  Play,
  RefreshCw,
  RotateCw,
  Search,
  ShieldAlert,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { Host, HostInspect, HostMetrics, MetricsPoint } from '../types';
import { formatBytesRate, formatBytesShort, formatUptime } from './MonitorView';

interface HostInspectorDrawerProps {
  host: Host | null;
  metrics?: HostMetrics;
  persistentHistory: boolean;
  onClose: () => void;
  onAiDiagnose: (prompt: string) => void;
}

const TrendChart: React.FC<{ points: MetricsPoint[] }> = ({ points }) => {
  if (!points || points.length < 2) {
    return (
      <div className="flex h-28 items-center justify-center rounded-xl border border-white/[0.06] bg-white/[0.02] text-xs text-zinc-500">
        等待更多历史采样点...
      </div>
    );
  }
  const toPath = (getVal: (p: MetricsPoint) => number) =>
    points
      .map((p, i) => {
        const x = (i / Math.max(1, points.length - 1)) * 392 + 4;
        const y = 92 - (Math.min(100, Math.max(0, getVal(p))) / 100) * 84;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0b0b0e] p-3">
      <div className="mb-1.5 flex items-center justify-between text-[10px] text-zinc-500">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1 text-emerald-400">
            <span className="h-1.5 w-3 rounded-full bg-emerald-400" /> CPU %
          </span>
          <span className="inline-flex items-center gap-1 text-sky-400">
            <span className="h-1.5 w-3 rounded-full bg-sky-400" /> 内存 %
          </span>
        </div>
        <span className="font-mono">{points.length} 采样点</span>
      </div>
      <svg className="h-24 w-full" viewBox="0 0 400 96" preserveAspectRatio="none">
        <line x1="0" y1="24" x2="400" y2="24" stroke="rgba(255,255,255,0.05)" strokeWidth="1" />
        <line x1="0" y1="50" x2="400" y2="50" stroke="rgba(255,255,255,0.05)" strokeWidth="1" />
        <line x1="0" y1="76" x2="400" y2="76" stroke="rgba(255,255,255,0.05)" strokeWidth="1" />
        <polyline fill="none" stroke="#38bdf8" strokeWidth="1.6" points={toPath((p) => p.mem)} />
        <polyline fill="none" stroke="#34d399" strokeWidth="1.8" points={toPath((p) => p.cpu)} />
      </svg>
    </div>
  );
};

export const HostInspectorDrawer: React.FC<HostInspectorDrawerProps> = ({
  host,
  metrics,
  persistentHistory,
  onClose,
  onAiDiagnose,
}) => {
  const [tab, setTab] = useState<'procs' | 'docker' | 'ports'>('procs');
  const [inspect, setInspect] = useState<HostInspect | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [procQuery, setProcQuery] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(false);

  const [chartRange, setChartRange] = useState<'live' | '24h' | '7d'>('live');
  const [historyPts, setHistoryPts] = useState<MetricsPoint[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [busyKey, setBusyKey] = useState('');
  const [dockerLogs, setDockerLogs] = useState<{ name: string; text: string } | null>(null);

  const fetchInspect = useCallback(async () => {
    if (!host) return;
    setLoading(true);
    setError('');
    try {
      const data = await api.inspectHost(host.id);
      setInspect(data);
    } catch (err: any) {
      setError(err?.message || '采集主机透视信息失败');
    } finally {
      setLoading(false);
    }
  }, [host]);

  useEffect(() => {
    if (!host) {
      setInspect(null);
      setDockerLogs(null);
      setAutoRefresh(false);
      setChartRange('live');
      return;
    }
    fetchInspect();
  }, [host, fetchInspect]);

  useEffect(() => {
    if (!host || !autoRefresh) return;
    const t = window.setInterval(() => {
      fetchInspect();
    }, 5000);
    return () => window.clearInterval(t);
  }, [host, autoRefresh, fetchInspect]);

  useEffect(() => {
    if (!host || chartRange === 'live') return;
    setHistoryLoading(true);
    api
      .getMonitorHistory(host.id, chartRange)
      .then((res) => setHistoryPts(res.points || []))
      .catch(() => setHistoryPts([]))
      .finally(() => setHistoryLoading(false));
  }, [host, chartRange]);

  const filteredProcs = useMemo(() => {
    const list = inspect?.processes || [];
    const q = procQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (p) =>
        String(p.pid).includes(q) ||
        p.user.toLowerCase().includes(q) ||
        p.command.toLowerCase().includes(q)
    );
  }, [inspect, procQuery]);

  if (!host) return null;

  const handleKill = async (pid: number, cmd: string, signal: 'TERM' | 'KILL') => {
    const label = signal === 'KILL' ? '强制终止 (SIGKILL)' : '优雅终止 (SIGTERM)';
    if (!window.confirm(`确定向进程 PID ${pid} (${cmd.slice(0, 60)}) 发送 ${label} 吗？`)) {
      return;
    }
    setBusyKey(`kill-${pid}`);
    try {
      await api.killHostProcess(host.id, pid, signal);
      await fetchInspect();
    } catch (err: any) {
      setError(err?.message || '终止进程失败');
    } finally {
      setBusyKey('');
    }
  };

  const handleDockerAction = async (containerId: string, name: string, action: 'start' | 'stop' | 'restart') => {
    if (!window.confirm(`确定对容器 "${name}" 执行 docker ${action} 吗？`)) return;
    setBusyKey(`docker-${containerId}`);
    try {
      await api.dockerHostAction(host.id, containerId, action);
      await fetchInspect();
    } catch (err: any) {
      setError(err?.message || '容器操作失败');
    } finally {
      setBusyKey('');
    }
  };

  const handleDockerLogs = async (containerId: string, name: string) => {
    setBusyKey(`logs-${containerId}`);
    try {
      const res = await api.dockerHostLogs(host.id, containerId, 120);
      setDockerLogs({ name, text: res.logs || '(暂无日志输出)' });
    } catch (err: any) {
      setError(err?.message || '拉取容器日志失败');
    } finally {
      setBusyKey('');
    }
  };

  const handleDiagnose = () => {
    const topProcs = (inspect?.processes || [])
      .slice(0, 8)
      .map((p) => `- PID ${p.pid} (${p.user}) CPU ${p.cpu}% MEM ${p.mem}%: ${p.command}`)
      .join('\n');
    const containers = (inspect?.containers || [])
      .slice(0, 8)
      .map((c) => `- ${c.name} (${c.image}): ${c.status}`)
      .join('\n');
    const summary = metrics?.online
      ? `CPU ${metrics.cpuPercent.toFixed(1)}%, 内存 ${metrics.memPercent.toFixed(1)}% (${formatBytesShort(metrics.memUsedBytes)}/${formatBytesShort(metrics.memTotalBytes)}), 磁盘 ${metrics.diskPercent.toFixed(1)}%, Load ${metrics.load1}/${metrics.load5}/${metrics.load15}, 延迟 ${metrics.latencyMs}ms, 实时网速 ↑${formatBytesRate(metrics.netTxBps)} ↓${formatBytesRate(metrics.netRxBps)}`
      : '当前主机实时监控离线或未采样';
    const prompt = `请帮我诊断主机 "${host.name}" (${host.username}@${host.host}:${host.port}) 的运行状态与潜在瓶颈：\n\n【实时指标】\n${summary}\n\n【Top 进程】\n${topProcs || '(暂无)'}\n\n【Docker 容器】\n${containers || '(无或未安装)'}\n\n请分析是否存在异常负载、内存泄漏、磁盘或公网端口暴露风险，并给出排查/优化建议。`;
    onAiDiagnose(prompt);
  };

  const chartPoints = chartRange === 'live' ? metrics?.history || [] : historyPts;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs" onClick={onClose}>
      <div
        className="flex h-full w-full max-w-2xl flex-col border-l border-white/[0.1] bg-[#0c0c0f] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  metrics?.online ? 'bg-emerald-400' : 'bg-zinc-500'
                }`}
              />
              <h2 className="truncate text-base font-semibold text-zinc-100">{host.name}</h2>
              {metrics?.online && (
                <span className="rounded-md border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                  {metrics.latencyMs} ms
                </span>
              )}
            </div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-zinc-500">
              {host.username}@{host.host}:{host.port}
              {metrics?.online ? ` · up ${formatUptime(metrics.uptimeSec)}` : ''}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleDiagnose}
              className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/35 bg-violet-500/15 px-2.5 py-1.5 text-xs font-medium text-violet-300 transition hover:bg-violet-500/25"
            >
              <Bot className="h-3.5 w-3.5" />
              AI 诊断
            </button>
            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition ${
                autoRefresh
                  ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                  : 'border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
              }`}
              title="每 5 秒自动刷新进程/容器/端口"
            >
              5s 自动
            </button>
            <button
              type="button"
              onClick={fetchInspect}
              disabled={loading}
              className="rounded-lg border border-white/[0.08] bg-white/[0.03] p-1.5 text-zinc-300 transition hover:bg-white/[0.08]"
              title="立即刷新"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/[0.08] hover:text-zinc-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
              {error}
            </div>
          )}

          {/* Live Summary Strip */}
          {metrics?.online && (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl border border-white/[0.08] bg-[#111114] px-3 py-2.5">
                <div className="text-[10px] text-zinc-500">CPU</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-emerald-400">
                  {metrics.cpuPercent.toFixed(1)}%
                </div>
                <div className="font-mono text-[10px] text-zinc-500">Load {metrics.load1.toFixed(2)}</div>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#111114] px-3 py-2.5">
                <div className="text-[10px] text-zinc-500">内存</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-sky-400">
                  {metrics.memPercent.toFixed(1)}%
                </div>
                <div className="truncate font-mono text-[10px] text-zinc-500">
                  {formatBytesShort(metrics.memUsedBytes)} / {formatBytesShort(metrics.memTotalBytes)}
                </div>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#111114] px-3 py-2.5">
                <div className="text-[10px] text-zinc-500">磁盘 /</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-violet-400">
                  {metrics.diskPercent.toFixed(1)}%
                </div>
                <div className="truncate font-mono text-[10px] text-zinc-500">
                  {formatBytesShort(metrics.diskUsedBytes)} / {formatBytesShort(metrics.diskTotalBytes)}
                </div>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#111114] px-3 py-2.5">
                <div className="text-[10px] text-zinc-500">实时带宽</div>
                <div className="mt-0.5 font-mono text-xs font-semibold text-emerald-400">
                  ↑ {formatBytesRate(metrics.netTxBps)}
                </div>
                <div className="font-mono text-xs font-semibold text-sky-400">
                  ↓ {formatBytesRate(metrics.netRxBps)}
                </div>
              </div>
            </div>
          )}

          {/* Trend Chart Range Switcher */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-300">负载趋势曲线</span>
              <div className="inline-flex rounded-lg border border-white/[0.08] bg-white/[0.02] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setChartRange('live')}
                  className={`rounded-md px-2 py-0.5 transition ${
                    chartRange === 'live' ? 'bg-white/[0.1] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  实时
                </button>
                <button
                  type="button"
                  disabled={!persistentHistory}
                  onClick={() => setChartRange('24h')}
                  title={persistentHistory ? '查看 24 小时历史趋势' : '需服务端常驻模式支持历史落盘'}
                  className={`rounded-md px-2 py-0.5 transition disabled:opacity-40 ${
                    chartRange === '24h' ? 'bg-white/[0.1] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  24h
                </button>
                <button
                  type="button"
                  disabled={!persistentHistory}
                  onClick={() => setChartRange('7d')}
                  title={persistentHistory ? '查看 7 天历史趋势' : '需服务端常驻模式支持历史落盘'}
                  className={`rounded-md px-2 py-0.5 transition disabled:opacity-40 ${
                    chartRange === '7d' ? 'bg-white/[0.1] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  7d
                </button>
              </div>
            </div>
            {historyLoading ? (
              <div className="flex h-28 items-center justify-center rounded-xl border border-white/[0.06] bg-white/[0.02] text-xs text-zinc-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载历史曲线...
              </div>
            ) : (
              <TrendChart points={chartPoints} />
            )}
          </div>

          {/* Inspector Sub-tabs */}
          <div className="flex items-center gap-1.5 border-b border-white/[0.08] pb-2">
            <button
              type="button"
              onClick={() => setTab('procs')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === 'procs' ? 'bg-white/[0.1] text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Cpu className="h-3.5 w-3.5 text-emerald-400" />
              进程 ({inspect?.processes.length || 0})
            </button>
            <button
              type="button"
              onClick={() => setTab('docker')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === 'docker' ? 'bg-white/[0.1] text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Box className="h-3.5 w-3.5 text-sky-400" />
              Docker ({inspect?.containers.length || 0})
            </button>
            <button
              type="button"
              onClick={() => setTab('ports')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === 'ports' ? 'bg-white/[0.1] text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
              监听端口 ({inspect?.ports.length || 0})
            </button>
          </div>

          {loading && !inspect ? (
            <div className="flex items-center justify-center py-12 text-xs text-zinc-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 正在通过 SSH 采集实时进程与容器...
            </div>
          ) : tab === 'procs' ? (
            <div className="space-y-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <input
                  value={procQuery}
                  onChange={(e) => setProcQuery(e.target.value)}
                  placeholder="过滤 PID、用户或命令..."
                  className="w-full rounded-lg border border-white/[0.08] bg-[#111114] py-1.5 pl-8 pr-3 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-emerald-500/50"
                />
              </div>
              <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#111114]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/[0.08] bg-white/[0.02] text-[10px] uppercase text-zinc-500">
                    <tr>
                      <th className="px-3 py-2">PID</th>
                      <th className="px-2 py-2">用户</th>
                      <th className="px-2 py-2">CPU</th>
                      <th className="px-2 py-2">MEM</th>
                      <th className="px-2 py-2">命令</th>
                      <th className="px-3 py-2 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredProcs.map((p) => (
                      <tr key={p.pid} className="hover:bg-white/[0.02]">
                        <td className="px-3 py-2 font-mono text-zinc-300">{p.pid}</td>
                        <td className="px-2 py-2 text-zinc-400">{p.user}</td>
                        <td className={`px-2 py-2 font-mono ${p.cpu >= 50 ? 'text-red-400' : 'text-emerald-400'}`}>
                          {p.cpu.toFixed(1)}%
                        </td>
                        <td className="px-2 py-2 font-mono text-sky-400">{p.mem.toFixed(1)}%</td>
                        <td className="max-w-[220px] truncate px-2 py-2 font-mono text-[11px] text-zinc-300" title={p.command}>
                          {p.command}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {p.pid > 1 && (
                            <button
                              type="button"
                              disabled={busyKey === `kill-${p.pid}`}
                              onClick={() => handleKill(p.pid, p.command, 'TERM')}
                              className="inline-flex items-center gap-1 rounded border border-red-500/25 bg-red-500/10 px-2 py-0.5 text-[10px] text-red-300 transition hover:bg-red-500/20"
                              title="发送 SIGTERM 终止进程"
                            >
                              <Trash2 className="h-3 w-3" />
                              Kill
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : tab === 'docker' ? (
            <div className="space-y-3">
              {!inspect?.hasDocker ? (
                <div className="rounded-xl border border-dashed border-white/[0.08] py-10 text-center text-xs text-zinc-500">
                  该主机未检测到 Docker 环境
                </div>
              ) : inspect.containers.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/[0.08] py-10 text-center text-xs text-zinc-500">
                  当前没有 Docker 容器
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#111114]">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-white/[0.08] bg-white/[0.02] text-[10px] uppercase text-zinc-500">
                      <tr>
                        <th className="px-3 py-2">容器</th>
                        <th className="px-2 py-2">状态</th>
                        <th className="px-3 py-2 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {inspect.containers.map((c) => {
                        const running = c.state === 'running';
                        return (
                          <tr key={c.id} className="hover:bg-white/[0.02]">
                            <td className="px-3 py-2">
                              <div className="font-mono font-medium text-zinc-200">{c.name}</div>
                              <div className="max-w-[220px] truncate font-mono text-[10px] text-zinc-500">
                                {c.image}
                              </div>
                            </td>
                            <td className="px-2 py-2">
                              <span
                                className={`inline-flex rounded-md px-1.5 py-0.5 text-[10px] ${
                                  running
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : 'bg-zinc-800 text-zinc-400'
                                }`}
                              >
                                {c.status}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={busyKey === `logs-${c.id}`}
                                  onClick={() => handleDockerLogs(c.id, c.name)}
                                  className="rounded border border-white/[0.08] bg-white/[0.03] p-1 text-zinc-300 hover:bg-white/[0.08]"
                                  title="查看最近日志"
                                >
                                  <FileText className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `docker-${c.id}`}
                                  onClick={() => handleDockerAction(c.id, c.name, 'restart')}
                                  className="rounded border border-amber-500/25 bg-amber-500/10 p-1 text-amber-300 hover:bg-amber-500/20"
                                  title="重启容器"
                                >
                                  <RotateCw className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `docker-${c.id}`}
                                  onClick={() => handleDockerAction(c.id, c.name, running ? 'stop' : 'start')}
                                  className={`rounded border p-1 ${
                                    running
                                      ? 'border-red-500/25 bg-red-500/10 text-red-300 hover:bg-red-500/20'
                                      : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                                  }`}
                                  title={running ? '停止容器' : '启动容器'}
                                >
                                  {running ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {dockerLogs && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span className="font-mono">容器日志: {dockerLogs.name}</span>
                    <button
                      type="button"
                      onClick={() => setDockerLogs(null)}
                      className="text-[11px] text-zinc-500 hover:text-zinc-200"
                    >
                      关闭日志
                    </button>
                  </div>
                  <pre className="max-h-56 overflow-auto rounded-xl border border-white/[0.08] bg-[#070709] p-3 font-mono text-[11px] leading-relaxed text-zinc-300">
                    {dockerLogs.text}
                  </pre>
                </div>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#111114]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/[0.08] bg-white/[0.02] text-[10px] uppercase text-zinc-500">
                  <tr>
                    <th className="px-3 py-2">协议</th>
                    <th className="px-2 py-2">监听地址</th>
                    <th className="px-2 py-2">暴露级别</th>
                    <th className="px-3 py-2">进程</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {(inspect?.ports || []).map((pt, idx) => (
                    <tr key={`${pt.proto}-${pt.localAddr}-${idx}`} className="hover:bg-white/[0.02]">
                      <td className="px-3 py-2 font-mono text-zinc-400">{pt.proto}</td>
                      <td className="px-2 py-2 font-mono text-zinc-200">{pt.localAddr}</td>
                      <td className="px-2 py-2">
                        {pt.public ? (
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                            公网监听
                          </span>
                        ) : (
                          <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
                            仅本机/内网
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-zinc-400">{pt.process || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
