import * as React from 'react';
import { Download, Pencil, Receipt, Server, SquareTerminal } from 'lucide-react';
import { useApp } from '@/app/context';
import { Button } from '@/components/ui/button';
import { Badge, Empty, PageHeader, Panel, StatusDot, Td, Th, hostStatus } from '@/components/ops';
import { cn } from '@/lib/cn';
import type { Currency, Host } from '../types';
import { BILLING_LABELS_ZH, CURRENCY_SYMBOLS, getExpiryInfo, toMonthlyEquivalent, type ExpiryInfo } from '../utils/format';

type Sums = Partial<Record<Currency, number>>;

// CNY and JPY share "¥"; disambiguate yen so mixed-currency sums stay readable.
const sym = (c: Currency) => (c === 'JPY' ? 'JP¥' : CURRENCY_SYMBOLS[c] || '');

function num(v: number) {
  if (v >= 100) return Math.round(v).toLocaleString('en-US');
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

/** "¥107 + €60 + $31" — currencies are never converted into each other. */
function fmtSums(s: Sums, mult = 1) {
  const parts = (Object.entries(s) as [Currency, number][])
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([c, v]) => `${sym(c)}${num(v * mult)}`);
  return parts.length ? parts.join(' + ') : '—';
}

function addTo(s: Sums, c: Currency, v: number) {
  s[c] = (s[c] ?? 0) + v;
}

function expiryBadge(e: ExpiryInfo) {
  const tone = e.status === 'expired' || e.status === 'urgent' ? 'danger' : e.status === 'soon' ? 'warning' : e.status === 'healthy' ? 'success' : 'outline';
  if (tone === 'success') return <span className="text-xs whitespace-nowrap text-fg-muted">{e.label}</span>;
  return <Badge tone={tone}>{e.status === 'none' ? '未设置' : e.label}</Badge>;
}

