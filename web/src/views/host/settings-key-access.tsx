import * as React from 'react';
import { CheckCircle2, KeyRound, SearchCheck, ShieldAlert, Syringe, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Field } from '@/components/ui/field';
import { toast } from '@/components/ui/toaster';
import { Badge } from '@/components/ops';
import { Checkbox } from '@/components/ui/checkbox';
import { Select } from '@/components/ui/select';
import { useApp } from '@/app/context';
import { api } from '../../api';
import type { Host, KeyCheckResult } from '../../types';

/** Check whether a vault key is authorized on the host, inject it, optionally switch the host to key auth. */
export function KeyAccess({ host }: { host: Host }) {
  const { keys, refreshHosts, go } = useApp();
  const [open, setOpen] = React.useState(false);
  const [keyId, setKeyId] = React.useState(host.keyId || keys[0]?.id || '');
  const [switchAuth, setSwitchAuth] = React.useState(true);
  const [busy, setBusy] = React.useState<'check' | 'inject' | null>(null);
  const [result, setResult] = React.useState<KeyCheckResult | null>(null);
  const [switched, setSwitched] = React.useState(false);
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    if (!keyId && keys[0]) setKeyId(keys[0].id);
  }, [keys, keyId]);

  const current = host.authType === 'key' ? keys.find((k) => k.id === host.keyId) : undefined;

  const check = async () => {
    setError('');
    setSwitched(false);
    setBusy('check');
    try {
      setResult(await api.checkHostKey(host.id, keyId));
    } catch (err: any) {
      setError(err?.message || '检测失败');
    } finally {
      setBusy(null);
    }
  };

  const inject = async () => {
    setError('');
    setSwitched(false);
    setBusy('inject');
    try {
      const res = await api.injectHostKey(host.id, keyId, switchAuth);
      setResult(res.result);
      setSwitched(res.switched);
      if (res.switched) {
        await refreshHosts();
        toast.success(`已切换为密钥「${res.result.keyName}」登录`);
      }
    } catch (err: any) {
      setError(err?.message || '自动注入失败');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-lg border border-border">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <KeyRound className="size-4 shrink-0 text-fg-subtle" />
          <div className="min-w-0">
            <div className="truncate text-[13px]">
              {host.authType === 'key'
                ? current ? `密钥 · ${current.name}` : host.keyId ? '密钥 · 已从密钥库移除' : '密钥 · 单独保存的私钥'
                : '密码登录'}
            </div>
            <div className="text-[11px] text-fg-muted">
              {host.authType === 'key' ? '检测公钥是否仍在 authorized_keys 中、免密登录是否可用' : '建议改用密钥：一键写入公钥并切换登录方式'}
            </div>
          </div>
        </div>
        {!open && (
          <Button size="sm" onClick={() => setOpen(true)}>
            {host.authType === 'key' ? '检测 / 更换密钥' : '注入密钥并切换'}
          </Button>
        )}
      </div>

      {open && (
        <div className="grid gap-3 border-t border-border px-4 py-3">
          {!keys.length ? (
            <Callout tone="neutral" title="密钥库为空">
              先在「密钥」页生成或导入一个密钥对，再回来注入。
              <Button size="sm" variant="ghost" className="ml-2" onClick={() => go('keys')}>前往密钥</Button>
            </Callout>
          ) : (
            <>
              <Field label="密钥库中的密钥">
                <Select
                  value={keyId}
                  disabled={!!busy}
                  onChange={(e) => {
                    setKeyId(e.target.value);
                    setResult(null);
                    setSwitched(false);
                  }}
                >
                  {keys.map((k) => (
                    <option key={k.id} value={k.id}>{k.name} ({k.algorithm} · {k.fingerprint.slice(0, 18)}…)</option>
                  ))}
                </Select>
              </Field>
              <Checkbox
                checked={switchAuth}
                onChange={(e) => setSwitchAuth(e.target.checked)}
                label="注入并验证成功后，把此主机的登录方式切换为该密钥"
              />

              {busy && (
                <p className="text-xs text-fg-muted">
                  {busy === 'check' ? '正在通过 SSH 检查 authorized_keys 并测试免密登录…' : '正在写入公钥并验证免密登录…'}
                </p>
              )}
              {error && <Callout tone="danger"><span className="break-words">{error}</span></Callout>}

              {result && (
                <div className="grid gap-1.5 rounded-md border border-border bg-muted px-3 py-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-fg-muted">远程 authorized_keys</span>
                    {result.inAuthorizedKeys ? (
                      <Badge tone="success"><CheckCircle2 /> 已写入公钥</Badge>
                    ) : (
                      <Badge tone="warning"><ShieldAlert /> 未检测到公钥</Badge>
                    )}
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-fg-muted">免密登录测试</span>
                    {result.authWorks ? (
                      <Badge tone="success"><CheckCircle2 /> 认证成功{result.latencyMs !== undefined && ` · ${result.latencyMs} ms`}</Badge>
                    ) : (
                      <Badge tone="danger"><XCircle /> 认证失败</Badge>
                    )}
                  </div>
                  {result.error && <p className="break-all font-mono text-[11px] text-danger">{result.error}</p>}
                  {switched && <p className="text-[11px] text-success">已将主机切换为使用「{result.keyName}」密钥登录。</p>}
                </div>
              )}

              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setOpen(false)} disabled={!!busy}>收起</Button>
                <Button size="sm" onClick={check} loading={busy === 'check'} disabled={!!busy || !keyId}>
                  {busy !== 'check' && <SearchCheck />} 检测密钥状态
                </Button>
                <Button size="sm" onClick={inject} loading={busy === 'inject'} disabled={!!busy || !keyId}>
                  {busy !== 'inject' && <Syringe />} 一键注入
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
