import * as React from 'react';
import { Bot, ChevronRight, Loader2, RefreshCw, Route } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Badge, Copyable, Empty, KV, Panel, Td, Th } from '@/components/ops';
import { useApp } from '@/app/context';
import { cn } from '@/lib/cn';
import { api } from '../../api';
import type { CarrierRoute, Host, NetworkReport } from '../../types';

// The probe takes several seconds over SSH; keep the last report per host across tab switches.
const reports = new Map<string, { report: NetworkReport; at: number }>();

function lineTone(lineType: string): 'success' | 'info' | 'neutral' {
  if (/CN2 GIA|9929|CMIN2/.test(lineType)) return 'success';
  if (/CN2 GT|4837/.test(lineType)) return 'info';
  return 'neutral';
}

export function NetworkTab({ host }: { host: Host }) {
  const { refreshHosts, ask } = useApp();
  const cached = reports.get(host.id);
  const [report, setReport] = React.useState<NetworkReport | null>(cached?.report ?? null);
  const [at, setAt] = React.useState(cached?.at ?? 0);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState('');

  const probe = React.useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.networkTest(host.id);
      const now = Date.now();
      reports.set(host.id, { report: res, at: now });
      setReport(res);
      setAt(now);
      // The probe may backfill host fields server-side (e.g. region).
      refreshHosts().catch(() => {});
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : '网络探测失败');
    } finally {
      setLoading(false);
    }
  }, [host.id, refreshHosts]);

  React.useEffect(() => {
    if (!reports.has(host.id)) probe();
    // Only on first visit per host; refreshHosts identity changes must not re-probe.
  }, [host.id]);

  const reprobe = (
    <Button size="sm" variant="ghost" onClick={probe} disabled={loading}>
      <RefreshCw className={cn(loading && 'animate-spin')} /> 重新探测
    </Button>
  );

  return (
    <div className="grid gap-4 p-6">
      {error && (
        <Callout tone={report ? 'warning' : 'danger'} title={report ? '重新探测失败，下面是上一次的结果' : '无法通过 SSH 探测网络'}>
          <div className="break-all font-mono text-[11px]">{error}</div>
          <div className="mt-2 flex gap-2">
            <Button size="sm" onClick={probe} loading={loading}>{!loading && <RefreshCw />} 重试</Button>
            {!report && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => ask(`主机「${host.name}」(${host.username}@${host.host}:${host.port}) 网络探测失败：${error}。请帮我排查 SSH 连接问题。`)}
              >
                <Bot /> 让助手排查
              </Button>
            )}
          </div>
        </Callout>
      )}

      {!report ? (
        loading ? (
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-xs text-fg-muted">
            <Loader2 className="size-4 animate-spin" />
            正在通过 SSH 探测出口 IP、归属地 ASN 与电信 / 联通 / 移动三网回程（约 3~8 秒）…
          </div>
        ) : (
          !error && (
            <div className="rounded-lg border border-border">
              <Empty icon={<Route />} title="尚未探测">{reprobe}</Empty>
            </div>
          )
        )
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[320px_1fr]">
          <Panel title="出口" action={reprobe}>
            <KV k="IPv4">{report.ipv4 ? <Copyable text={report.ipv4} /> : <span className="text-fg-subtle">—</span>}</KV>
            <KV k="IPv6">{report.ipv6 ? <Copyable text={report.ipv6} /> : <span className="text-fg-subtle">未检测到</span>}</KV>
            <KV k="位置">{[report.country, report.region, report.city].filter(Boolean).join(' · ') || '—'}</KV>
            <KV k="ASN"><span title={report.asn}>{report.asn || '—'}</span></KV>
            <KV k="ISP"><span title={report.isp}>{report.isp || '—'}</span></KV>
            {at > 0 && (
              <div className="mt-2 border-t border-border pt-2 text-[11px] text-fg-subtle tabular-nums">
                探测于 {new Date(at).toLocaleString('zh-CN', { hour12: false })}
              </div>
            )}
          </Panel>
          <Panel title="三网回程（电信 · 联通 · 移动）" bodyClassName="p-0">
            {(report.routes || []).length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-fg-muted">没有拿到回程路由结果</div>
            ) : (
              <table className="w-full border-separate border-spacing-0">
                <thead>
                  <tr>
                    <Th className="w-8 pl-4" />
                    <Th>运营商</Th>
                    <Th>目标</Th>
                    <Th>线路</Th>
                    <Th className="text-right">延迟</Th>
                    <Th className="pr-4 text-right">跳数</Th>
                  </tr>
                </thead>
                <tbody>
                  {report.routes.map((r) => <RouteRow key={r.carrier + r.target} r={r} />)}
                </tbody>
              </table>
            )}
            <div className="border-t border-border px-4 py-2.5 text-[11px] text-fg-subtle">
              线路类型由回程路径中的骨干网特征推断；点击一行查看完整跳点。
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}

function RouteRow({ r }: { r: CarrierRoute }) {
  const [open, setOpen] = React.useState(false);
  const hops = r.hops || [];
  return (
    <>
      <tr
        className={cn('hover:bg-hover', hops.length > 0 && 'cursor-pointer')}
        onClick={() => hops.length > 0 && setOpen(!open)}
      >
        <Td className={cn('pl-4 text-fg-subtle', open && 'border-b-0')}>
          {hops.length > 0 && <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />}
        </Td>
        <Td className={cn('font-medium', open && 'border-b-0')}>{r.carrier}</Td>
        <Td className={cn('font-mono text-fg-muted', open && 'border-b-0')}>{r.target}</Td>
        <Td className={cn(open && 'border-b-0')}><Badge tone={lineTone(r.lineType)}>{r.lineType || '未知'}</Badge></Td>
        <Td className={cn('text-right tabular-nums', open && 'border-b-0', !r.latencyMs && 'text-fg-subtle')}>
          {r.latencyMs ? `${r.latencyMs.toFixed(1)}ms` : '—'}
        </Td>
        <Td className={cn('pr-4 text-right tabular-nums text-fg-muted', open && 'border-b-0')}>{hops.length || '—'}</Td>
      </tr>
      {open && (
        <tr>
          <td colSpan={6} className="border-b border-border px-4 pb-3 pl-12">
            <div className="font-mono text-[11px] leading-relaxed break-all text-fg-muted">{hops.join('  →  ')}</div>
          </td>
        </tr>
      )}
    </>
  );
}
