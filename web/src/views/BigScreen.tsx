import * as React from 'react';
import { Minimize2, Pause, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { Sparkline, StatusDot, fmtGiB, fmtRate, fmtUptime, hostStatus, loadTone } from '@/components/ops';
import { useApp } from '@/app/context';

/**
 * Wall display: every host as a dense tile, worst first. Goes browser-fullscreen when allowed;
 * Esc (or leaving fullscreen) closes it.
 */
export function BigScreen() {
  const { hosts, metrics, setBigScreen, monitorPaused, toggleMonitorPause, monitorConnected } = useApp();
  const ref = React.useRef<HTMLDivElement>(null);
  const [now, setNow] = React.useState(() => new Date());

  React.useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    ref.current?.requestFullscreen?.().catch(() => {});
    const onFs = () => {
      if (!document.fullscreenElement) setBigScreen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setBigScreen(false);
    document.addEventListener('fullscreenchange', onFs);
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('fullscreenchange', onFs);
      window.removeEventListener('keydown', onKey);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, [setBigScreen]);

  const rank = { offline: 0, warn: 1, online: 2, unknown: 3 } as const;
  const rows = hosts
    .map((h) => ({ h, m: metrics[h.id], s: hostStatus(metrics[h.id]) }))
    .sort((a, b) => rank[a.s] - rank[b.s] || a.h.name.localeCompare(b.h.name));
  const live = rows.filter((r) => r.m?.online);
  const bad = rows.filter((r) => r.s === 'offline' || r.s === 'warn').length;
  const totalRx = live.reduce((a, r) => a + r.m!.netRxBps, 0);
  const totalTx = live.reduce((a, r) => a + r.m!.netTxBps, 0);
  const avgCpu = live.length ? live.reduce((a, r) => a + r.m!.cpuPercent, 0) / live.length : 0;

  return (
    <div ref={ref} className="fixed inset-0 z-[60] flex flex-col overflow-hidden bg-app text-fg">
      <header className="flex items-center gap-8 border-b border-border px-8 py-5">
        <div>
          <div className="text-xs text-fg-subtle">VPSCoop</div>
          <div className="text-2xl font-semibold tabular-nums tracking-tight">
            {now.toLocaleTimeString('zh-CN', { hour12: false })}
          </div>
        </div>
        <Big label="在线" value={`${live.length} / ${hosts.length}`} tone={bad ? 'warning' : undefined} />
        <Big label="异常" value={String(bad)} tone={bad ? 'danger' : undefined} />
        <Big label="平均 CPU" value={live.length ? `${Math.round(avgCpu)}%` : '—'} />
        <Big label="总下行" value={`${fmtRate(totalRx)}B/s`} />
        <Big label="总上行" value={`${fmtRate(totalTx)}B/s`} />
        <div className="ml-auto flex items-center gap-2">
          <span className="flex items-center gap-1.5 text-xs text-fg-subtle">
            <span className={cn('size-1.5 rounded-full', monitorConnected && !monitorPaused ? 'animate-pulse bg-success' : 'bg-fg-subtle')} />
            {monitorPaused ? '已暂停' : monitorConnected ? '实时' : '未连接'}
          </span>
          <Button variant="ghost" onClick={toggleMonitorPause}>{monitorPaused ? <Play /> : <Pause />}</Button>
          <Button onClick={() => setBigScreen(false)}><Minimize2 /> 退出 <span className="text-fg-subtle">Esc</span></Button>
        </div>
      </header>

      <div className="grid flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3 overflow-auto p-6">
        {rows.map(({ h, m, s }) => {
          const on = !!m?.online;
          const cpuT = on ? loadTone(m!.cpuPercent) : 'normal';
          return (
            <div
              key={h.id}
              className={cn(
                'rounded-lg border bg-surface p-4',
                s === 'offline' ? 'border-danger/40' : s === 'warn' ? 'border-warning/40' : 'border-border',
              )}
            >
              <div className="flex items-center gap-2">
                <StatusDot status={s} className="size-2.5" />
                <span className="truncate text-sm font-semibold">{h.name}</span>
                <span className="ml-auto text-xs tabular-nums text-fg-subtle">
                  {s === 'offline' ? '离线' : on ? `${Math.round(m!.latencyMs)}ms` : '—'}
                </span>
              </div>
              <div className="mt-3 flex items-end justify-between">
                <div>
                  <div className="text-[11px] text-fg-subtle">CPU</div>
                  <div className={cn('text-3xl font-semibold tabular-nums tracking-tight', !on && 'text-fg-subtle', cpuT === 'danger' && 'text-danger', cpuT === 'warning' && 'text-warning')}>
                    {on ? `${Math.round(m!.cpuPercent)}%` : '—'}
                  </div>
                </div>
                {on && m!.history?.length > 1 && (
                  <Sparkline className="h-10 w-28" data={m!.history.map((p) => p.cpu)} tone={cpuT === 'normal' ? undefined : (cpuT as 'warning' | 'danger')} />
                )}
              </div>
              <div className="mt-3 grid gap-1.5 text-[11px]">
                <Bar label="内存" v={on ? m!.memPercent : null} />
                <Bar label="磁盘" v={on ? m!.diskPercent : null} />
              </div>
              <div className="mt-3 flex justify-between font-mono text-[11px] tabular-nums text-fg-muted">
                <span>{on ? `↓${fmtRate(m!.netRxBps)} ↑${fmtRate(m!.netTxBps)}` : '—'}</span>
                <span>{m && (on || m.monthRxBytes + m.monthTxBytes) ? fmtGiB(m.monthRxBytes + m.monthTxBytes) : ''}</span>
                <span className="text-fg-subtle">{on ? fmtUptime(m!.uptimeSec) : ''}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Big({ label, value, tone }: { label: string; value: string; tone?: 'warning' | 'danger' }) {
  return (
    <div>
      <div className="text-xs text-fg-subtle">{label}</div>
      <div className={cn('text-2xl font-semibold tabular-nums tracking-tight', tone === 'warning' && 'text-warning', tone === 'danger' && 'text-danger')}>
        {value}
      </div>
    </div>
  );
}

function Bar({ label, v }: { label: string; v: number | null }) {
  const t = v === null ? 'normal' : loadTone(v);
  return (
    <div className="flex items-center gap-2">
      <span className="w-7 text-fg-subtle">{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-active">
        {v !== null && (
          <div className={cn('h-full rounded-full', t === 'danger' ? 'bg-danger' : t === 'warning' ? 'bg-warning' : 'bg-fg-subtle')} style={{ width: `${Math.max(2, v)}%` }} />
        )}
      </div>
      <span className="w-8 text-right tabular-nums text-fg-secondary">{v === null ? '—' : `${Math.round(v)}%`}</span>
    </div>
  );
}
