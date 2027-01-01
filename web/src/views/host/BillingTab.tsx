import * as React from 'react';
import { Download, ExternalLink, FileText, Image as ImageIcon, Loader2, Pencil, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { confirm } from '@/components/ui/confirm';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { Empty, ExpiryLabel, KV, Panel, Td, Th } from '@/components/ops';
import { Select } from '@/components/ui/select';
import { CURRENCIES, hostToInput } from '@/components/host-form/HostForm';
import { cn } from '@/lib/cn';
import { useApp } from '@/app/context';
import { api } from '../../api';
import type { BillingCycle, Currency, Host, Invoice } from '../../types';
import { BILLING_LABELS_ZH, CURRENCY_SYMBOLS, formatBytes, toMonthlyEquivalent } from '../../utils/format';

const CYCLE_MONTHS: Record<BillingCycle, number> = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12, biennial: 24, triennial: 36, onetime: 0 };

/** yyyy-mm-dd + n months, clamping to the last day (01-31 + 1 month → 02-28). */
function addMonths(date: string, n: number) {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(y, m - 1 + n + 1, 0).getDate();
  const t = new Date(y, m - 1 + n, Math.min(d, last));
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

const today = () => {
  const t = new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
};

const money = (amount: number, currency: string) =>
  `${CURRENCY_SYMBOLS[currency as Currency] ?? ''}${Number.isInteger(amount) ? amount : amount.toFixed(2)}`;

export function BillingTab({ host }: { host: Host }) {
  const { refreshHosts, go } = useApp();
  const sym = CURRENCY_SYMBOLS[host.currency] ?? '';
  const monthly = toMonthlyEquivalent(host.cost, host.billingCycle);
  const months = CYCLE_MONTHS[host.billingCycle];
  const [renewing, setRenewing] = React.useState(false);

  const renew = async () => {
    const next = addMonths(host.expiresAt, months);
    const ok = await confirm({
      title: '已续费，顺延一个周期？',
      description: `到期日将从 ${host.expiresAt} 改为 ${next}（${BILLING_LABELS_ZH[host.billingCycle]}）。`,
      confirmText: '顺延',
    });
    if (!ok) return;
    setRenewing(true);
    try {
      await api.updateHost(host.id, { ...hostToInput(host), expiresAt: next });
      await refreshHosts();
      toast.success('到期日已顺延', { description: `${host.name} → ${next}` });
    } catch (err: any) {
      toast.error(err?.message || '更新到期日失败');
    } finally {
      setRenewing(false);
    }
  };

  return (
    <div className="grid gap-4 p-6 lg:grid-cols-[320px_1fr]">
      <Panel
        title="计费"
        className="self-start"
        action={<Button size="sm" variant="ghost" className="-mr-2" onClick={() => go('host', { hostTab: 'settings' })}><Pencil /> 编辑</Button>}
      >
        <KV k="服务商">{[host.provider, host.region].filter(Boolean).join(' · ') || '—'}</KV>
        <KV k="价格">
          {host.cost ? (
            <span className="tabular-nums">{sym}{host.cost} <span className="text-fg-muted">/ {BILLING_LABELS_ZH[host.billingCycle]}</span></span>
          ) : '—'}
        </KV>
        <KV k="折合月均">
          {host.cost && host.billingCycle !== 'onetime' ? <span className="tabular-nums">{sym}{monthly.toFixed(2)}</span> : '—'}
        </KV>
        <KV k="购买日期"><span className="tabular-nums">{host.purchasedAt || '—'}</span></KV>
        <KV k="到期">
          {host.expiresAt ? (
            <span className="inline-flex items-center gap-2 tabular-nums">{host.expiresAt} <ExpiryLabel expiresAt={host.expiresAt} /></span>
          ) : '未设置'}
        </KV>
        {host.expiresAt && months > 0 && (
          <Button className="mt-3 w-full" size="sm" onClick={renew} loading={renewing}>已续费，顺延一个周期</Button>
        )}
      </Panel>
      <Invoices host={host} />
    </div>
  );
}

function Invoices({ host }: { host: Host }) {
  const [invoices, setInvoices] = React.useState<Invoice[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState('');
  const [seq, setSeq] = React.useState(0);
  const [formOpen, setFormOpen] = React.useState(false);

  React.useEffect(() => {
    let ignore = false;
    setLoading(true);
    api
      .listInvoices(host.id)
      .then((list) => {
        if (ignore) return;
        setInvoices(list || []);
        setLoadError('');
      })
      .catch((err) => !ignore && setLoadError(err?.message || '加载账单失败'))
      .finally(() => !ignore && setLoading(false));
    return () => {
      ignore = true;
    };
  }, [host.id, seq]);

  const remove = async (inv: Invoice) => {
    const ok = await confirm({
      title: `删除账单「${inv.title}」？`,
      description: `附件 ${inv.filename} 会从本地库中永久删除。`,
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.deleteInvoice(inv.id);
      setInvoices((prev) => prev.filter((i) => i.id !== inv.id));
      toast.success('已删除账单');
    } catch (err: any) {
      toast.error(err?.message || '删除失败');
    }
  };

  return (
    <Panel
      title={<>账单附件 {!loading && <span className="ml-1 tabular-nums text-fg-subtle">{invoices.length}</span>}</>}
      action={!formOpen && <Button size="sm" variant="ghost" className="-mr-2" onClick={() => setFormOpen(true)}><Upload /> 上传</Button>}
      bodyClassName="p-0"
    >
      {formOpen && (
        <UploadForm
          host={host}
          onCancel={() => setFormOpen(false)}
          onUploaded={() => {
            setFormOpen(false);
            setSeq((v) => v + 1);
          }}
        />
      )}
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-fg-muted"><Loader2 className="size-3.5 animate-spin" /> 加载中…</div>
      ) : loadError ? (
        <div className="p-4">
          <Callout tone="danger" title="无法加载账单">
            {loadError}
            <Button size="sm" variant="ghost" className="ml-2" onClick={() => setSeq((v) => v + 1)}>重试</Button>
          </Callout>
        </div>
      ) : !invoices.length ? (
        !formOpen && (
          <Empty icon={<FileText />} title="还没有账单附件">
            上传 PDF 或截图账单，方便核对续费与报销。
            <div className="mt-3"><Button size="sm" onClick={() => setFormOpen(true)}><Upload /> 上传账单</Button></div>
          </Empty>
        )
      ) : (
        <table className="w-full border-separate border-spacing-0">
          <thead>
            <tr><Th className="pl-4">标题</Th><Th>日期</Th><Th className="text-right">金额</Th><Th>文件</Th><Th className="pr-4" /></tr>
          </thead>
          <tbody>
            {invoices.map((inv) => {
              const Icon = inv.mimeType?.startsWith('image/') ? ImageIcon : FileText;
              return (
                <tr key={inv.id} className="group hover:bg-hover">
                  <Td className="max-w-0 pl-4">
                    <div className="flex min-w-0 items-center gap-2">
                      <Icon className="size-3.5 shrink-0 text-fg-subtle" />
                      <span className="truncate font-medium" title={inv.title}>{inv.title}</span>
                      {inv.notes && <span className="truncate text-fg-subtle" title={inv.notes}>· {inv.notes}</span>}
                    </div>
                  </Td>
                  <Td className="tabular-nums text-fg-muted">{inv.billedAt || '—'}</Td>
                  <Td className="text-right tabular-nums">
                    {inv.amount > 0 ? <>{money(inv.amount, inv.currency)} <span className="text-fg-subtle">{inv.currency}</span></> : <span className="text-fg-subtle">—</span>}
                  </Td>
                  <Td className="max-w-48 truncate font-mono text-fg-muted" title={inv.filename}>
                    {inv.filename} <span className="text-fg-subtle">· {formatBytes(inv.size)}</span>
                  </Td>
                  <Td className="pr-4 text-right">
                    <span className="opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                      <Button asChild size="sm" variant="ghost">
                        <a href={api.invoiceFileUrl(inv.id, false)} target="_blank" rel="noreferrer"><ExternalLink /> 预览</a>
                      </Button>
                      <Button asChild size="sm" variant="ghost">
                        <a href={api.invoiceFileUrl(inv.id, true)}><Download /> 下载</a>
                      </Button>
                      <Button size="icon" variant="danger-ghost" title="删除" aria-label="删除" onClick={() => remove(inv)}><Trash2 /></Button>
                    </span>
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function UploadForm({ host, onCancel, onUploaded }: { host: Host; onCancel: () => void; onUploaded: () => void }) {
  const [title, setTitle] = React.useState('');
  const [amount, setAmount] = React.useState(host.cost ? String(host.cost) : '');
  const [currency, setCurrency] = React.useState<Currency>(host.currency || 'USD');
  const [billedAt, setBilledAt] = React.useState(today);
  const [notes, setNotes] = React.useState('');
  const [file, setFile] = React.useState<File | null>(null);
  const [dragOver, setDragOver] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [error, setError] = React.useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return setError('请选择要上传的账单文件（PDF / 图片等）');
    setError('');
    setUploading(true);
    try {
      await api.uploadInvoice(host.id, { file, title: title.trim() || file.name, amount, currency, billedAt, notes });
      toast.success('账单已上传', { description: title.trim() || file.name });
      onUploaded();
    } catch (err: any) {
      setError(err?.message || '上传失败');
    } finally {
      setUploading(false);
    }
  };

  return (
    <form onSubmit={submit} className="grid gap-3 border-b border-border bg-muted/50 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="标题" hint="留空则使用文件名">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：2026-11 续费账单" />
        </Field>
        <div className="grid grid-cols-[1fr_6rem] gap-2">
          <Field label="金额">
            <Input type="number" step="0.01" min={0} className="tabular-nums" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
          </Field>
          <Field label="货币">
            <Select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="账单日期">
          <Input type="date" className="tabular-nums" value={billedAt} onChange={(e) => setBilledAt(e.target.value)} />
        </Field>
        <Field label="备注">
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="订单号 #123456" />
        </Field>
      </div>
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const f = e.dataTransfer.files?.[0];
          if (f) setFile(f);
        }}
        className={cn(
          'flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed px-3 py-3 text-xs transition-colors',
          dragOver ? 'border-border-strong bg-active text-fg' : 'border-border text-fg-muted hover:border-border-strong hover:text-fg',
        )}
      >
        <Upload className="size-3.5 shrink-0" />
        <span className="truncate">
          {file ? <><span className="font-mono text-fg">{file.name}</span> · {formatBytes(file.size)}</> : '拖拽或点击选择 PDF / 图片 / 账单文件'}
        </span>
        <input
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.html"
          className="hidden"
          onChange={(e) => setFile(e.target.files?.[0] || null)}
        />
      </label>
      {error && <Callout tone="danger">{error}</Callout>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={uploading}>取消</Button>
        <Button variant="primary" size="sm" type="submit" loading={uploading} disabled={!file}>
          {!uploading && <Upload />} 上传并保存
        </Button>
      </div>
    </form>
  );
}
