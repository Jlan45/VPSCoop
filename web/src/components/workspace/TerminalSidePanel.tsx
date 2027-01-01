import * as React from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { api } from '../../api';
import type { Host, HostEndpoint, TmuxSession } from '../../types';
import { useApp } from '@/app/context';
import { Button } from '@/components/ui/button';
import { Meter, Sparkline, fmtRate, fmtUptime, loadTone } from '@/components/ops';
import { cn } from '@/lib/cn';

/** Right rail of a terminal tab: live metrics for the host and its tmux sessions. */
export function TerminalSidePanel({
  host,
  endpoint,
  currentTmuxId,
  connected,
}: {
  host: Host;
  endpoint?: HostEndpoint;
  currentTmuxId?: string;
  /** Re-list sessions once the terminal connects (the new session only exists from then on). */
  connected: boolean;
}) {
  const { metrics, openSsh } = useApp();
  const m = metrics[host.id];
  const cpuHist = React.useMemo(() => (m?.history ?? []).slice(-60).map((p) => p.cpu), [m?.history]);
  const lastCpu = cpuHist.at(-1) ?? m?.cpuPercent ?? 0;
  const sparkTone = loadTone(lastCpu);

  const [sessions, setSessions] = React.useState<TmuxSession[] | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState('');
  const [seq, setSeq] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api
      .tmux(host.id, endpoint?.id, { action: 'list' })
      .then((res) => !cancelled && setSessions(res.sessions ?? []))
      .catch((err: any) => !cancelled && setError(err?.message || '无法获取会话列表'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [host.id, endpoint?.id, connected, seq]);

  return (
    <aside className="flex w-64 shrink-0 flex-col overflow-y-auto border-l border-border bg-surface text-xs">
      <section className="border-b border-border p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-medium text-fg-subtle">实时</span>
          {m && !m.online && <span className="text-[11px] text-danger">离线</span>}
        </div>
        {!m ? (
          <p className="py-2 text-fg-subtle">暂无监控数据</p>
        ) : !m.online ? (
          <p className="break-words py-1 text-fg-muted" title={m.error}>{m.error || '探测失败'}</p>
        ) : (
          <div className="grid gap-2">
            <Row label="CPU"><Meter value={m.cpuPercent} /></Row>
            <Sparkline
              data={cpuHist}
              className="h-8 w-full"
              tone={sparkTone === 'normal' ? undefined : sparkTone}
            />
            <Row label="内存"><Meter value={m.memPercent} /></Row>
            <Row label="磁盘"><Meter value={m.diskPercent} /></Row>
            <Row label="网络">
              <span className="font-mono tabular-nums text-fg-secondary">↓{fmtRate(m.netRxBps)}/s ↑{fmtRate(m.netTxBps)}/s</span>
            </Row>
            <Row label="负载">
              <span className="font-mono tabular-nums text-fg-secondary">
                {m.load1.toFixed(2)} {m.load5.toFixed(2)} {m.load15.toFixed(2)}
              </span>
            </Row>
            <Row label="运行">
              <span className="tabular-nums text-fg-secondary">{fmtUptime(m.uptimeSec)}</span>
            </Row>
          </div>
        )}
      </section>

      <section className="p-3">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[11px] font-medium text-fg-subtle">tmux 会话</span>
          <Button size="icon-sm" variant="ghost" title="刷新会话" onClick={() => setSeq((s) => s + 1)} disabled={loading}>
            <RefreshCw className={cn(loading && 'animate-spin')} />
          </Button>
        </div>
        {loading && !sessions ? (
          <div className="flex items-center gap-1.5 py-2 text-fg-subtle">
            <Loader2 className="size-3 animate-spin" /> 正在读取…
          </div>
        ) : error ? (
          <p className="break-words py-1 text-danger" title={error}>{error}</p>
        ) : !sessions?.length ? (
          <p className="py-2 text-fg-subtle">没有后台会话</p>
        ) : (
          sessions.map((s) => {
            const current = s.id === currentTmuxId;
            return (
              <button
                key={s.id}
                type="button"
                title={current ? '当前标签' : `打开「${s.label || s.id}」`}
                onClick={() => openSsh(host, endpoint, s)}
                className={cn(
                  'flex w-full items-center gap-2 rounded px-1.5 py-1.5 text-left hover:bg-hover',
                  current && 'bg-active',
                )}
              >
                <span className={cn('size-1.5 shrink-0 rounded-full', s.attached ? 'bg-success' : 'bg-fg-subtle')} />
                <span className="min-w-0 flex-1 truncate">{s.label || s.id}</span>
                <span className="shrink-0 tabular-nums text-fg-subtle">{current ? '当前' : `${s.windows} 窗口`}</span>
              </button>
            );
          })
        )}
      </section>
    </aside>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-fg-muted">{label}</span>
      {children}
    </div>
  );
}
