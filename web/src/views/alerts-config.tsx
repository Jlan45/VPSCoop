import * as React from 'react';
import { Send } from 'lucide-react';
import { api } from '../api';
import type { AlertConfig, Host } from '../types';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/cn';

export const DEFAULT_ALERT_CFG: AlertConfig = {
  enabled: false,
  offlineEnabled: true,
  cpuThreshold: 90,
  memThreshold: 90,
  diskThreshold: 90,
  trafficWarnPercent: 80,
  cooldownMinutes: 15,
  telegramBotToken: '',
  telegramChatId: '',
  webhookUrl: '',
  hostTrafficQuotasGB: {},
};

export function normalizeAlertCfg(c: Partial<AlertConfig>): AlertConfig {
  return { ...DEFAULT_ALERT_CFG, ...c, hostTrafficQuotasGB: c.hostTrafficQuotasGB || {} };
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
        checked ? 'border-transparent bg-primary' : 'border-border bg-active',
      )}
    >
      <span className={cn('inline-block size-3 rounded-full transition-transform', checked ? 'translate-x-[15px] bg-primary-fg' : 'translate-x-[2px] bg-fg-subtle')} />
    </button>
  );
}

function SwitchRow({ title, desc, checked, onChange }: { title: string; desc: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-md border border-border bg-muted px-3 py-2.5">
      <div className="min-w-0">
        <div className="text-[13px] font-medium">{title}</div>
        <div className="text-xs text-fg-muted">{desc}</div>
      </div>
      <Switch checked={checked} onChange={onChange} label={title} />
    </div>
  );
}

function NumField({ label, value, onChange, min, max, suffix }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; suffix: string }) {
  return (
    <Field label={label}>
      <div className="relative">
        <Input type="number" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="pr-10 font-mono tabular-nums" />
        <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-fg-subtle">{suffix}</span>
      </div>
    </Field>
  );
}

