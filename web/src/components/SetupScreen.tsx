import React, { useState } from 'react';
import { ShieldCheck, Lock, Sparkles, ArrowRight, KeyRound, Cloud, Globe } from 'lucide-react';
import { api } from '../api';

interface SetupScreenProps {
  mode: 'setup' | 'unlock';
  version?: string;
  initialRemoteUrl?: string;
  onComplete: () => void;
}

export const SetupScreen: React.FC<SetupScreenProps> = ({
  mode,
  version,
  initialRemoteUrl,
  onComplete,
}) => {
  const [sourceTab, setSourceTab] = useState<'local' | 'remote'>(
    initialRemoteUrl ? 'remote' : 'local'
  );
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
      if (!remoteUrl.trim()) {
        setError('请输入线上 VPSCoop 服务地址');
        return;
      }
      if (!passphrase) {
        setError('请输入线上服务主密钥');
        return;
      }
    } else if (isSetup) {
      if (passphrase.length < 4) {
        setError('主加密密钥长度至少需要 4 个字符');
        return;
      }
      if (passphrase !== confirm) {
        setError('两次输入的密钥不一致');
        return;
      }
    } else if (!passphrase) {
      setError('请输入主密钥');
      return;
    }

    setSubmitting(true);
    try {
      if (isRemote) {
        await api.authRemote(remoteUrl.trim(), passphrase);
      } else if (isSetup) {
        await api.authSetup(passphrase);
      } else {
        await api.authUnlock(passphrase);
      }
      onComplete();
    } catch (err: any) {
      setError(err?.message || (isRemote ? '连接远程数据源失败' : isSetup ? '初始化失败' : '解锁失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen w-screen items-center justify-center bg-[#09090b] p-4 text-zinc-100">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-white/[0.1] bg-[#111114] shadow-2xl">
        <div className="border-b border-white/[0.08] px-6 py-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400/20 to-sky-500/20 ring-1 ring-emerald-500/30">
            {isRemote ? (
              <Cloud className="h-6 w-6 text-sky-400" />
            ) : isSetup ? (
              <Sparkles className="h-6 w-6 text-emerald-400" />
            ) : (
              <KeyRound className="h-6 w-6 text-emerald-400" />
            )}
          </div>
          <h1 className="text-lg font-semibold tracking-tight text-zinc-100">
            {isRemote ? '连接线上数据源' : isSetup ? '欢迎使用 VPSCoop' : '解锁 VPSCoop'}
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            {isRemote
              ? '线上仅作数据源 · SSH 出口与 AI 助理全部在本地运行'
              : isSetup
                ? '首次启动 · 设置主加密密钥（Master Key）'
                : '数据库已加密保护 · 请输入主密钥解锁面板'}
          </p>
          {version && (
            <span className="mt-2 inline-block rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 font-mono text-[10px] text-zinc-400">
              {version}
            </span>
          )}
        </div>

        <div className="border-b border-white/[0.08] bg-[#0b0b0e] px-6 pt-3 pb-3">
          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/[0.08] bg-zinc-900/70 p-1">
            <button
              type="button"
              onClick={() => {
                setSourceTab('local');
                setError('');
              }}
              className={`rounded-lg py-1.5 text-xs font-medium transition ${
                !isRemote
                  ? 'bg-white/[0.08] text-zinc-100 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {isSetup ? '本地新建库' : '本地数据库'}
            </button>
            <button
              type="button"
              onClick={() => {
                setSourceTab('remote');
                setError('');
              }}
              className={`rounded-lg py-1.5 text-xs font-medium transition ${
                isRemote
                  ? 'bg-sky-500/20 text-sky-300 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              连接线上数据源
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <div className="flex items-start gap-2.5 rounded-xl border border-white/[0.08] bg-[#0b0b0e] p-3.5 text-[11px] leading-relaxed text-zinc-400">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              {isRemote ? (
                <>
                  本地端通过主密钥从线上服务同步主机与账单数据，但{' '}
                  <strong className="text-zinc-200">SSH/SCP 连接与 pi 助理</strong>{' '}
                  均直接从本机发起，可直连内网机器且不经公网中转流量。
                </>
              ) : isSetup ? (
                <>
                  主密钥同时用于<strong className="text-zinc-200">解锁面板</strong>与{' '}
                  <strong className="text-zinc-200">AES-256-GCM 加密数据库</strong>。跨设备迁移时只需拷贝{' '}
                  <code className="text-zinc-200">vpscoop.db</code>，在新设备上用同一主密钥即可直接解锁。
                </>
              ) : (
                <>
                  输入你的主密钥以在内存中派生解密密钥并打开{' '}
                  <code className="text-zinc-200">vpscoop.db</code>。
                </>
              )}
            </span>
          </div>

          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
              {error}
            </div>
          )}

          {isRemote && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                线上服务地址 *
              </label>
              <div className="relative">
                <Globe className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <input
                  type="url"
                  required
                  value={remoteUrl}
                  onChange={(e) => setRemoteUrl(e.target.value)}
                  placeholder="例如 http://101.201.115.176:8090"
                  className="w-full rounded-xl border border-white/[0.08] bg-zinc-900/80 py-2.5 pl-9 pr-3 text-sm text-zinc-100 placeholder-zinc-500 outline-none transition focus:border-sky-500/60 focus:ring-2 focus:ring-sky-500/15"
                />
              </div>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-400">
              {isRemote ? '线上主密钥 (Master Key) *' : isSetup ? '设置主密钥 *' : '主密钥 (Master Key) *'}
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                type="password"
                required
                autoFocus={!isRemote || Boolean(initialRemoteUrl)}
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder={isSetup && !isRemote ? '至少 4 个字符' : '输入主密钥解锁'}
                className="w-full rounded-xl border border-white/[0.08] bg-zinc-900/80 py-2.5 pl-9 pr-3 text-sm text-zinc-100 placeholder-zinc-500 outline-none transition focus:border-emerald-500/60 focus:ring-2 focus:ring-emerald-500/15"
              />
            </div>
          </div>

          {isSetup && !isRemote && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                确认主密钥 *
              </label>
              <input
                type="password"
                required
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="再次输入主密钥"
                className="w-full rounded-xl border border-white/[0.08] bg-zinc-900/80 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-500 outline-none transition focus:border-emerald-500/60 focus:ring-2 focus:ring-emerald-500/15"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className={`inline-flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold text-zinc-950 shadow-lg transition disabled:opacity-50 ${
              isRemote
                ? 'bg-sky-500 shadow-sky-500/15 hover:bg-sky-400'
                : 'bg-emerald-500 shadow-emerald-500/15 hover:bg-emerald-400'
            }`}
          >
            <span>
              {submitting
                ? isRemote
                  ? '正在连接...'
                  : isSetup
                    ? '正在初始化...'
                    : '正在解锁...'
                : isRemote
                  ? '连接线上数据源并进入本地面板'
                  : isSetup
                    ? '完成初始化并进入面板'
                    : '解锁面板'}
            </span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
};
