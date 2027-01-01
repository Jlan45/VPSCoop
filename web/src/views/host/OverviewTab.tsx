import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { Callout } from '@/components/ui/callout';
import { AreaChart, Panel, Segmented, WARN, fmtGiB, fmtRate, fmtUptime } from '@/components/ops';
import { useApp } from '@/app/context';
import { cn } from '@/lib/cn';
import { api } from '../../api';
import type { Host, HostMetrics, MetricsPoint } from '../../types';
import { ConfigPanel, CostPanel, EndpointsPanel, IntegrationsPanel } from './overview-panels';

type Range = 'live' | '24h' | '7d';

export function OverviewTab({ host }: { host: Host }) {
  const { metrics, caps, monitorPaused } = useApp();
  const m = metrics[host.id];
  const online = Boolean(m?.online);

  return (
    <div className="grid gap-4 p-6 xl:grid-cols-[1fr_320px]">
      <div className="grid min-w-0 content-start gap-4">
        {!m ? (
          <Callout tone="neutral" title={monitorPaused ? '监控已暂停' : '还没有监控数据'}>
            {monitorPaused ? '恢复监控后这里会显示实时指标。' : '正在建立 SSH 采样通道，首个采样点通常在几秒内到达。'}
          </Callout>
        ) : !online ? (
          <Callout tone="danger" title="主机离线，无法采集指标">
            {m.error && <div className="break-all font-mono text-[11px]">{m.error}</div>}
            <div className="mt-1">
              可以在右侧「连接通道」测速，看是哪条线路不通。{m.history?.length ? '下面的趋势图保留了离线前的采样。' : ''}
            </div>
          </Callout>
        ) : null}

        <StatStrip m={online ? m : undefined} monthlyTraffic={caps?.monthlyTraffic !== false} />
        <Trends host={host} m={m} persistent={Boolean(caps?.persistentHistory)} />
      </div>

      <div className="grid min-w-0 content-start gap-4">
        <EndpointsPanel host={host} />
        <ConfigPanel host={host} />
        <CostPanel host={host} />
        <IntegrationsPanel host={host} m={m} />
      </div>
    </div>
  );
}

/* ---------------- stat strip ---------------- */

function StatStrip({ m, monthlyTraffic }: { m?: HostMetrics; monthlyTraffic: boolean }) {
  const dash = '—';
  const month = m ? m.monthRxBytes + m.monthTxBytes : 0;
  const quotaBytes = (m?.trafficQuotaGB || 0) * 1024 ** 3;
  const quotaPct = quotaBytes > 0 ? (month / quotaBytes) * 100 : null;

  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-4">
      <Stat
        label="CPU"
        value={m ? `${m.cpuPercent.toFixed(m.cpuPercent < 10 ? 1 : 0)}%` : dash}
        sub={m ? `负载 ${m.load1.toFixed(2)} ${m.load5.toFixed(2)} ${m.load15.toFixed(2)}` : '负载 —'}
        tone={m && m.cpuPercent >= WARN.cpu ? 'danger' : undefined}
      />
      <Stat
        label="内存"
        value={m ? `${Math.round(m.memPercent)}%` : dash}
        sub={m ? `${fmtGiB(m.memUsedBytes)} / ${fmtGiB(m.memTotalBytes)}` : '—'}
        sub2={m && m.swapTotalBytes > 0 ? `Swap ${fmtGiB(m.swapUsedBytes)} / ${fmtGiB(m.swapTotalBytes)}` : m ? '无 Swap' : undefined}
        tone={m && m.memPercent >= WARN.mem ? 'danger' : undefined}
      />
      <Stat
        label="磁盘 /"
        value={m ? `${Math.round(m.diskPercent)}%` : dash}
        sub={m ? `${fmtGiB(m.diskUsedBytes)} / ${fmtGiB(m.diskTotalBytes)}` : '—'}
        tone={m && m.diskPercent >= WARN.disk ? 'warning' : undefined}
      />
      <Stat
        label="本月流量"
        value={!monthlyTraffic ? dash : m ? fmtGiB(month) : dash}
        sub={
          !monthlyTraffic
            ? '需服务端常驻模式统计'
            : !m
              ? '—'
              : quotaPct !== null
                ? `配额 ${m.trafficQuotaGB} GB · ${quotaPct.toFixed(quotaPct < 10 ? 1 : 0)}%`
                : '未设配额'
        }
        sub2={m && monthlyTraffic ? `↓ ${fmtGiB(m.monthRxBytes)}  ↑ ${fmtGiB(m.monthTxBytes)}` : undefined}
        tone={quotaPct !== null ? (quotaPct >= 100 ? 'danger' : quotaPct >= 90 ? 'warning' : undefined) : undefined}
        bar={quotaPct}
      />
    </div>
  );
}

