import * as React from 'react';
import { Bot, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { fmtGiB, fmtRate } from '@/components/ops';
import { useApp } from '@/app/context';
import { cn } from '@/lib/cn';
import type { Host, HostInspect, HostMetrics } from '../../types';
import { useInspect, type InspectHandle } from './inspect-data';

const clock = (ms: number) => new Date(ms).toLocaleTimeString('zh-CN', { hour12: false });

export function diagnosePrompt(host: Host, m: HostMetrics | undefined, inspect: HostInspect | null) {
  const procs = (inspect?.processes || [])
    .slice(0, 8)
    .map((p) => `- PID ${p.pid} (${p.user}) CPU ${p.cpu}% MEM ${p.mem}%: ${p.command}`)
    .join('\n');
  const containers = (inspect?.containers || [])
    .slice(0, 8)
    .map((c) => `- ${c.name} (${c.image}): ${c.status}`)
    .join('\n');
  const publicPorts = (inspect?.ports || [])
    .filter((p) => p.public)
    .map((p) => `- ${p.proto} ${p.localAddr} ${p.process}`)
    .join('\n');
  const summary = m?.online
    ? `CPU ${m.cpuPercent.toFixed(1)}%, 内存 ${m.memPercent.toFixed(1)}% (${fmtGiB(m.memUsedBytes)}/${fmtGiB(m.memTotalBytes)}), 磁盘 ${m.diskPercent.toFixed(1)}%, Load ${m.load1}/${m.load5}/${m.load15}, 延迟 ${m.latencyMs}ms, 实时网速 ↑${fmtRate(m.netTxBps)}/s ↓${fmtRate(m.netRxBps)}/s`
    : '当前主机实时监控离线或未采样';
  return `请帮我诊断主机 "${host.name}" (${host.username}@${host.host}:${host.port}) 的运行状态与潜在瓶颈：\n\n【实时指标】\n${summary}\n\n【Top 进程】\n${procs || '(暂无)'}\n\n【Docker 容器】\n${containers || '(无或未安装)'}\n\n【公网监听端口】\n${publicPorts || '(暂无)'}\n\n请分析是否存在异常负载、内存泄漏、磁盘或公网端口暴露风险，并给出排查/优化建议。`;
}

/**
 * Toolbar + loading / SSH-failure states shared by the processes, containers and ports tabs.
 * `children` only renders once a snapshot exists.
 */
export function InspectFrame({
  host,
  toolbar,
  children,
}: {
  host: Host;
  toolbar?: React.ReactNode;
  children: (data: HostInspect, inspect: InspectHandle) => React.ReactNode;
}) {
  const { caps, metrics, ask } = useApp();
  // localInspect is always true today; if a mode ever lacks it, don't dial at all.
  const supported = caps?.localInspect !== false;
  const inspect = useInspect(host.id, supported);
  const { data, error, loading, auto } = inspect;

  if (!supported) {
    return (
      <div className="p-6">
        <Callout tone="warning" title="当前运行模式不支持单机透视">进程、容器与端口需要由本端直接 SSH 到主机采集。</Callout>
      </div>
    );
  }

  return (
    <div className="grid gap-3 p-6">
      <div className="flex flex-wrap items-center gap-2">
        {toolbar}
        <div className="ml-auto flex items-center gap-1">
          {data && (
            <span className="mr-1 text-[11px] tabular-nums text-fg-subtle">采集于 {clock(data.collectedAt * 1000)}</span>
          )}
          <Button
            size="sm"
            variant="ghost"
            aria-pressed={auto}
            title="打开后每 5 秒重新采集一次（离开页面或采集失败时暂停）"
            onClick={() => inspect.setAuto(!auto)}
          >
            <span className={cn('size-1.5 rounded-full', auto && !error ? 'bg-success' : 'bg-fg-subtle/50')} />
            {auto ? '每 5 秒刷新' : '自动刷新已关'}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => ask(diagnosePrompt(host, metrics[host.id], data))}>
            <Bot /> AI 诊断
          </Button>
          <Button size="sm" variant="ghost" onClick={() => inspect.refresh()} disabled={loading}>
            <RefreshCw className={cn(loading && 'animate-spin')} /> 刷新
          </Button>
        </div>
      </div>

      {error && (
        <Callout
          tone={data ? 'warning' : 'danger'}
          title={data ? `刷新失败，下面是 ${clock(data.collectedAt * 1000)} 的数据` : '无法通过 SSH 采集主机信息'}
        >
          <div className="break-all font-mono text-[11px]">{error}</div>
          <div className="mt-2 flex gap-2">
            <Button size="sm" onClick={() => inspect.refresh()} loading={loading}>
              {!loading && <RefreshCw />} 重试
            </Button>
            {!data && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => ask(`主机「${host.name}」(${host.username}@${host.host}:${host.port}) 通过 SSH 采集进程信息失败：${error}。请帮我排查连接问题。`)}
              >
                <Bot /> 让助手排查
              </Button>
            )}
          </div>
        </Callout>
      )}

      {data ? (
        children(data, inspect)
      ) : !error ? (
        <div className="flex items-center justify-center gap-2 py-16 text-xs text-fg-muted">
          <Loader2 className="size-3.5 animate-spin" /> 正在通过 SSH 采集进程、容器与端口…
        </div>
      ) : null}
    </div>
  );
}
