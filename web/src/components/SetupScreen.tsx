import React, { useState } from 'react';
import { ArrowRight, Globe, Lock, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';

interface SetupScreenProps {
  mode: 'setup' | 'unlock';
  version?: string;
  initialRemoteUrl?: string;
  onComplete: () => void;
}

export const SetupScreen: React.FC<SetupScreenProps> = ({ mode, version, initialRemoteUrl, onComplete }) => {
  const [sourceTab, setSourceTab] = useState<'local' | 'remote'>(initialRemoteUrl ? 'remote' : 'local');
  const [remoteUrl, setRemoteUrl] = useState(initialRemoteUrl || '');
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const isSetup = mode === 'setup';
  const isRemote = sourceTab === 'remote';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (isRemote) {
      if (!remoteUrl.trim()) return setError('请输入线上 VPSCoop 服务地址');
      if (!passphrase) return setError('请输入线上服务主密钥');
    } else if (isSetup) {
      if (passphrase.length < 4) return setError('主加密密钥长度至少需要 4 个字符');
      if (passphrase !== confirm) return setError('两次输入的密钥不一致');
    } else if (!passphrase) {
      return setError('请输入主密钥');
    }

    setSubmitting(true);
    try {
      if (isRemote) await api.authRemote(remoteUrl.trim(), passphrase);
      else if (isSetup) await api.authSetup(passphrase);
      else await api.authUnlock(passphrase);
      onComplete();
    } catch (err: any) {
      setError(err?.message || (isRemote ? '连接远程数据源失败' : isSetup ? '初始化失败' : '解锁失败'));
    } finally {
      setSubmitting(false);
    }
  };

  const switchTab = (t: 'local' | 'remote') => {
    setSourceTab(t);
    setError('');
  };

  const title = isRemote ? '连接线上数据源' : isSetup ? '欢迎使用 VPSCoop' : '解锁 VPSCoop';
  const subtitle = isRemote
    ? '线上仅作数据源，SSH 出口与 AI 助手都在本机运行'
    : isSetup
      ? '首次启动，设置主加密密钥（Master Key）'
      : '数据库已加密，输入主密钥解锁';

  return (
    <div className="flex min-h-screen w-screen items-center justify-center bg-app p-4 text-fg">
      <div className="w-full max-w-[360px]">
        <div className="mb-6 flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-md border border-border bg-surface">
            <Lock className="size-4 text-fg-muted" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[15px] font-semibold tracking-tight">{title}</h1>
            <p className="text-xs text-fg-muted">{subtitle}</p>
          </div>
        </div>

        <div className="rounded-lg border border-border bg-surface">
          <div role="tablist" className="grid grid-cols-2 border-b border-border text-xs">
            {(['local', 'remote'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={sourceTab === t}
                onClick={() => switchTab(t)}
                className={cn(
                  '-mb-px h-9 border-b-2 font-medium transition-colors',
                  sourceTab === t ? 'border-fg text-fg' : 'border-transparent text-fg-muted hover:text-fg',
                )}
              >
                {t === 'local' ? (isSetup ? '本地新建库' : '本地数据库') : '线上数据源'}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="grid gap-4 p-5">
            {error && <Callout tone="danger">{error}</Callout>}

            {isRemote && (
              <Field label="线上服务地址" required>
                <Input
                  type="url"
                  required
                  icon={<Globe />}
                  autoFocus={!initialRemoteUrl}
                  value={remoteUrl}
                  onChange={(e) => setRemoteUrl(e.target.value)}
                  placeholder="http://203.0.113.10:8090"
                  className="font-mono"
                />
              </Field>
            )}

            <Field
              label={isRemote ? '线上主密钥' : isSetup ? '设置主密钥' : '主密钥'}
              hint={isSetup && !isRemote ? '至少 4 个字符；同时用于解锁与 AES-256-GCM 加密数据库' : undefined}
              required
            >
              <Input
                type="password"
                required
                autoFocus={!isRemote || Boolean(initialRemoteUrl)}
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder={isSetup && !isRemote ? '至少 4 个字符' : 'Master Key'}
                autoComplete={isSetup && !isRemote ? 'new-password' : 'current-password'}
              />
            </Field>

            {isSetup && !isRemote && (
              <Field label="确认主密钥" required>
                <Input
                  type="password"
                  required
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="再次输入"
                  autoComplete="new-password"
                />
              </Field>
            )}

            <Button type="submit" variant="primary" className="w-full" loading={submitting}>
              {submitting
                ? isRemote ? '正在连接…' : isSetup ? '正在初始化…' : '正在解锁…'
                : isRemote ? '连接并进入' : isSetup ? '完成初始化' : '解锁'}
              {!submitting && <ArrowRight />}
            </Button>
          </form>
        </div>

        <p className="mt-4 flex gap-2 text-[11px] leading-relaxed text-fg-subtle">
          <ShieldCheck className="mt-px size-3.5 shrink-0" />
          <span>
            {isRemote ? (
              '主机与账单数据从线上服务同步；SSH/SCP 连接与 pi 助手直接从本机发起，可直连内网机器，流量不经公网中转。'
            ) : isSetup ? (
              <>跨设备迁移只需拷贝 <code className="font-mono">vpscoop.db</code>，在新设备上用同一主密钥即可解锁。</>
            ) : (
              <>主密钥只在内存中派生解密密钥，用于打开 <code className="font-mono">vpscoop.db</code>。</>
            )}
          </span>
        </p>
        {version && <p className="mt-3 font-mono text-[11px] text-fg-subtle">{version}</p>}
      </div>
    </div>
  );
};
