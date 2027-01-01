import * as React from 'react';
import { ArrowUpDown, Plus, Server, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Badge, Segmented } from '@/components/ops';
import type { AuthType, BillingCycle, Currency, Host, HostEndpoint, HostInput, SSHKey, TerminalMode } from '../../types';
import { BILLING_LABELS_ZH } from '../../utils/format';
import { FormSection } from './FormSection';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

export const PROVIDER_PRESETS = [
  'RackNerd', 'BandwagonHost', 'CloudCone', 'Hetzner', 'Vultr', 'DigitalOcean', 'Aliyun', 'Tencent Cloud', 'Oracle Cloud', 'DMIT',
];

export const CURRENCIES: Currency[] = ['USD', 'CNY', 'EUR', 'GBP', 'JPY'];
const CYCLES: BillingCycle[] = ['monthly', 'quarterly', 'semiannual', 'annual', 'biennial', 'triennial', 'onetime'];

/** HostInput plus the raw tags text, so typing separators doesn't fight the array. */
export type HostFormValue = Omit<HostInput, 'tags'> & { tagsText: string };

export function emptyHostForm(): HostFormValue {
  return {
    name: '', groupName: 'Default', provider: '', region: '', host: '', port: 22, endpoints: [], username: 'root',
    terminalMode: 'auto', authType: 'password', keyId: '', password: '', privateKey: '', passphrase: '',
    cost: 0, currency: 'USD', billingCycle: 'annual', expiresAt: '', purchasedAt: '', specs: '', tagsText: '', notes: '',
  };
}

export function hostToForm(host: Host | null): HostFormValue {
  if (!host) return emptyHostForm();
  return {
    name: host.name,
    groupName: host.groupName || 'Default',
    provider: host.provider,
    region: host.region,
    host: host.host,
    port: host.port || 22,
    endpoints: host.endpoints || [],
    username: host.username || 'root',
    terminalMode: host.terminalMode || 'auto',
    authType: host.authType || 'password',
    keyId: host.keyId || '',
    // Secrets are never sent back; empty means "keep the stored one".
    password: '',
    privateKey: '',
    passphrase: '',
    cost: host.cost || 0,
    currency: host.currency || 'USD',
    billingCycle: host.billingCycle || 'monthly',
    expiresAt: host.expiresAt || '',
    purchasedAt: host.purchasedAt || '',
    specs: host.specs || '',
    tagsText: (host.tags || []).join(', '),
    notes: host.notes || '',
  };
}

export function formToInput({ tagsText, ...rest }: HostFormValue): HostInput {
  const tags = tagsText.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean);
  return { ...rest, tags: Array.from(new Set(tags)) };
}

/** Full HostInput for an existing host, for edits made outside the form (e.g. renewing). */
export function hostToInput(host: Host): HostInput {
  return formToInput(hostToForm(host));
}

/** Returns a field → message map; empty when the form can be saved. */
export function validateHostForm(v: HostFormValue): Partial<Record<'name' | 'host' | 'endpoints', string>> {
  const e: Partial<Record<'name' | 'host' | 'endpoints', string>> = {};
  if (!v.name.trim()) e.name = '请填写主机名称';
  if (!v.host.trim()) e.host = '请填写主地址';
  if ((v.endpoints || []).some((ep) => !ep.host.trim())) e.endpoints = '备用通道的地址不能为空';
  return e;
}

interface HostFormProps {
  value: HostFormValue;
  onChange: (v: HostFormValue) => void;
  /** The host being edited, for "leave blank to keep" hints. Null when adding. */
  host: Host | null;
  keys: SSHKey[];
  errors?: ReturnType<typeof validateHostForm>;
  /** Extra content rendered at the end of the authentication section (key check/inject in settings). */
  authExtra?: React.ReactNode;
  /** Compact = dialog; sections still share the settings tab's look. */
  compact?: boolean;
}

