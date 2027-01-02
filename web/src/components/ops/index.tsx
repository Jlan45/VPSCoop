import * as React from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/lib/cn';
import { toast } from '@/components/ui/toaster';
import type { Host, HostMetrics } from '../../types';
import { getExpiryInfo } from '../../utils/format';
import { copyText } from '@/lib/clipboard';

export type Status = 'online' | 'warn' | 'offline' | 'unknown';

/** Thresholds that make a host "warn" in lists. Keep in sync with the alert defaults. */
export const WARN = { cpu: 90, mem: 90, disk: 85 } as const;

export function hostStatus(m?: HostMetrics): Status {
  if (!m) return 'unknown';
  if (!m.online) return 'offline';
  if (m.cpuPercent >= WARN.cpu || m.memPercent >= WARN.mem || m.diskPercent >= WARN.disk) return 'warn';
  return 'online';
}

export function isExpiring(h: Host) {
  const s = getExpiryInfo(h.expiresAt).status;
  return s === 'expired' || s === 'urgent' || s === 'soon';
}

/** Bytes/s → compact "4.2M" style (binary units, matches the rest of the app). */
export function fmtRate(bps: number) {
  if (!bps || bps < 1024) return `${Math.max(0, Math.round(bps || 0))}`;
  if (bps < 1024 * 1024) return `${Math.round(bps / 1024)}K`;
  const m = bps / (1024 * 1024);
  return `${m >= 10 ? Math.round(m) : m.toFixed(1)}M`;
}

export function fmtGiB(bytes: number) {
  const g = bytes / 1024 ** 3;
  return g >= 1024 ? `${(g / 1024).toFixed(1)} TB` : g >= 10 ? `${Math.round(g)} GB` : `${g.toFixed(1)} GB`;
}

export function fmtUptime(sec: number) {
  if (!sec) return '—';
  const d = Math.floor(sec / 86400);
  if (d > 0) return `${d} 天`;
  const h = Math.floor(sec / 3600);
  return h > 0 ? `${h} 小时` : `${Math.floor(sec / 60)} 分钟`;
}

/* ---------- platform ---------- */

export const isMac = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac');
/** Shortcut label: "⌘K" on macOS, "Ctrl+K" elsewhere. */
export const modKey = (k: string) => (isMac ? `⌘${k}` : `Ctrl+${k}`);

/* ---------- status ---------- */

export const statusLabel: Record<Status, string> = { online: '在线', warn: '告警', offline: '离线', unknown: '未监控' };

export function StatusDot({ status, className }: { status: Status; className?: string }) {
  return (
    <span
      title={statusLabel[status]}
      className={cn(
        'inline-block size-2 shrink-0 rounded-full',
        status === 'online' && 'bg-success',
        status === 'warn' && 'bg-warning',
        status === 'offline' && 'bg-danger',
        status === 'unknown' && 'bg-fg-subtle/50',
        className,
      )}
    />
  );
}

export function loadTone(p: number) {
  return p >= 90 ? 'danger' : p >= 75 ? 'warning' : 'normal';
}

/** Compact bar + number. Bar stays neutral until a threshold is crossed. */
export function Meter({ value, width = 'w-10', dim }: { value: number; width?: string; dim?: boolean }) {
  const tone = loadTone(value);
  if (dim) return <span className="text-fg-subtle">—</span>;
  return (
    <div className="flex items-center gap-2">
      <div className={cn('h-1 overflow-hidden rounded-full bg-active', width)}>
        <div
          className={cn(
            'h-full rounded-full',
            tone === 'danger' ? 'bg-danger' : tone === 'warning' ? 'bg-warning' : 'bg-fg-subtle',
          )}
          style={{ width: `${Math.max(2, value)}%` }}
        />
      </div>
      <span
        className={cn(
          'w-8 text-right tabular-nums',
          tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : 'text-fg-secondary',
        )}
      >
        {Math.round(value)}%
      </span>
    </div>
  );
}

export function Badge({
  children,
  tone = 'neutral',
  className,
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'outline';
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-[11px] font-medium whitespace-nowrap [&_svg]:size-3',
        tone === 'neutral' && 'bg-active text-fg-secondary',
        tone === 'outline' && 'border border-border text-fg-muted',
        tone === 'success' && 'bg-success/12 text-success',
        tone === 'warning' && 'bg-warning/12 text-warning',
        tone === 'danger' && 'bg-danger/12 text-danger',
        tone === 'info' && 'bg-info/12 text-info',
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-border bg-muted px-1 font-sans text-[10px] font-medium text-fg-subtle',
        className,
      )}
    >
      {children}
    </kbd>
  );
}

