import * as React from 'react';
import { ArrowRight, Cable, KeyRound, Lock, Radar, SquareTerminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Badge, Copyable, ExpiryLabel, KV, Panel } from '@/components/ops';
import { useApp } from '@/app/context';
import { cn } from '@/lib/cn';
import { api } from '../../api';
import type { Host, HostEndpoint, HostMetrics, RouteProbe, TerminalMode } from '../../types';
import { BILLING_LABELS_ZH, CURRENCY_SYMBOLS, toMonthlyEquivalent } from '../../utils/format';

/** Same formatting as Go's net.JoinHostPort, so probe results match endpoints by address. */
const joinHostPort = (h: string, p: number) => (h.includes(':') ? `[${h}]:${p}` : `${h}:${p}`);
const isTailscale = (e: HostEndpoint) => /tailscale/i.test(e.label);

/* ---------------- connection endpoints ---------------- */

export function EndpointsPanel({ host }: { host: Host }) {
  const { openSsh } = useApp();
  const [testing, setTesting] = React.useState(false);
  const [probes, setProbes] = React.useState<Record<string, RouteProbe> | null>(null);
  const [error, setError] = React.useState('');

  const rows = [
    { id: 'primary', label: '主地址', addr: joinHostPort(host.host, host.port), endpoint: undefined as HostEndpoint | undefined, primary: true },
    ...host.endpoints
      .filter((e) => e.host.trim())
      .map((e) => ({ id: e.id, label: e.label || e.host, addr: joinHostPort(e.host, e.port || 22), endpoint: e, primary: false })),
  ];

  const test = async () => {
    setTesting(true);
    setError('');
    try {
      const res = await api.testHost(host.id);
      setProbes(Object.fromEntries((res.routes || []).map((r) => [r.addr, r])));
    } catch (err) {
      setProbes(null);
      setError(err instanceof Error ? err.message : '测速失败');
    } finally {
      setTesting(false);
    }
  };

  return (
    <Panel
      title="连接通道"
      action={<Button size="sm" variant="ghost" onClick={test} loading={testing}>{!testing && <Radar />} 测速</Button>}
      bodyClassName="p-0"
    >
      <ul className="divide-y divide-border">
        {rows.map((r) => {
          const p = probes?.[r.addr];
          return (
            <li key={r.id} className="group flex items-center gap-3 px-4 py-2.5 text-xs">
              <Cable className="size-3.5 shrink-0 text-fg-subtle" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-fg">
                  <span className="truncate">{r.label}</span>
                  {r.primary && <Badge tone="outline">主</Badge>}
                  {r.endpoint && isTailscale(r.endpoint) && <Badge tone="outline">tailnet</Badge>}
                </div>
                <Copyable text={r.addr} className="max-w-full text-[11px] text-fg-subtle" />
              </div>
              <Button
                size="icon-sm"
                variant="ghost"
                title={`通过 ${r.label} 打开终端`}
                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                onClick={() => openSsh(host, r.endpoint)}
              >
                <SquareTerminal />
              </Button>
              {testing ? (
                <span className="w-14 text-right text-fg-subtle">…</span>
              ) : p ? (
                <span title={p.error} className={cn('w-14 text-right tabular-nums', p.ok ? 'text-fg-secondary' : 'text-danger')}>
                  {p.ok ? `${p.latencyMs}ms` : '失败'}
                </span>
              ) : error ? (
                <span className="w-14 text-right text-danger">失败</span>
              ) : (
                <span className="w-14 text-right text-fg-subtle">—</span>
              )}
            </li>
          );
        })}
      </ul>
      {error && (
        <div className="border-t border-border p-3">
          <Callout tone="danger" title="所有通道都连不上">
            <span className="break-all font-mono text-[11px]">{error}</span>
          </Callout>
        </div>
      )}
      <div className="border-t border-border px-4 py-2.5 text-[11px] text-fg-subtle">
        {rows.length > 1 ? '终端默认同时拨号所有通道，使用最先连通的一条。' : '在「设置」里可以添加备用地址或 Tailscale 通道。'}
      </div>
    </Panel>
  );
}

/* ---------------- config ---------------- */

const terminalModeLabel: Record<TerminalMode, string> = { auto: '自动（tmux 优先）', tmux: '始终 tmux', shell: '普通 shell' };

