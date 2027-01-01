import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { confirm } from '@/components/ui/confirm';
import { toast } from '@/components/ui/toaster';
import { FormSection } from '@/components/host-form/FormSection';
import { HostForm, formToInput, hostToForm, validateHostForm, type HostFormValue } from '@/components/host-form/HostForm';
import { useApp } from '@/app/context';
import { api } from '../../api';
import type { Host } from '../../types';
import { KeyAccess } from './settings-key-access';
import { TailscaleSection } from './settings-tailscale';
import { AgentSection } from './settings-agent';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function SettingsTab({ host }: { host: Host }) {
  const { keys, refreshHosts, removeHostTabs, go } = useApp();
  const [value, setValue] = React.useState<HostFormValue>(() => hostToForm(host));
  const [base, setBase] = React.useState<HostFormValue>(() => hostToForm(host));
  const [errors, setErrors] = React.useState<ReturnType<typeof validateHostForm>>({});
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');
  const [deleting, setDeleting] = React.useState(false);

  // When the host changes underneath us (Tailscale sync, key switch, another tab), take the new value
  // for every field the user hasn't touched so a later save doesn't overwrite it with stale data.
  const baseRef = React.useRef(base);
  React.useEffect(() => {
    const next = hostToForm(host);
    const prev = baseRef.current;
    if (same(prev, next)) return;
    baseRef.current = next;
    setBase(next);
    setValue((cur) => {
      const merged = { ...cur } as Record<string, unknown>;
      for (const k of Object.keys(next) as (keyof HostFormValue)[]) {
        if (same(cur[k], prev[k])) merged[k] = next[k];
      }
      return merged as HostFormValue;
    });
  }, [host]);

  const dirty = !same(value, base);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs = validateHostForm(value);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setError('');
    setSaving(true);
    try {
      await api.updateHost(host.id, formToInput(value));
      await refreshHosts();
      // Secrets are write-only: clear them so the form is clean again after refresh.
      setValue((v) => ({ ...v, password: '', privateKey: '', passphrase: '' }));
      toast.success('已保存', { description: value.name.trim() });
    } catch (err: any) {
      setError(err?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    setValue(base);
    setErrors({});
    setError('');
  };

  const remove = async () => {
    const ok = await confirm({
      title: `删除主机 ${host.name}？`,
      description: `只删除本地记录（含凭证与账单附件），${host.host} 上的 tmux 会话和探针不会被结束，之后只能通过 SSH 手动管理。`,
      confirmText: '删除主机',
      destructive: true,
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await api.deleteHost(host.id);
      removeHostTabs(host.id);
      go('fleet');
      await refreshHosts();
      toast.success(`已删除 ${host.name}`);
    } catch (err: any) {
      toast.error(err?.message || '删除失败');
      setDeleting(false);
    }
  };

  return (
    <div className="mx-auto grid max-w-3xl gap-8 p-6">
      <form onSubmit={save} noValidate className="grid gap-8">
        <HostForm
          value={value}
          onChange={setValue}
          host={host}
          keys={keys}
          errors={errors}
          authExtra={<KeyAccess host={host} />}
        />
        <div className="sticky bottom-0 z-10 -mx-6 grid gap-3 border-t border-border bg-app px-6 py-3">
          {error && <Callout tone="danger" title="保存失败">{error}</Callout>}
          <div className="flex items-center justify-end gap-2">
            <span className="mr-auto text-xs text-fg-subtle">{dirty ? '有未保存的更改' : '所有更改已保存'}</span>
            <Button variant="ghost" onClick={reset} disabled={!dirty || saving}>撤销</Button>
            <Button variant="primary" type="submit" loading={saving} disabled={!dirty}>保存更改</Button>
          </div>
        </div>
      </form>

      <TailscaleSection host={host} />
      <AgentSection host={host} />

      <FormSection title="危险操作">
        <div className="flex items-center justify-between gap-4 rounded-lg border border-danger/30 px-4 py-3">
          <div className="min-w-0">
            <div className="text-[13px]">删除主机</div>
            <div className="text-[11px] text-fg-muted">只删除本地记录，主机上的 tmux 会话和探针不受影响。</div>
          </div>
          <Button variant="danger-ghost" className="border border-danger/30" onClick={remove} loading={deleting}>删除</Button>
        </div>
      </FormSection>
    </div>
  );
}