export function ExpiryLabel({ days, expiresAt }: { days?: number | null; expiresAt?: string }) {
  if (expiresAt !== undefined) days = getExpiryInfo(expiresAt).daysLeft;
  if (days === null || days === undefined) return <span className="text-xs text-fg-subtle">—</span>;
  if (days < 0) return <Badge tone="danger">已过期 {-days} 天</Badge>;
  if (days <= 7) return <Badge tone="danger">{days} 天</Badge>;
  if (days <= 30) return <Badge tone="warning">{days} 天</Badge>;
  return <span className="text-xs tabular-nums whitespace-nowrap text-fg-muted">{days} 天</span>;
}

export function Copyable({ text, className, children }: { text: string; className?: string; children?: React.ReactNode }) {
  const [done, setDone] = React.useState(false);
  return (
    <button
      type="button"
      onClick={async (e) => {
        e.stopPropagation();
        if (!(await copyText(text))) {
          toast.error('复制失败', { description: '浏览器拒绝访问剪贴板，请手动选择复制' });
          return;
        }
        setDone(true);
        toast.success('已复制', { description: text.length > 60 ? text.slice(0, 60) + '…' : text });
        setTimeout(() => setDone(false), 1200);
      }}
      className={cn(
        'group/copy inline-flex min-w-0 items-center gap-1.5 rounded text-left font-mono hover:text-fg',
        className,
      )}
    >
      <span className="truncate">{children ?? text}</span>
      {done ? (
        <Check className="size-3 shrink-0 text-success" />
      ) : (
        <Copy className="size-3 shrink-0 opacity-0 transition-opacity group-hover/copy:opacity-60" />
      )}
    </button>
  );
}

/* ---------- charts (dependency-free SVG) ---------- */