function csvCell(v: string | number) {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function BillingView() {
  const { hosts, metrics, openSsh, openHost, loading } = useApp();

  const rows = React.useMemo(
    () =>
      [...hosts]
        .sort((a, b) => {
          if (!a.expiresAt && !b.expiresAt) return 0;
          if (!a.expiresAt) return 1;
          if (!b.expiresAt) return -1;
          return a.expiresAt.localeCompare(b.expiresAt);
        })
        .map((h) => ({ h, exp: getExpiryInfo(h.expiresAt) })),
    [hosts],
  );

  const stats = React.useMemo(() => {
    const monthly: Sums = {};
    const due30: Sums = {};
    const providers = new Map<string, { count: number; monthly: Sums }>();
    let due30Count = 0;
    const expired: Host[] = [];
    for (const { h, exp } of rows) {
      const m = h.cost ? toMonthlyEquivalent(h.cost, h.billingCycle) : 0;
      if (m) addTo(monthly, h.currency, m);
      const key = h.provider || '未填写购买商';
      const p = providers.get(key) ?? { count: 0, monthly: {} };
      p.count++;
      if (m) addTo(p.monthly, h.currency, m);
      providers.set(key, p);
      if (exp.daysLeft !== null && exp.daysLeft >= 0 && exp.daysLeft <= 30) {
        due30Count++;
        if (h.cost) addTo(due30, h.currency, h.cost);
      }
      if (exp.status === 'expired') expired.push(h);
    }
    const byProvider = [...providers.entries()].sort((a, b) => b[1].count - a[1].count);
    return { monthly, due30, due30Count, expired, byProvider };
  }, [rows]);

  const exportCsv = () => {
    const header = ['名称', '地址', '购买商', '费用', '币种', '周期', '月均', '到期日期', '状态'];
    const lines = rows.map(({ h, exp }) =>
      [
        h.name, h.host, h.provider, h.cost || '', h.cost ? h.currency : '', h.cost ? BILLING_LABELS_ZH[h.billingCycle] : '',
        h.cost ? toMonthlyEquivalent(h.cost, h.billingCycle).toFixed(2) : '', h.expiresAt, exp.label,
      ].map(csvCell).join(','),
    );
    const blob = new Blob(['\ufeff' + [header.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vpscoop-billing-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const maxProvider = stats.byProvider[0]?.[1].count ?? 1;
  const hasCost = Object.keys(stats.monthly).length > 0;

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <PageHeader
        title="账单"
        meta={<span>各币种分别合计，不做汇率折算</span>}
        actions={<Button onClick={exportCsv} disabled={!hosts.length}><Download /> 导出 CSV</Button>}
      />
      {loading && !hosts.length ? (
        <div className="px-6 py-10 text-xs text-fg-subtle">加载中…</div>
      ) : !hosts.length ? (
        <Empty icon={<Receipt />} title="还没有主机">添加主机并填写费用与到期日期后，这里会汇总支出与续费提醒。</Empty>
      ) : (
        <div className="grid gap-4 px-6 pb-6">
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border lg:grid-cols-4">
            <Big label="月均支出" value={hasCost ? fmtSums(stats.monthly) : '暂无费用记录'} sub={`${hosts.length} 台主机 · 一次性费用不计入`} muted={!hasCost} />
            <Big label="年化" value={hasCost ? fmtSums(stats.monthly, 12) : '暂无费用记录'} sub="按当前价格" muted={!hasCost} />
            <Big
              label="30 天内需续费"
              value={`${stats.due30Count} 台`}
              sub={stats.due30Count ? `续费金额 ${fmtSums(stats.due30)}` : '暂无'}
              tone={stats.due30Count ? 'warning' : undefined}
            />
            <Big
              label="已过期"
              value={`${stats.expired.length} 台`}
              sub={stats.expired.length ? stats.expired.map((h) => h.name).join('、') : '暂无'}
              tone={stats.expired.length ? 'danger' : undefined}
            />
          </div>

          <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
            <Panel title="到期时间排序" bodyClassName="p-0 overflow-x-auto">
              <table className="w-full border-separate border-spacing-0">
                <thead>
                  <tr>
                    <Th className="pl-4">主机</Th><Th>服务商</Th><Th className="text-right">费用</Th><Th>周期</Th>
                    <Th>到期日期</Th><Th>状态</Th><Th className="w-[20%]">距离</Th><Th className="pr-4" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ h, exp }) => (
                    <tr key={h.id} className="group hover:bg-hover">
                      <Td className="pl-4">
                        <button className="flex min-w-0 items-center gap-2 text-left" onClick={() => openHost(h.id)} title={h.name}>
                          <StatusDot status={hostStatus(metrics[h.id])} />
                          <span className="min-w-0">
                            <span className="block max-w-[180px] truncate font-medium hover:underline">{h.name}</span>
                            <span className="block font-mono text-[11px] text-fg-subtle">{h.host}</span>
                          </span>
                        </button>
                      </Td>
                      <Td className="text-fg-muted">{h.provider || <span className="text-fg-subtle">—</span>}</Td>
                      <Td className="text-right tabular-nums">{h.cost > 0 ? `${sym(h.currency)}${num(h.cost)}` : <span className="text-fg-subtle">—</span>}</Td>
                      <Td className="text-fg-muted">{h.cost > 0 ? BILLING_LABELS_ZH[h.billingCycle] : ''}</Td>
                      <Td className="font-mono tabular-nums text-fg-muted">{h.expiresAt || <span className="text-fg-subtle">—</span>}</Td>
                      <Td>{expiryBadge(exp)}</Td>
                      <Td><RenewalBar days={exp.daysLeft} /></Td>
                      <Td className="pr-4 text-right">
                        <span className="inline-flex gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                          <Button size="icon-sm" variant="ghost" title="SSH 连接" onClick={() => openSsh(h)}><SquareTerminal /></Button>
                          <Button size="icon-sm" variant="ghost" title="编辑主机" onClick={() => openHost(h.id, 'settings')}><Pencil /></Button>
                          <Button size="icon-sm" variant="ghost" title="账单与发票" onClick={() => openHost(h.id, 'billing')}><Receipt /></Button>
                        </span>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>

            <Panel title="按服务商">
              <div className="grid gap-3">
                {stats.byProvider.map(([p, v]) => (
                  <div key={p} className="grid gap-1">
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Server className="size-3 shrink-0 text-fg-subtle" />
                        <span className="truncate" title={p}>{p}</span>
                        <span className="tabular-nums text-fg-subtle">{v.count} 台</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-fg-muted">{Object.keys(v.monthly).length ? `${fmtSums(v.monthly)} /月` : '—'}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-active">
                      <div className="h-full rounded-full bg-fg-subtle" style={{ width: `${(v.count / maxProvider) * 100}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}

/** Time left on a one-year scale; colour only once renewal is close. */
function RenewalBar({ days }: { days: number | null }) {
  if (days === null) return <div className="h-1.5 rounded-full bg-active" />;
  return (
    <div className="relative h-1.5 rounded-full bg-active" title={days < 0 ? `已过期 ${-days} 天` : `剩余 ${days} 天`}>
      <div
        className={cn('absolute top-0 left-0 h-full rounded-full', days <= 7 ? 'bg-danger' : days <= 30 ? 'bg-warning' : 'bg-fg-subtle/50')}
        style={{ width: `${Math.max(2, Math.min(100, (Math.max(0, days) / 365) * 100))}%` }}
      />
    </div>
  );
}

function Big({ label, value, sub, tone, muted }: { label: string; value: string; sub: string; tone?: 'warning' | 'danger'; muted?: boolean }) {
  const parts = value.split(' + ');
  return (
    <div className="min-w-0 bg-surface px-5 py-4">
      <div className="text-xs text-fg-muted">{label}</div>
      <div
        className={cn(
          'mt-1 flex flex-wrap items-baseline gap-x-1.5 font-semibold tabular-nums tracking-tight',
          parts.length > 2 ? 'text-xl' : 'text-2xl',
          muted && 'text-lg text-fg-subtle',
          tone === 'warning' && 'text-warning',
          tone === 'danger' && 'text-danger',
        )}
      >
        {parts.map((part, i) => (
          <span key={i} className="whitespace-nowrap">{i > 0 && <span className="mr-1.5 text-base font-normal text-fg-subtle">+</span>}{part}</span>
        ))}
      </div>
      <div className="mt-0.5 truncate text-xs text-fg-subtle" title={sub}>{sub}</div>
    </div>
  );
}
