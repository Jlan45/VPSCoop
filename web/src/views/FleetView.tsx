import * as React from 'react';
import {
  ChevronDown, ChevronRight, Download, FolderOpen, LayoutGrid, List, Monitor, MoreHorizontal, Plus, Search,
  SquareTerminal, X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import {
  Badge, ExpiryLabel, Kbd, Meter, PageHeader, Segmented, Sparkline, StatusDot, Td, Th, fmtGiB, fmtRate, hostStatus,
  isExpiring, loadTone, statusLabel, type Status,
} from '@/components/ops';
import { useApp } from '@/app/context';
import type { Host, HostMetrics } from '../types';
import { CURRENCY_SYMBOLS, BILLING_LABELS_ZH, getExpiryInfo, toMonthlyEquivalent } from '../utils/format';

type Filter = 'all' | 'online' | 'alert' | 'offline' | 'expiring';
type SortKey = 'name' | 'cpu' | 'mem' | 'disk' | 'net' | 'traffic' | 'latency' | 'expires' | 'cost';
type Layout = 'table' | 'cards';

interface Row {
  h: Host;
  m?: HostMetrics;
  status: Status;
}

const monthly = (h: Host) => (h.cost ? toMonthlyEquivalent(h.cost, h.billingCycle) : 0);
const money = (h: Host, v: number) => `${CURRENCY_SYMBOLS[h.currency] ?? ''}${v >= 100 ? v.toFixed(0) : v.toFixed(1)}`;
const traffic = (m?: HostMetrics) => (m ? m.monthRxBytes + m.monthTxBytes : 0);
const quotaPct = (m?: HostMetrics) =>
  m?.trafficQuotaGB ? (traffic(m) / (m.trafficQuotaGB * 1024 ** 3)) * 100 : null;

const sorters: Record<SortKey, (r: Row) => number | string> = {
  name: (r) => r.h.name.toLowerCase(),
  cpu: (r) => (r.m?.online ? r.m.cpuPercent : -1),
  mem: (r) => (r.m?.online ? r.m.memPercent : -1),
  disk: (r) => (r.m?.online ? r.m.diskPercent : -1),
  net: (r) => (r.m?.online ? r.m.netRxBps + r.m.netTxBps : -1),
  traffic: (r) => quotaPct(r.m) ?? traffic(r.m) / 1e12,
  latency: (r) => (r.m?.online ? r.m.latencyMs : 1e9),
  expires: (r) => getExpiryInfo(r.h.expiresAt).daysLeft ?? 1e9,
  cost: (r) => monthly(r.h),
};

export function FleetView({ searchRef }: { searchRef: React.RefObject<HTMLInputElement | null> }) {
  const app = useApp();
  const { hosts, metrics, nav, go, openHost, openSsh, openScp } = app;
  const group = nav.group;

  const [q, setQ] = React.useState('');
  const [filter, setFilter] = React.useState<Filter>('all');
  const [sort, setSort] = React.useState<{ key: SortKey; dir: 'asc' | 'desc' } | null>(null);
  const [collapsed, setCollapsed] = React.useState<Set<string>>(new Set());
  const [selected, setSelected] = React.useState<string | null>(null);
  const [layout, setLayout] = React.useState<Layout>(() =>
    localStorage.getItem('vpscoop-fleet-layout') === 'cards' ? 'cards' : 'table',
  );
  React.useEffect(() => localStorage.setItem('vpscoop-fleet-layout', layout), [layout]);

  const all: Row[] = hosts.map((h) => ({ h, m: metrics[h.id], status: hostStatus(metrics[h.id]) }));
  const scoped = group ? all.filter((r) => (r.h.groupName || '未分组') === group) : all;
  const counts = {
    all: scoped.length,
    online: scoped.filter((r) => r.status === 'online' || r.status === 'warn').length,
    alert: scoped.filter((r) => r.status === 'warn').length,
    offline: scoped.filter((r) => r.status === 'offline').length,
    expiring: scoped.filter((r) => isExpiring(r.h)).length,
  };

  let rows = scoped.filter((r) => {
    if (filter === 'online' && !(r.status === 'online' || r.status === 'warn')) return false;
    if (filter === 'alert' && r.status !== 'warn') return false;
    if (filter === 'offline' && r.status !== 'offline') return false;
    if (filter === 'expiring' && !isExpiring(r.h)) return false;
    if (!q.trim()) return true;
    const hay = [r.h.name, r.h.host, r.h.provider, r.h.region, r.h.groupName, r.h.specs, ...r.h.tags, ...r.h.endpoints.map((e) => e.host)]
      .join(' ')
      .toLowerCase();
    return q.toLowerCase().trim().split(/\s+/).every((t) => hay.includes(t));
  });
  if (sort) {
    const f = sorters[sort.key];
    rows = [...rows].sort((a, b) => {
      const va = f(a), vb = f(b);
      const c = typeof va === 'string' ? va.localeCompare(vb as string) : (va as number) - (vb as number);
      return sort.dir === 'asc' ? c : -c;
    });
  }

  const grouped = !sort;
  const sections = grouped
    ? Array.from(new Set(rows.map((r) => r.h.groupName || '未分组')))
        .sort((a, b) => (a === '未分组' ? 1 : b === '未分组' ? -1 : a.localeCompare(b)))
        .map((g) => ({ g, items: rows.filter((r) => (r.h.groupName || '未分组') === g) }))
    : [{ g: '', items: rows }];
  const visible = sections.flatMap(({ g, items }) => (collapsed.has(g) ? [] : items));

  // Keyboard: ↑↓/jk select, ↵ details, T terminal, F files.
  const visibleRef = React.useRef(visible);
  visibleRef.current = visible;
  const selectedRef = React.useRef(selected);
  selectedRef.current = selected;
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName) || (e.target as HTMLElement).isContentEditable) return;
      if (document.querySelector('[role=dialog],[role=alertdialog]') || e.metaKey || e.ctrlKey || e.altKey) return;
      const list = visibleRef.current;
      const i = list.findIndex((r) => r.h.id === selectedRef.current);
      const cur = list[i];
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        setSelected(list[Math.min(list.length - 1, i + 1)]?.h.id ?? null);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        setSelected(list[Math.max(0, i - 1)]?.h.id ?? null);
      } else if (cur && e.key === 'Enter') openHost(cur.h.id);
      else if (cur && e.key.toLowerCase() === 't') openSsh(cur.h);
      else if (cur && e.key.toLowerCase() === 'f') openScp(cur.h);
      else if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openHost, openSsh, openScp]);

  React.useEffect(() => {
    if (selected) document.querySelector(`[data-host-row="${selected}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const toggleSort = (key: SortKey) =>
    setSort((s) => (!s || s.key !== key ? { key, dir: key === 'name' ? 'asc' : 'desc' } : s.dir === 'desc' ? { key, dir: 'asc' } : null));
  const sorted = (key: SortKey) => (sort?.key === key ? sort.dir : null);
  const toggleGroup = (g: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      n.has(g) ? n.delete(g) : n.add(g);
      return n;
    });

  // Header stats
  const live = scoped.filter((r) => r.m?.online);
  const avgCpu = live.length ? Math.round(live.reduce((a, r) => a + r.m!.cpuPercent, 0) / live.length) : null;
  const totalNet = live.reduce((a, r) => a + r.m!.netRxBps + r.m!.netTxBps, 0);
  const spend = Object.entries(
    scoped.reduce<Record<string, number>>((acc, r) => {
      const v = monthly(r.h);
      if (v) acc[r.h.currency] = (acc[r.h.currency] ?? 0) + v;
      return acc;
    }, {}),
  )
    .map(([c, v]) => `${CURRENCY_SYMBOLS[c as Host['currency']] ?? ''}${v.toFixed(0)}`)
    .join(' + ');

  const actions = {
    open: (r: Row) => openHost(r.h.id),
    ssh: (r: Row) => openSsh(r.h),
    scp: (r: Row) => openScp(r.h),
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title={group ?? '全部主机'}
        meta={
          <>
            <span><span className="tabular-nums text-fg">{counts.online}</span> / {counts.all} 在线</span>
            {avgCpu !== null && <span>平均 CPU <span className="tabular-nums text-fg">{avgCpu}%</span></span>}
            {live.length > 0 && <span>实时带宽 <span className="tabular-nums text-fg">{fmtRate(totalNet)}B/s</span></span>}
            {spend && <span>月均支出 <span className="tabular-nums text-fg">{spend}</span></span>}
          </>
        }
        actions={
          <>
            <Button variant="ghost" onClick={() => app.setBigScreen(true)} title="大屏模式"><Monitor /> 大屏</Button>
            <Button variant="ghost" onClick={() => app.setImportOpen(true)}><Download /> 导入</Button>
            <Button variant="primary" onClick={() => app.openHostEditor(null)}><Plus /> 添加主机</Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2 px-6 pb-3">
        <div className="relative w-72 max-sm:w-full">
          <Input
            ref={searchRef}
            icon={<Search />}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') (setQ(''), e.currentTarget.blur());
              if (e.key === 'ArrowDown' || e.key === 'Enter') {
                e.preventDefault();
                e.currentTarget.blur();
                setSelected(visible[0]?.h.id ?? null);
              }
            }}
            placeholder="名称、IP、服务商、标签…"
            className="pr-9"
          />
          <Kbd className="absolute top-1/2 right-2 -translate-y-1/2">/</Kbd>
        </div>
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: '全部', count: counts.all },
            { value: 'online', label: '在线', count: counts.online },
            { value: 'alert', label: '告警', count: counts.alert },
            { value: 'offline', label: '离线', count: counts.offline },
            { value: 'expiring', label: '30 天内到期', count: counts.expiring },
          ]}
        />
        {group && (
          <Badge tone="outline" className="h-7 gap-1.5 pr-1 pl-2">
            分组：{group}
            <button onClick={() => go('fleet', { group: null })} className="rounded p-0.5 hover:bg-hover" aria-label="清除分组">
              <X />
            </button>
          </Badge>
        )}
        <div className="ml-auto flex items-center gap-3">
          {sort && (
            <button className="text-xs text-fg-subtle hover:text-fg" onClick={() => setSort(null)}>
              清除排序
            </button>
          )}
          <Segmented<Layout>
            value={layout}
            onChange={setLayout}
            options={[
              { value: 'table', label: <List className="size-3.5" aria-label="列表" /> },
              { value: 'cards', label: <LayoutGrid className="size-3.5" aria-label="卡片" /> },
            ]}
          />
        </div>
      </div>

      {app.error && <div className="mx-6 mb-3 rounded-md border border-danger/25 bg-danger/5 px-3 py-2 text-xs text-danger">{app.error}</div>}

      <div className="min-h-0 flex-1 overflow-auto border-t border-border">
        {hosts.length === 0 && !app.loading ? (
          <EmptyFleet />
        ) : layout === 'table' ? (
          <table className="w-full border-separate border-spacing-0">
            <thead>
              <tr>
                <Th className="w-8 pl-6" />
                <Th onClick={() => toggleSort('name')} sorted={sorted('name')}>主机</Th>
                <Th>位置</Th>
                <Th onClick={() => toggleSort('cpu')} sorted={sorted('cpu')}>CPU</Th>
                <Th onClick={() => toggleSort('mem')} sorted={sorted('mem')}>内存</Th>
                <Th onClick={() => toggleSort('disk')} sorted={sorted('disk')}>磁盘</Th>
                <Th onClick={() => toggleSort('net')} sorted={sorted('net')} className="text-right">↓ / ↑</Th>
                <Th onClick={() => toggleSort('traffic')} sorted={sorted('traffic')}>本月流量</Th>
                <Th onClick={() => toggleSort('latency')} sorted={sorted('latency')} className="text-right">延迟</Th>
                <Th onClick={() => toggleSort('expires')} sorted={sorted('expires')}>到期</Th>
                <Th onClick={() => toggleSort('cost')} sorted={sorted('cost')} className="text-right">月均</Th>
                <Th className="w-28 pr-6" />
              </tr>
            </thead>
            <tbody>
              {sections.map(({ g, items }) => (
                <React.Fragment key={g || 'all'}>
                  {grouped && (
                    <tr>
                      <td colSpan={12} className="h-8 border-b border-border bg-muted px-6">
                        <GroupToggle g={g} n={items.length} collapsed={collapsed.has(g)} onClick={() => toggleGroup(g)} />
                      </td>
                    </tr>
                  )}
                  {!collapsed.has(g) &&
                    items.map((r) => (
                      <HostRow key={r.h.id} r={r} selected={selected === r.h.id} onSelect={() => setSelected(r.h.id)} actions={actions} />
                    ))}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="grid gap-6 p-6">
            {sections.map(({ g, items }) => (
              <section key={g || 'all'} className="grid gap-3">
                {grouped && <GroupToggle g={g} n={items.length} collapsed={collapsed.has(g)} onClick={() => toggleGroup(g)} />}
                {!collapsed.has(g) && (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
                    {items.map((r) => (
                      <HostCard key={r.h.id} r={r} selected={selected === r.h.id} onSelect={() => setSelected(r.h.id)} actions={actions} />
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>
        )}
        {hosts.length > 0 && rows.length === 0 && <div className="py-16 text-center text-xs text-fg-muted">没有匹配的主机</div>}
        {rows.length > 0 && (
          <div className="flex items-center gap-4 px-6 py-3 text-[11px] text-fg-subtle max-md:hidden">
            <span><Kbd>↑</Kbd> <Kbd>↓</Kbd> 选择</span>
            <span><Kbd>↵</Kbd> 打开详情</span>
            <span><Kbd>T</Kbd> 终端</span>
            <span><Kbd>F</Kbd> 文件</span>
          </div>
        )}
      </div>
    </div>
  );
}

function GroupToggle({ g, n, collapsed, onClick }: { g: string; n: number; collapsed: boolean; onClick: () => void }) {
  return (
    <button className="flex items-center gap-1.5 text-[11px] font-medium text-fg-secondary" onClick={onClick}>
      {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
      {g}
      <span className="tabular-nums text-fg-subtle">{n}</span>
    </button>
  );
}

function EmptyFleet() {
  const app = useApp();
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-24 text-center">
      <div className="text-sm font-medium">还没有主机</div>
      <p className="max-w-sm text-xs text-fg-muted">添加第一台 VPS，或从 Termius、~/.ssh/config、CSV 批量导入。</p>
      <div className="flex gap-2">
        <Button onClick={() => app.setImportOpen(true)}><Download /> 导入</Button>
        <Button variant="primary" onClick={() => app.openHostEditor(null)}><Plus /> 添加主机</Button>
      </div>
    </div>
  );
}

type Actions = { open: (r: Row) => void; ssh: (r: Row) => void; scp: (r: Row) => void };

function RowActions({ r, actions, always }: { r: Row; actions: Actions; always?: boolean }) {
  return (
    <div className={cn('flex justify-end gap-0.5 transition-opacity', !always && 'opacity-0 group-hover:opacity-100 group-data-[selected=true]:opacity-100')}>
      <Button size="icon" variant="ghost" title="终端 (T)" onClick={(e) => (e.stopPropagation(), actions.ssh(r))}><SquareTerminal /></Button>
      <Button size="icon" variant="ghost" title="文件 (F)" onClick={(e) => (e.stopPropagation(), actions.scp(r))}><FolderOpen /></Button>
      <Button size="icon" variant="ghost" title="详情 (↵)" onClick={(e) => (e.stopPropagation(), actions.open(r))}><MoreHorizontal /></Button>
    </div>
  );
}

function cpuTone(v: number) {
  const t = loadTone(v);
  return t === 'normal' ? undefined : (t as 'warning' | 'danger');
}

function HostRow({ r, selected, onSelect, actions }: { r: Row; selected: boolean; onSelect: () => void; actions: Actions }) {
  const { h, m, status } = r;
  const live = !!m?.online;
  const qp = quotaPct(m);
  return (
    <tr
      data-host-row={h.id}
      data-selected={selected}
      onClick={onSelect}
      onDoubleClick={() => actions.open(r)}
      className={cn('group cursor-default', selected ? 'bg-active' : 'hover:bg-hover')}
    >
      <Td className="pl-6"><StatusDot status={status} /></Td>
      <Td>
        <button onClick={(e) => (e.stopPropagation(), actions.open(r))} className="text-[13px] font-medium text-fg hover:underline">
          {h.name}
        </button>
        <div className="mt-0.5 font-mono text-[11px] text-fg-subtle">
          {h.host}
          {h.port !== 22 && `:${h.port}`}
          {h.endpoints.length > 0 && <span className="ml-1.5 font-sans">+{h.endpoints.length} 通道</span>}
        </div>
      </Td>
      <Td>
        <div className="leading-tight">
          <div className="text-fg-secondary">{h.provider || <span className="text-fg-subtle">—</span>}</div>
          <div className="text-[11px] text-fg-subtle">{h.region}</div>
        </div>
      </Td>
      <Td>
        <div className="flex items-center gap-2">
          <Meter value={m?.cpuPercent ?? 0} dim={!live} />
          {live && m!.history?.length > 1 && (
            <Sparkline className="w-12" data={m!.history.map((p) => p.cpu)} tone={cpuTone(m!.cpuPercent)} />
          )}
        </div>
      </Td>
      <Td><Meter value={m?.memPercent ?? 0} dim={!live} /></Td>
      <Td><Meter value={m?.diskPercent ?? 0} dim={!live} /></Td>
      <Td className="text-right font-mono tabular-nums text-fg-muted">
        {live ? <>{fmtRate(m!.netRxBps)} <span className="text-fg-subtle">/</span> {fmtRate(m!.netTxBps)}</> : <span className="text-fg-subtle">—</span>}
      </Td>
      <Td>
        {!m || (!live && !traffic(m)) ? (
          <span className="text-fg-subtle">—</span>
        ) : qp === null ? (
          <span className="tabular-nums text-fg-muted">{fmtGiB(traffic(m))}</span>
        ) : (
          <div title={`${fmtGiB(traffic(m))} / ${m.trafficQuotaGB} GB`}><Meter value={qp} /></div>
        )}
      </Td>
      <Td className="text-right tabular-nums">
        {status === 'offline' ? <span className="text-danger">离线</span> : live ? <span className="text-fg-secondary">{Math.round(m!.latencyMs)}ms</span> : <span className="text-fg-subtle">—</span>}
      </Td>
      <Td><ExpiryLabel expiresAt={h.expiresAt} /></Td>
      <Td className="text-right tabular-nums text-fg-secondary">{h.cost ? money(h, monthly(h)) : <span className="text-fg-subtle">—</span>}</Td>
      <Td className="pr-6"><RowActions r={r} actions={actions} /></Td>
    </tr>
  );
}

function HostCard({ r, selected, onSelect, actions }: { r: Row; selected: boolean; onSelect: () => void; actions: Actions }) {
  const { h, m, status } = r;
  const live = !!m?.online;
  const qp = quotaPct(m);
  return (
    <div
      data-host-row={h.id}
      data-selected={selected}
      onClick={onSelect}
      onDoubleClick={() => actions.open(r)}
      className={cn(
        'group flex cursor-default flex-col rounded-lg border bg-surface transition-colors',
        selected ? 'border-border-strong bg-active' : 'border-border hover:border-border-strong',
      )}
    >
      <div className="flex items-start gap-2.5 px-4 pt-3.5">
        <StatusDot status={status} className="mt-1.5" />
        <div className="min-w-0 flex-1">
          <button onClick={(e) => (e.stopPropagation(), actions.open(r))} className="block truncate text-[13px] font-medium hover:underline">
            {h.name}
          </button>
          <div className="truncate font-mono text-[11px] text-fg-subtle">
            {h.username}@{h.host}
            {h.port !== 22 && `:${h.port}`}
          </div>
        </div>
        <ExpiryLabel expiresAt={h.expiresAt} />
      </div>

      <div className="mt-3 grid grid-cols-3 gap-3 px-4 text-[11px]">
        {(['CPU', '内存', '磁盘'] as const).map((label, i) => {
          const v = live ? [m!.cpuPercent, m!.memPercent, m!.diskPercent][i] : null;
          const tone = v === null ? 'normal' : loadTone(v);
          return (
            <div key={label}>
              <div className="text-fg-subtle">{label}</div>
              <div className={cn('text-base font-semibold tabular-nums', tone === 'danger' && 'text-danger', tone === 'warning' && 'text-warning', v === null && 'text-fg-subtle')}>
                {v === null ? '—' : `${Math.round(v)}%`}
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-active">
                {v !== null && (
                  <div
                    className={cn('h-full rounded-full', tone === 'danger' ? 'bg-danger' : tone === 'warning' ? 'bg-warning' : 'bg-fg-subtle')}
                    style={{ width: `${Math.max(2, v)}%` }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>

      {live && m!.history?.length > 1 && (
        <Sparkline className="mx-4 mt-3 h-8 w-auto" data={m!.history.map((p) => p.cpu)} tone={cpuTone(m!.cpuPercent)} />
      )}

      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 px-4 text-[11px]">
        <span className="text-fg-subtle">网络</span>
        <span className="text-right font-mono tabular-nums text-fg-muted">
          {live ? `↓${fmtRate(m!.netRxBps)} ↑${fmtRate(m!.netTxBps)}` : '—'}
        </span>
        <span className="text-fg-subtle">本月流量</span>
        <span className={cn('text-right tabular-nums text-fg-muted', qp !== null && qp >= 90 && 'text-warning')}>
          {m && (live || traffic(m)) ? `${fmtGiB(traffic(m))}${m.trafficQuotaGB ? ` / ${m.trafficQuotaGB} GB` : ''}` : '—'}
        </span>
        <span className="text-fg-subtle">位置</span>
        <span className="truncate text-right text-fg-muted">{[h.provider, h.region].filter(Boolean).join(' · ') || '—'}</span>
        <span className="text-fg-subtle">费用</span>
        <span className="text-right tabular-nums text-fg-muted">
          {h.cost ? `${CURRENCY_SYMBOLS[h.currency]}${h.cost} ${BILLING_LABELS_ZH[h.billingCycle]}` : '—'}
        </span>
      </div>

      <div className="mt-3 flex items-center border-t border-border px-2 py-1.5">
        <span className="px-2 text-[11px] text-fg-subtle">
          {status === 'offline' ? '离线' : live ? `${Math.round(m!.latencyMs)}ms` : statusLabel[status]}
        </span>
        <div className="ml-auto"><RowActions r={r} actions={actions} always /></div>
      </div>
    </div>
  );
}