export function ConfigPanel({ host }: { host: Host }) {
  const { keys } = useApp();
  const key = host.authType === 'key' && host.keyId ? keys.find((k) => k.id === host.keyId) : undefined;
  return (
    <Panel title="配置">
      <KV k="规格">{host.specs || <span className="text-fg-subtle">未探测</span>}</KV>
      <KV k="服务商">{[host.provider, host.region].filter(Boolean).join(' · ') || <span className="text-fg-subtle">—</span>}</KV>
      <KV k="用户"><span className="font-mono">{host.username}</span></KV>
      <KV k="认证">
        {host.authType === 'key' ? (
          <span className="inline-flex items-center gap-1">
            <KeyRound className="size-3 shrink-0" />
            {key ? key.name : host.keyId ? <span className="text-warning">密钥已删除</span> : host.hasPrivateKey ? '独立私钥' : '未配置'}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1">
            <Lock className="size-3 shrink-0" />
            {host.hasPassword ? '密码' : <span className="text-warning">未设置密码</span>}
          </span>
        )}
      </KV>
      <KV k="终端模式">{terminalModeLabel[host.terminalMode || 'auto']}</KV>
      <KV k="标签">{host.tags.length ? host.tags.map((t) => `#${t}`).join('  ') : <span className="text-fg-subtle">—</span>}</KV>
      {host.notes.trim() && (
        <div className="mt-2 border-t border-border pt-2">
          <div className="mb-1 text-[11px] text-fg-muted">备注</div>
          <p className="text-xs leading-relaxed whitespace-pre-wrap break-words text-fg-secondary">{host.notes}</p>
        </div>
      )}
    </Panel>
  );
}

/* ---------------- cost ---------------- */

export function CostPanel({ host }: { host: Host }) {
  const { go } = useApp();
  const sym = CURRENCY_SYMBOLS[host.currency] || '$';
  const monthly = toMonthlyEquivalent(host.cost, host.billingCycle);
  const money = (v: number) => `${sym}${Number.isInteger(v) ? v : v.toFixed(2)}`;
  return (
    <Panel
      title="费用"
      action={
        <Button size="sm" variant="ghost" className="-mr-2" onClick={() => go('host', { hostTab: 'billing' })}>
          账单 <ArrowRight />
        </Button>
      }
    >
      <KV k="价格">
        {host.cost > 0 ? `${money(host.cost)} / ${BILLING_LABELS_ZH[host.billingCycle] || host.billingCycle}` : <span className="text-fg-subtle">未设置</span>}
      </KV>
      {host.cost > 0 && host.billingCycle !== 'onetime' && host.billingCycle !== 'monthly' && (
        <KV k="折合">{money(monthly)} / 月</KV>
      )}
      <KV k="到期">
        {host.expiresAt ? (
          <span className="inline-flex items-center gap-2">
            <span className="tabular-nums text-fg-muted">{host.expiresAt.slice(0, 10)}</span>
            <ExpiryLabel expiresAt={host.expiresAt} />
          </span>
        ) : (
          <span className="text-fg-subtle">—</span>
        )}
      </KV>
      {host.purchasedAt && <KV k="购买"><span className="tabular-nums">{host.purchasedAt.slice(0, 10)}</span></KV>}
    </Panel>
  );
}

/* ---------------- integrations ---------------- */

export function IntegrationsPanel({ host, m }: { host: Host; m?: HostMetrics }) {
  const { go } = useApp();
  const toSettings = () => go('host', { hostTab: 'settings' });
  const ts = host.endpoints.find(isTailscale);
  return (
    <Panel title="集成">
      <KV k="探针">
        {m?.source === 'agent' ? (
          <span className="inline-flex items-center gap-1.5">
            <Badge tone={m.online ? 'success' : 'danger'}>{m.online ? '运行中' : '失联'}</Badge>
            {m.agentVersion && <span className="font-mono text-fg-muted">v{m.agentVersion.replace(/^v/, '')}</span>}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5">
            <span className="text-fg-muted">{m ? '未安装 · SSH 采样' : '未监控'}</span>
            <Button size="sm" variant="ghost" className="-mr-2" onClick={toSettings}>安装探针</Button>
          </span>
        )}
      </KV>
      <KV k="Tailscale">
        {ts ? (
          <span className="font-mono">{ts.host}</span>
        ) : (
          <Button size="sm" variant="ghost" className="-mr-2" onClick={toSettings}>加入 tailnet</Button>
        )}
      </KV>
      <div className="mt-1 text-[11px] leading-relaxed text-fg-subtle">
        {m?.source === 'agent'
          ? '探针主动上报指标，无需保持 SSH 连接。'
          : '未装探针时通过 SSH 定时采样；装探针后采样更轻、断线可续报。'}
      </div>
    </Panel>
  );
}