export function HostForm({ value: v, onChange, host, keys, errors = {}, authExtra, compact }: HostFormProps) {
  const set = <K extends keyof HostFormValue>(k: K, val: HostFormValue[K]) => onChange({ ...v, [k]: val });
  const endpoints = v.endpoints || [];
  const setEndpoint = (idx: number, patch: Partial<HostEndpoint>) =>
    set('endpoints', endpoints.map((ep, i) => (i === idx ? { ...ep, ...patch } : ep)));
  const makePrimary = (idx: number) => {
    const ep = endpoints[idx];
    const demoted: HostEndpoint = { id: ep.id || crypto.randomUUID(), label: ep.label || '备用', host: v.host, port: v.port };
    onChange({ ...v, host: ep.host, port: ep.port, endpoints: endpoints.map((e, i) => (i === idx ? demoted : e)) });
  };
  const gap = compact ? 'gap-6' : 'gap-8';

  return (
    <div className={`grid ${gap}`}>
      <FormSection title="基本信息">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="名称" required error={errors.name}>
            <Input value={v.name} onChange={(e) => set('name', e.target.value)} placeholder="例如：LA-CN2-GIA-01" aria-invalid={!!errors.name} />
          </Field>
          <Field label="分组">
            <Input value={v.groupName} onChange={(e) => set('groupName', e.target.value)} placeholder="Production / Proxy / Lab" />
          </Field>
          <Field label="标签" hint="逗号或空格分隔" className="sm:col-span-2">
            <Input value={v.tagsText} onChange={(e) => set('tagsText', e.target.value)} placeholder="cn2, docker, backup" />
          </Field>
        </div>
      </FormSection>

      <FormSection
        title="连接"
        desc="SSH / SCP / 监控会在主地址与所有备用通道间自动竞速，优先使用上次成功的通道。"
      >
        <div className="overflow-hidden rounded-lg border border-border">
          <div className="grid grid-cols-[7rem_1fr_5rem_8.5rem] gap-2 border-b border-border bg-muted px-3 py-1.5 text-[11px] text-fg-subtle">
            <span>标签</span><span>IP / 域名</span><span>端口</span><span />
          </div>
          <div className="grid grid-cols-[7rem_1fr_5rem_8.5rem] items-center gap-2 border-b border-border px-3 py-2 last:border-b-0">
            <span className="flex items-center gap-1.5 text-xs text-fg-secondary"><Server className="size-3.5 text-fg-subtle" /> 主地址</span>
            <Input
              className="h-7 font-mono"
              value={v.host}
              onChange={(e) => set('host', e.target.value)}
              placeholder="192.0.2.10 或 vps.example.com"
              aria-label="主地址"
              aria-invalid={!!errors.host}
            />
            <Input className="h-7 font-mono tabular-nums" type="number" min={1} max={65535} value={v.port} onChange={(e) => set('port', Number(e.target.value) || 22)} aria-label="端口" />
            <span className="flex justify-end"><Badge tone="outline">主通道</Badge></span>
          </div>
          {endpoints.map((ep, idx) => (
            <div key={ep.id || idx} className="grid grid-cols-[7rem_1fr_5rem_8.5rem] items-center gap-2 border-b border-border px-3 py-2 last:border-b-0">
              <Input className="h-7" value={ep.label} onChange={(e) => setEndpoint(idx, { label: e.target.value })} placeholder="IPv6 / 中转" aria-label="通道标签" />
              <Input className="h-7 font-mono" value={ep.host} onChange={(e) => setEndpoint(idx, { host: e.target.value })} placeholder="IP / 域名" aria-label="通道地址" />
              <Input className="h-7 font-mono tabular-nums" type="number" min={1} max={65535} value={ep.port} onChange={(e) => setEndpoint(idx, { port: Number(e.target.value) || 22 })} aria-label="通道端口" />
              <span className="flex items-center justify-end gap-0.5">
                <Button size="sm" variant="ghost" onClick={() => makePrimary(idx)} disabled={!ep.host.trim()} title="与当前主地址互换"><ArrowUpDown /> 设为主</Button>
                <Button size="icon" variant="danger-ghost" onClick={() => set('endpoints', endpoints.filter((_, i) => i !== idx))} title="移除通道" aria-label="移除通道"><Trash2 /></Button>
              </span>
            </div>
          ))}
          <button
            type="button"
            onClick={() => set('endpoints', [...endpoints, { id: crypto.randomUUID(), label: '', host: '', port: 22 }])}
            className="flex w-full items-center gap-2 px-3 py-2 text-xs text-fg-muted hover:bg-hover hover:text-fg"
          >
            <Plus className="size-3.5" /> 添加备用通道（IPv6、中转、DDNS、内网）
          </button>
        </div>
        {(errors.host || errors.endpoints) && <p className="text-xs text-danger">{errors.host || errors.endpoints}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="用户名">
            <Input value={v.username} onChange={(e) => set('username', e.target.value)} placeholder="root" className="font-mono" />
          </Field>
          <Field label="新建终端模式" hint="tmux 会话在断开 SSH 或锁定面板后仍在远端运行。只影响新终端。">
            <Select value={v.terminalMode} onChange={(e) => set('terminalMode', e.target.value as TerminalMode)}>
              <option value="auto">自动 · 优先 tmux，不可用时用普通 Shell</option>
              <option value="tmux">仅 tmux · 需要主机已安装 tmux</option>
              <option value="shell">普通 Shell · 不使用 tmux</option>
            </Select>
          </Field>
        </div>
      </FormSection>

      <FormSection title="认证">
        <div className="flex items-center gap-3">
          <Segmented<AuthType>
            value={v.authType}
            onChange={(t) => set('authType', t)}
            options={[{ value: 'password', label: '密码' }, { value: 'key', label: 'SSH 私钥' }]}
          />
        </div>
        {v.authType === 'password' ? (
          <Field label="SSH 密码" hint={host?.hasPassword ? '留空则保留当前已加密保存的密码' : undefined}>
            <Input
              type="password"
              autoComplete="new-password"
              value={v.password}
              onChange={(e) => set('password', e.target.value)}
              placeholder={host?.hasPassword ? '••••••••••••' : '输入 SSH 登录密码'}
            />
          </Field>
        ) : (
          <div className="grid gap-4">
            <Field label="密钥库中的密钥" hint={keys.length ? undefined : '密钥库为空：可在「密钥」页生成或导入，或直接在下方粘贴私钥。'}>
              <Select value={v.keyId || ''} onChange={(e) => set('keyId', e.target.value)}>
                <option value="">不使用密钥库 · 手动粘贴私钥</option>
                {keys.map((k) => (
                  <option key={k.id} value={k.id}>{k.name} ({k.algorithm} · {k.fingerprint.slice(0, 18)}…)</option>
                ))}
              </Select>
            </Field>
            {!v.keyId && (
              <>
                <Field label="私钥内容（PEM / OpenSSH）" hint={host?.hasPrivateKey ? '留空则保留当前私钥' : undefined}>
                  <Textarea
                    rows={4}
                    className="font-mono text-xs"
                    value={v.privateKey}
                    onChange={(e) => set('privateKey', e.target.value)}
                    placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                    spellCheck={false}
                  />
                </Field>
                <Field label="私钥密码（可选）">
                  <Input type="password" autoComplete="new-password" value={v.passphrase} onChange={(e) => set('passphrase', e.target.value)} placeholder="私钥设置了 passphrase 时填写" />
                </Field>
              </>
            )}
          </div>
        )}
        {authExtra}
      </FormSection>

      <FormSection title="服务商与计费">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="服务商">
            <Input list="host-form-provider-presets" value={v.provider} onChange={(e) => set('provider', e.target.value)} placeholder="RackNerd / Hetzner" />
          </Field>
          <Field label="机房 / 地区" className="sm:col-span-2">
            <Input value={v.region} onChange={(e) => set('region', e.target.value)} placeholder="Los Angeles DC02 / Tokyo" />
          </Field>
          <Field label="价格">
            <Input type="number" step="0.01" min={0} className="tabular-nums" value={v.cost} onChange={(e) => set('cost', parseFloat(e.target.value) || 0)} />
          </Field>
          <Field label="货币">
            <Select value={v.currency} onChange={(e) => set('currency', e.target.value as Currency)}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
          <Field label="计费周期">
            <Select value={v.billingCycle} onChange={(e) => set('billingCycle', e.target.value as BillingCycle)}>
              {CYCLES.map((c) => <option key={c} value={c}>{BILLING_LABELS_ZH[c]}</option>)}
            </Select>
          </Field>
          <Field label="到期日">
            <Input type="date" className="tabular-nums" value={v.expiresAt} onChange={(e) => set('expiresAt', e.target.value)} />
          </Field>
          <Field label="购买日期">
            <Input type="date" className="tabular-nums" value={v.purchasedAt} onChange={(e) => set('purchasedAt', e.target.value)} />
          </Field>
        </div>
        <datalist id="host-form-provider-presets">
          {PROVIDER_PRESETS.map((p) => <option key={p} value={p} />)}
        </datalist>
      </FormSection>

      <FormSection title="配置与备注">
        <div className="grid gap-4">
          <Field label="硬件配置">
            <Input value={v.specs} onChange={(e) => set('specs', e.target.value)} placeholder="2 vCPU · 2GB RAM · 40GB SSD" />
          </Field>
          <Field label="备注">
            <Textarea rows={compact ? 2 : 3} value={v.notes} onChange={(e) => set('notes', e.target.value)} placeholder="面板地址、续费优惠码、用途说明…" />
          </Field>
        </div>
      </FormSection>
    </div>
  );
}