function Stat({
  label,
  value,
  sub,
  sub2,
  tone,
  bar,
}: {
  label: string;
  value: string;
  sub: string;
  sub2?: string;
  tone?: 'warning' | 'danger';
  bar?: number | null;
}) {
  return (
    <div className="min-w-0 bg-surface px-4 py-3">
      <div className="text-[11px] text-fg-subtle">{label}</div>
      <div className={cn('mt-0.5 text-xl font-semibold tabular-nums tracking-tight', tone === 'danger' && 'text-danger', tone === 'warning' && 'text-warning')}>
        {value}
      </div>
      <div className="mt-0.5 truncate text-[11px] tabular-nums text-fg-muted">{sub}</div>
      {sub2 && <div className="truncate text-[11px] tabular-nums text-fg-subtle">{sub2}</div>}
      {bar != null && (
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-active">
          <div
            className={cn('h-full rounded-full', tone === 'danger' ? 'bg-danger' : tone === 'warning' ? 'bg-warning' : 'bg-fg-subtle')}
            style={{ width: `${Math.min(100, Math.max(2, bar))}%` }}
          />
        </div>
      )}
    </div>
  );
}

/* ---------------- trends ---------------- */

function Trends({ host, m, persistent }: { host: Host; m?: HostMetrics; persistent: boolean }) {
  const [range, setRange] = React.useState<Range>('live');
  const [hist, setHist] = React.useState<MetricsPoint[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    if (range === 'live') return;
    let alive = true;
    setLoading(true);
    setError('');
    api
      .getMonitorHistory(host.id, range)
      .then((res) => alive && setHist(res.points || []))
      .catch((err) => {
        if (!alive) return;
        setHist([]);
        setError(err instanceof Error ? err.message : '加载历史失败');
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [host.id, range]);

  const points = range === 'live' ? m?.history || [] : hist;
  const ts = points.map((p) => p.ts);
  // ops AreaChart returns early (before its hooks) when it has <2 points; remount across that edge.
  const chartKey = points.length >= 2 ? 'data' : 'empty';
  const latest = m?.online ? m : undefined;

  const options: { value: Range; label: string }[] = [{ value: 'live', label: '实时' }];
  if (persistent) options.push({ value: '24h', label: '24 小时' }, { value: '7d', label: '7 天' });

  const body = (node: React.ReactNode) =>
    loading ? (
      <div className="flex h-[128px] items-center justify-center gap-2 text-xs text-fg-subtle">
        <Loader2 className="size-3.5 animate-spin" /> 加载历史…
      </div>
    ) : (
      node
    );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h3 className="text-xs font-medium text-fg-secondary">趋势</h3>
          <span className="text-[11px] text-fg-subtle tabular-nums">
            {range === 'live'
              ? `最近 ${points.length} 个采样点${persistent ? '' : ' · 历史曲线需服务端常驻模式'}`
              : `${points.length} 个采样点`}
            {latest && ` · 已运行 ${fmtUptime(latest.uptimeSec)}`}
          </span>
        </div>
        {options.length > 1 && <Segmented value={range} onChange={setRange} options={options} />}
      </div>
      {error && <Callout tone="danger" title="加载历史曲线失败">{error}</Callout>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="CPU" action={<Now v={latest && `${latest.cpuPercent.toFixed(1)}%`} hint={`告警 ${WARN.cpu}%`} />}>
          {body(
            <AreaChart key={chartKey} unit="%" max={100} threshold={WARN.cpu} ts={ts} series={[{ label: 'CPU', data: points.map((p) => p.cpu), className: 'stroke-fg-secondary', fill: 'fill-fg/[0.04]' }]} />,
          )}
        </Panel>
        <Panel title="内存" action={<Now v={latest && `${latest.memPercent.toFixed(1)}%`} hint={`告警 ${WARN.mem}%`} />}>
          {body(
            <AreaChart key={chartKey} unit="%" max={100} threshold={WARN.mem} ts={ts} series={[{ label: '内存', data: points.map((p) => p.mem), className: 'stroke-fg-secondary', fill: 'fill-fg/[0.04]' }]} />,
          )}
        </Panel>
        <Panel
          title="网络"
          action={
            <span className="flex gap-3 text-[11px] text-fg-subtle tabular-nums">
              <span className="flex items-center gap-1"><i className="h-0.5 w-3 bg-info" />下行{latest && ` ${fmtRate(latest.netRxBps)}/s`}</span>
              <span className="flex items-center gap-1"><i className="h-0.5 w-3 bg-fg-subtle" />上行{latest && ` ${fmtRate(latest.netTxBps)}/s`}</span>
            </span>
          }
        >
          {body(
            <AreaChart
              key={chartKey}
              unit="B/s"
              ts={ts}
              format={(v) => `${fmtRate(v)}/s`}
              series={[
                { label: '↓ 下行', data: points.map((p) => p.rxBps), className: 'stroke-info', fill: 'fill-info/8' },
                { label: '↑ 上行', data: points.map((p) => p.txBps), className: 'stroke-fg-subtle' },
              ]}
            />,
          )}
        </Panel>
        <Panel title="SSH 延迟" action={<Now v={latest && `${latest.latencyMs}ms`} />}>
          {body(
            <AreaChart key={chartKey} unit="ms" ts={ts} format={(v) => `${Math.round(v)}ms`} series={[{ label: '延迟', data: points.map((p) => p.latencyMs), className: 'stroke-fg-secondary' }]} />,
          )}
        </Panel>
      </div>
    </>
  );
}

function Now({ v, hint }: { v?: string | false; hint?: string }) {
  return (
    <span className="flex items-center gap-2 text-[11px] tabular-nums">
      {hint && <span className="text-fg-subtle">{hint}</span>}
      {v && <span className="text-fg-secondary">{v}</span>}
    </span>
  );
}