/** Full alert + monthly-quota config form; loads fresh config every time it opens. */
export function AlertConfigDialog({
  open,
  onOpenChange,
  hosts,
  alertsSupported,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  hosts: Host[];
  alertsSupported: boolean;
  onSaved: (c: AlertConfig) => void;
}) {
  const [cfg, setCfg] = React.useState<AlertConfig>(DEFAULT_ALERT_CFG);
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [testing, setTesting] = React.useState(false);
  const [err, setErr] = React.useState('');

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setErr('');
    api
      .getAlertConfig()
      .then((c) => !cancelled && setCfg(normalizeAlertCfg(c)))
      .catch(() => !cancelled && setCfg(DEFAULT_ALERT_CFG))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [open]);

  const set = <K extends keyof AlertConfig>(k: K, v: AlertConfig[K]) => setCfg((c) => ({ ...c, [k]: v }));

  const save = async () => {
    setSaving(true);
    setErr('');
    try {
      await api.saveAlertConfig(cfg);
      toast.success('已保存告警与月流量配额配置');
      onSaved(cfg);
      onOpenChange(false);
    } catch (e: any) {
      setErr(e?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setErr('');
    try {
      await api.testAlertConfig(cfg);
      toast.success('测试通知已发送', { description: '请检查 Telegram / Webhook' });
    } catch (e: any) {
      setErr(e?.message || '发送测试通知失败');
    } finally {
      setTesting(false);
    }
  };

  const quotaCount = Object.keys(cfg.hostTrafficQuotasGB).length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>监控告警与月流量配额</DialogTitle>
          <DialogDescription>触发离线或资源阈值时推送到 Telegram / Webhook。</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="rules" className="flex min-h-0 flex-1 flex-col">
          <TabsList className="px-5">
            <TabsTrigger value="rules">阈值与通知渠道</TabsTrigger>
            <TabsTrigger value="quotas">主机月流量配额{quotaCount ? ` · ${quotaCount}` : ''}</TabsTrigger>
          </TabsList>
          <DialogBody className="grid content-start gap-4">
            {!alertsSupported && (
              <Callout tone="warning">
                当前为桌面端纯本地模式：24×7 后台离线告警、历史曲线与月流量累计需要连接常驻 VPSCoop 服务端后自动生效。你仍可提前编辑配置。
              </Callout>
            )}
            {err && <Callout tone="danger">{err}</Callout>}
            {loading ? (
              <div className="py-10 text-center text-xs text-fg-subtle">加载配置…</div>
            ) : (
              <>
                <TabsContent value="rules" className="grid gap-4">
                  <SwitchRow title="启用自动告警推送" desc="触发离线或资源阈值时自动推送 Telegram / Webhook" checked={cfg.enabled} onChange={(v) => set('enabled', v)} />
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <NumField label="CPU 告警阈值" value={cfg.cpuThreshold} onChange={(v) => set('cpuThreshold', v)} min={0} max={100} suffix="%" />
                    <NumField label="内存告警阈值" value={cfg.memThreshold} onChange={(v) => set('memThreshold', v)} min={0} max={100} suffix="%" />
                    <NumField label="磁盘告警阈值" value={cfg.diskThreshold} onChange={(v) => set('diskThreshold', v)} min={0} max={100} suffix="%" />
                    <NumField label="月流量预警" value={cfg.trafficWarnPercent} onChange={(v) => set('trafficWarnPercent', v)} min={0} max={100} suffix="%" />
                    <NumField label="重复告警冷却" value={cfg.cooldownMinutes} onChange={(v) => set('cooldownMinutes', v)} min={1} max={1440} suffix="分钟" />
                  </div>
                  <SwitchRow title="离线告警" desc="主机从在线变为离线时立即推送" checked={cfg.offlineEnabled} onChange={(v) => set('offlineEnabled', v)} />

                  <div className="grid gap-3 border-t border-border pt-4">
                    <div className="text-xs font-medium text-fg-secondary">Telegram Bot</div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Bot Token">
                        <Input value={cfg.telegramBotToken} onChange={(e) => set('telegramBotToken', e.target.value)} placeholder="123456:ABC…" className="font-mono" autoComplete="off" />
                      </Field>
                      <Field label="Chat ID">
                        <Input value={cfg.telegramChatId} onChange={(e) => set('telegramChatId', e.target.value)} placeholder="如 123456789" className="font-mono" />
                      </Field>
                    </div>
                    <Field label="Webhook URL" hint="告警以 JSON POST 发送到该地址">
                      <Input value={cfg.webhookUrl} onChange={(e) => set('webhookUrl', e.target.value)} placeholder="https://hooks.example.com/…" className="font-mono" />
                    </Field>
                  </div>
                </TabsContent>

                <TabsContent value="quotas" className="grid gap-3">
                  <p className="text-xs text-fg-muted">
                    为每台主机设置月流量配额（GB，留空或 0 表示不限制）。超过预警比例（当前 {cfg.trafficWarnPercent}%）会在监控中高亮并触发告警。
                  </p>
                  {hosts.length ? (
                    <div className="overflow-hidden rounded-md border border-border">
                      {hosts.map((h) => (
                        <div key={h.id} className="flex items-center justify-between gap-3 border-b border-border px-3 py-2 last:border-b-0">
                          <div className="min-w-0">
                            <div className="truncate text-[13px] font-medium" title={h.name}>{h.name}</div>
                            <div className="truncate font-mono text-[11px] text-fg-subtle">{h.host}</div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <Input
                              type="number"
                              min={0}
                              step={50}
                              placeholder="不限"
                              aria-label={`${h.name} 月流量配额`}
                              value={cfg.hostTrafficQuotasGB[h.id] || ''}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                const next = { ...cfg.hostTrafficQuotasGB };
                                if (!val || val <= 0) delete next[h.id];
                                else next[h.id] = val;
                                set('hostTrafficQuotasGB', next);
                              }}
                              className="h-7 w-24 text-right font-mono tabular-nums"
                            />
                            <span className="text-xs text-fg-subtle">GB</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="py-8 text-center text-xs text-fg-subtle">还没有主机</div>
                  )}
                </TabsContent>
              </>
            )}
          </DialogBody>
        </Tabs>
        <DialogFooter className="justify-between">
          <Button loading={testing} disabled={loading} onClick={test}>{!testing && <Send />} 发送测试通知</Button>
          <div className="flex gap-2">
            <Button onClick={() => onOpenChange(false)}>取消</Button>
            <Button variant="primary" loading={saving} disabled={loading} onClick={save}>保存配置</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
