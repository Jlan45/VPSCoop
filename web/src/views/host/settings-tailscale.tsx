import * as React from 'react';
import { SearchCheck, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { confirm } from '@/components/ui/confirm';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { Badge, KV } from '@/components/ops';
import { Checkbox } from '@/components/ui/checkbox';
import { FormSection } from '@/components/host-form/FormSection';
import { useApp } from '@/app/context';
import { api } from '../../api';
import type { Host, TailscaleStatus } from '../../types';

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'vpscoop-node';

export function TailscaleSection({ host }: { host: Host }) {
  const { refreshHosts } = useApp();
  const [hasSavedKey, setHasSavedKey] = React.useState(false);
  const [authKey, setAuthKey] = React.useState('');
  const [remember, setRemember] = React.useState(true);
  const [hostname, setHostname] = React.useState(() => slug(host.name));
  const [enableSSH, setEnableSSH] = React.useState(false);
  const [busy, setBusy] = React.useState<'check' | 'inject' | 'save' | null>(null);
  const [status, setStatus] = React.useState<TailscaleStatus | null>(null);
  const [synced, setSynced] = React.useState(false);
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    api.getTailscaleSetting().then((r) => setHasSavedKey(r.hasAuthKey)).catch(() => setHasSavedKey(false));
  }, []);

  const tsEndpoint = host.endpoints?.find((ep) => ep.label.toLowerCase() === 'tailscale');

  const saveKey = async () => {
    if (!authKey.trim()) {
      const ok = await confirm({ title: '清除默认 Auth Key？', description: '之后为任何主机安装 Tailscale 时都需要重新填写 Auth Key。', confirmText: '清除', destructive: true });
      if (!ok) return;
    }
    setError('');
    setBusy('save');
    try {
      await api.saveTailscaleSetting(authKey.trim());
      setHasSavedKey(!!authKey.trim());
      setAuthKey('');
      toast.success(authKey.trim() ? '已加密保存默认 Auth Key' : '已清除默认 Auth Key');
    } catch (err: any) {
      setError(err?.message || '保存 Auth Key 失败');
    } finally {
      setBusy(null);
    }
  };

  const check = async () => {
    setError('');
    setSynced(false);
    setBusy('check');
    try {
      const res = await api.checkTailscale(host.id);
      setStatus(res.status);
      setSynced(res.synced);
      if (res.synced) await refreshHosts();
    } catch (err: any) {
      setError(err?.message || '检测 Tailscale 失败');
    } finally {
      setBusy(null);
    }
  };

  const inject = async () => {
    if (!authKey.trim() && !hasSavedKey) return setError('请输入 Tailscale Auth Key（tskey-auth-…）');
    setError('');
    setSynced(false);
    setBusy('inject');
    try {
      const res = await api.injectTailscale(host.id, { authKey: authKey.trim(), saveAuthKey: remember, hostname: hostname.trim(), enableSSH });
      setStatus(res.status);
      setSynced(res.synced);
      if (remember && authKey.trim()) setHasSavedKey(true);
      if (res.synced) await refreshHosts();
      toast.success('已加入 Tailnet', { description: res.status.tailscaleIp || undefined });
    } catch (err: any) {
      setError(err?.message || 'Tailscale 安装或组网失败');
    } finally {
      setBusy(null);
    }
  };

  return (
    <FormSection
      title="Tailscale"
      desc="在主机上安装 Tailscale 并加入 tailnet，拿到的 100.x 地址会自动添加为「Tailscale」备用通道。"
      action={tsEndpoint ? <Badge tone="success">通道 <span className="font-mono">{tsEndpoint.host}</span></Badge> : undefined}
    >
      <div className="grid gap-4 rounded-lg border border-border p-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Auth Key"
            hint={hasSavedKey ? '已保存默认 Auth Key，留空直接使用' : '在 Tailscale 控制台 Settings → Keys 生成'}
            className="sm:col-span-2"
          >
            <div className="flex gap-2">
              <Input
                type="password"
                autoComplete="off"
                className="font-mono"
                value={authKey}
                onChange={(e) => setAuthKey(e.target.value)}
                placeholder={hasSavedKey ? '••••••••••••（留空使用已保存的 Auth Key）' : 'tskey-auth-…'}
              />
              <Button
                size="md"
                variant="ghost"
                onClick={saveKey}
                loading={busy === 'save'}
                disabled={!!busy || (!authKey.trim() && !hasSavedKey)}
                title={authKey.trim() ? '加密保存为所有主机的默认 Auth Key' : '清除已保存的默认 Auth Key'}
              >
                {authKey.trim() || !hasSavedKey ? '保存为默认' : '清除默认'}
              </Button>
            </div>
          </Field>
          <Field label="节点名称（--hostname）">
            <Input className="font-mono" value={hostname} onChange={(e) => setHostname(e.target.value)} placeholder="la-cn2-node" />
          </Field>
          <div className="flex flex-col justify-end gap-2 pb-1">
            <Checkbox checked={remember} onChange={(e) => setRemember(e.target.checked)} label="安装时加密记住此 Auth Key" />
            <Checkbox checked={enableSSH} onChange={(e) => setEnableSSH(e.target.checked)} label="同时开启 Tailscale SSH（--ssh）" />
          </div>
        </div>

        {busy === 'inject' && <p className="text-xs text-fg-muted">正在通过 SSH 安装 Tailscale 并加入 tailnet，首次安装可能需要一两分钟…</p>}
        {busy === 'check' && <p className="text-xs text-fg-muted">正在通过 SSH 检测 Tailscale 状态…</p>}
        {error && <Callout tone="danger"><span className="break-words">{error}</span></Callout>}

        {status && (
          <div className="rounded-md border border-border bg-muted px-3 py-1.5">
            <KV k="安装状态">{status.installed ? <Badge tone="success">已安装</Badge> : <Badge tone="warning">未安装</Badge>}</KV>
            <KV k="运行">{status.running ? <Badge tone="success">运行中</Badge> : <Badge>未运行</Badge>}</KV>
            <KV k="Tailscale IPv4"><span className="font-mono">{status.tailscaleIp || '未分配 / 未连接'}</span></KV>
            {status.hostname && <KV k="节点名称"><span className="font-mono">{status.hostname}</span></KV>}
            {synced && <p className="py-1 text-[11px] text-success">已把 {status.tailscaleIp} 添加为该主机的「Tailscale」备用通道。</p>}
            {status.output && <pre className="mt-1 mb-1.5 max-h-36 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-fg-muted">{status.output}</pre>}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button size="sm" onClick={check} loading={busy === 'check'} disabled={!!busy}>
            {busy !== 'check' && <SearchCheck />} 检测并同步 IP
          </Button>
          <Button size="sm" onClick={inject} loading={busy === 'inject'} disabled={!!busy}>
            {busy !== 'inject' && <Zap />} 一键安装并加入 Tailnet
          </Button>
        </div>
      </div>
    </FormSection>
  );
}