export function Sparkline({ data, className, tone }: { data: number[]; className?: string; tone?: 'warning' | 'danger' }) {
  if (data.length < 2) return <span className={cn('inline-block h-5 w-16', className)} />;
  const max = Math.max(...data, 1);
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * 100},${30 - (v / max) * 28}`).join(' ');
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className={cn('h-5 w-16', className)}>
      <polyline
        points={pts}
        fill="none"
        vectorEffect="non-scaling-stroke"
        strokeWidth={1.25}
        className={tone === 'danger' ? 'stroke-danger' : tone === 'warning' ? 'stroke-warning' : 'stroke-fg-subtle'}
      />
    </svg>
  );
}

export function AreaChart({
  series,
  max,
  unit,
  height = 112,
  threshold,
  ts,
  format,
}: {
  series: { data: number[]; className: string; fill?: string; label: string }[];
  max?: number;
  unit: string;
  height?: number;
  threshold?: number;
  /** Unix ms per point, for the hover label. */
  ts?: number[];
  /** Value formatter for hover + axis; defaults to number + unit. */
  format?: (v: number) => string;
}) {
  const fmt = format ?? ((v: number) => `${v.toFixed(v < 10 ? 1 : 0)}${unit}`);
  const top = max ?? Math.max(...series.flatMap((s) => s.data), 1) * 1.15;
  const n = series[0]?.data.length ?? 0;
  const x = (i: number) => (i / (n - 1)) * 100;
  const y = (v: number) => 100 - (v / top) * 100;
  const [hover, setHover] = React.useState<number | null>(null);
  const ref = React.useRef<HTMLDivElement>(null);

  if (!series[0] || series[0].data.length < 2) {
    return <div className="flex items-center justify-center text-xs text-fg-subtle" style={{ height }}>暂无数据</div>;
  }

  return (
    <div
      ref={ref}
      className="relative mt-4"
      style={{ height }}
      onMouseMove={(e) => {
        const r = ref.current!.getBoundingClientRect();
        setHover(Math.round(((e.clientX - r.left) / r.width) * (n - 1)));
      }}
      onMouseLeave={() => setHover(null)}
    >
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
        {[25, 50, 75].map((g) => (
          <line key={g} x1={0} x2={100} y1={g} y2={g} className="stroke-border" vectorEffect="non-scaling-stroke" strokeDasharray="2 3" />
        ))}
        {threshold !== undefined && (
          <line x1={0} x2={100} y1={y(threshold)} y2={y(threshold)} className="stroke-danger/50" vectorEffect="non-scaling-stroke" strokeDasharray="4 3" />
        )}
        {series.map((s) => {
          const line = s.data.map((v, i) => `${x(i)},${y(v)}`).join(' ');
          return (
            <g key={s.label}>
              {s.fill && <polygon points={`0,100 ${line} 100,100`} className={s.fill} />}
              <polyline points={line} fill="none" strokeWidth={1.5} vectorEffect="non-scaling-stroke" className={s.className} />
            </g>
          );
        })}
        {hover !== null && (
          <line x1={x(hover)} x2={x(hover)} y1={0} y2={100} className="stroke-border-strong" vectorEffect="non-scaling-stroke" />
        )}
      </svg>
      <div className="pointer-events-none absolute -top-4 right-0 text-[10px] tabular-nums text-fg-subtle">
        {fmt(top)}
      </div>
      {hover !== null && (
        <div
          className="pointer-events-none absolute top-1 z-10 rounded border border-border bg-elevated px-2 py-1 text-[11px] shadow-md"
          style={{ left: `${Math.min(78, Math.max(0, x(hover) - 10))}%` }}
        >
          {ts?.[hover] && <div className="text-fg-subtle tabular-nums">{new Date(ts[hover]).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</div>}
          {series.map((s) => (
            <div key={s.label} className="flex items-center gap-2 tabular-nums">
              <span className="text-fg-muted">{s.label}</span>
              <span className="ml-auto text-fg">{fmt(s.data[hover])}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}


/* ---------- layout ---------- */

export function Panel({
  title,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn('rounded-lg border border-border bg-surface', className)}>
      {title && (
        <header className="flex h-10 items-center justify-between border-b border-border px-4">
          <h3 className="text-xs font-medium text-fg-secondary">{title}</h3>
          {action}
        </header>
      )}
      <div className={cn('p-4', bodyClassName)}>{children}</div>
    </section>
  );
}

export function KV({ k, children }: { k: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-h-7 items-center justify-between gap-4 text-xs">
      <span className="shrink-0 text-fg-muted">{k}</span>
      <span className="min-w-0 truncate text-right text-fg">{children}</span>
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: React.ReactNode; count?: number }[];
}) {
  return (
    <div className="inline-flex h-7 items-center rounded-md border border-border bg-muted p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn(
            'inline-flex h-full items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors',
            value === o.value ? 'bg-elevated text-fg shadow-sm ring-1 ring-border' : 'text-fg-muted hover:text-fg',
          )}
        >
          {o.label}
          {o.count !== undefined && <span className="tabular-nums text-fg-subtle">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function PageHeader({
  title,
  meta,
  actions,
}: {
  title: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 px-6 pt-5 pb-4">
      <div className="min-w-0">
        <h1 className="text-lg font-semibold tracking-tight text-fg">{title}</h1>
        {meta && <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-muted">{meta}</div>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Th({ children, className, onClick, sorted }: { children?: React.ReactNode; className?: string; onClick?: () => void; sorted?: 'asc' | 'desc' | null }) {
  return (
    <th
      onClick={onClick}
      className={cn(
        'sticky top-0 z-10 h-8 border-b border-border bg-app px-2.5 text-left text-[11px] font-medium whitespace-nowrap text-fg-subtle',
        onClick && 'cursor-pointer select-none hover:text-fg',
        sorted && 'text-fg',
        className,
      )}
    >
      {children}
      {sorted && <span className="ml-1">{sorted === 'desc' ? '↓' : '↑'}</span>}
    </th>
  );
}

export function Td({ children, className, ...props }: React.ComponentProps<'td'>) {
  return (
    <td className={cn('h-11 border-b border-border px-2.5 text-xs whitespace-nowrap', className)} {...props}>
      {children}
    </td>
  );
}

export function Empty({ icon, title, children }: { icon?: React.ReactNode; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
      {icon && <div className="text-fg-subtle [&_svg]:size-5">{icon}</div>}
      <div className="text-sm font-medium text-fg">{title}</div>
      {children && <div className="max-w-sm text-xs text-fg-muted">{children}</div>}
    </div>
  );
}
