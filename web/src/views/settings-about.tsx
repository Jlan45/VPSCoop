import * as React from 'react';
import { ArrowUpCircle, CheckCircle2, Download, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { useApp, type UpgradeInfo } from '@/app/context';
import { Button, buttonVariants } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { confirm } from '@/components/ui/confirm';
import { Badge, KV } from '@/components/ops';
import { api } from '../api';
import { Row, SectionHead } from './settings-layout';

const fmtMB = (b: number) => (b ? `${(b / (1024 * 1024)).toFixed(1)} MB` : '—');

export function AboutSection() {
  const { upgrade: info, setUpgrade, auth } = useApp();
  const [checking, setChecking] = React.useState(false);
  const [applying, setApplying] = React.useState(false);
  const [restarting, setRestarting] = React.useState(false);
  const [error, setError] = React.useState('');
  const alive = React.useRef(true);

  const check = React.useCallback(
    async (refresh: boolean) => {
      setChecking(true);
      setError('');
      try {
        setUpgrade(await api.checkUpgrade(refresh));
      } catch (err: any) {
        setError(err?.message || '检查更新失败');
      } finally {
        setChecking(false);
      }
    },
    [setUpgrade],
  );

  // One cached check on first visit only if the shell hasn't fetched it yet; `info` is deliberately not a dep (AGENTS.md §3.2).
  const initialInfo = React.useRef(info);
  React.useEffect(() => {
    alive.current = true;
    if (!initialInfo.current) check(false);
    return () => {
      alive.current = false;
    };
  }, [check]);

  const waitForRestart = (target: string) => {
    setRestarting(true);
    let attempts = 0;
    const poll = async () => {
      if (!alive.current) return;
      attempts++;
      try {
        const res = await fetch('/api/health', { cache: 'no-store' });
        if (res.ok && (await res.json())?.status === 'ok') {
          window.location.reload();
          return;
        }
      } catch {
        /* server is restarting */
      }
      if (attempts < 40) window.setTimeout(poll, 1500);
      else {
        setRestarting(false);
        setApplying(false);
        setError(`服务重连超时，请手动刷新页面确认是否已升级至 ${target}`);
      }
    };
    window.setTimeout(poll, 1500);
  };

  const apply = async (force: boolean, i: UpgradeInfo) => {
    const ok = await confirm(
      force
        ? {
            title: `强制重装 ${i.currentVersion}？`,
            description: '会重新下载当前版本替换程序并重启服务，期间 SSH 会话会断开，页面将在服务恢复后自动刷新。',
            confirmText: '重装并重启',
            destructive: true,
          }
        : {
            title: `升级到 ${i.latestVersion} 并重启？`,
            description: `将下载 ${i.assetName} 替换 ${i.execPath || '当前程序'} 并重启服务，期间 SSH 会话会断开，页面将在服务恢复后自动刷新。`,
            confirmText: '升级并重启',
          },
    );
    if (!ok) return;
    setApplying(true);
    setError('');
    try {
      const res = await api.applyUpgrade(force);
      waitForRestart(res.version);
    } catch (err: any) {
      setApplying(false);
      setError(err?.message || '升级失败');
    }
  };

  const busy = checking || applying || restarting;

  return (
    <>
      <SectionHead title="版本与升级" desc="从 GitHub Releases 检查并应用二进制更新。" />
      {error && <Callout tone="danger"><span className="break-all">{error}</span></Callout>}

      {restarting ? (
        <Callout tone="info" title="升级包已就绪，正在重启服务…">
          <span className="flex items-center gap-1.5"><Loader2 className="size-3 animate-spin" /> 服务恢复后将自动刷新页面</span>
        </Callout>
      ) : (
        info?.hasUpdate && (
          <Callout tone="info" title={`${info.latestVersion} 可用`}>
            {info.releaseName && info.releaseName !== info.latestVersion ? info.releaseName : '有新版本可以升级。'}
            {info.publishedAt && <span className="ml-1 text-fg-subtle">· 发布于 {new Date(info.publishedAt).toLocaleDateString('zh-CN')}</span>}
          </Callout>
        )
      )}

      <Row title="当前版本" desc={info?.repo ? <span className="font-mono">{info.repo}</span> : undefined}>
        <span className="font-mono text-xs">{info?.currentVersion || auth.version || '—'}</span>
      </Row>
      <Row title="最新版本">
        {checking && !info ? (
          <span className="text-xs text-fg-subtle">检查中…</span>
        ) : info ? (
          <>
            <span className="font-mono text-xs">{info.latestVersion || '—'}</span>
            {info.hasUpdate ? <Badge tone="info">可升级</Badge> : <Badge tone="success"><CheckCircle2 /> 已是最新</Badge>}
          </>
        ) : (
          <span className="text-xs text-fg-subtle">—</span>
        )}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => check(true)}>
          <RefreshCw className={checking ? 'animate-spin' : undefined} /> 重新检查
        </Button>
      </Row>

      {info && (
        <div className="grid gap-0.5 rounded-lg border border-border bg-surface px-4 py-2">
          <KV k="构建产物"><span className="font-mono">{info.assetName || '—'} <span className="text-fg-subtle">({fmtMB(info.assetSize)})</span></span></KV>
          <KV k="程序路径"><span className="font-mono" title={info.execPath}>{info.execPath || '—'}</span></KV>
          {info.htmlUrl && (
            <KV k="发布页面">
              <a href={info.htmlUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                GitHub Release <ExternalLink className="size-3" />
              </a>
            </KV>
          )}
        </div>
      )}

      {info && !info.canSelfUpdate && info.reason && <Callout tone="warning">{info.reason}</Callout>}

      {info && !restarting && (
        <div className="flex flex-wrap items-center gap-2">
          {info.hasUpdate && (
            <Button variant="primary" disabled={!info.canSelfUpdate || checking} loading={applying} onClick={() => apply(false, info)}>
              {!applying && <ArrowUpCircle />} {applying ? '下载并升级中…' : `升级到 ${info.latestVersion} 并重启`}
            </Button>
          )}
          {info.hasUpdate && !info.canSelfUpdate && info.downloadUrl && (
            <a href={info.downloadUrl} target="_blank" rel="noreferrer" className={buttonVariants()}>
              <Download /> 下载安装包
            </a>
          )}
          {!info.hasUpdate && info.canSelfUpdate && (
            <Button disabled={checking} loading={applying} onClick={() => apply(true, info)}>{applying ? '正在重装…' : '强制重装'}</Button>
          )}
        </div>
      )}

      {info?.releaseNotes && (
        <div className="grid gap-1.5">
          <div className="text-xs font-medium text-fg-secondary">更新日志</div>
          <pre className="max-h-72 overflow-y-auto rounded-md border border-border bg-field p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-fg-muted">
            {info.releaseNotes}
          </pre>
        </div>
      )}
    </>
  );
}
