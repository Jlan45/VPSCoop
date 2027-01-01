import * as React from 'react';
import { Check, Eye, FolderOpen, Loader2, Pencil, RefreshCw, SquareTerminal, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { confirm } from '@/components/ui/confirm';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { Badge, Copyable, Empty } from '@/components/ops';
import { Select } from '@/components/ui/select';
import { useApp } from '@/app/context';
import { api } from '../../api';
import type { Host, TmuxSession } from '../../types';

const displayName = (s: TmuxSession) => s.label || `终端 · ${s.id.slice(-8)}`;
const MODE_LABEL = { auto: 'tmux（自动）：tmux 不可用时回退为普通 Shell', tmux: '仅 tmux', shell: '普通 Shell：新终端不会创建 tmux 会话' } as const;

export function SessionsTab({ host }: { host: Host }) {
  const { openSsh, removeSessionTabs, renameSessionTabs } = useApp();
  const [endpointId, setEndpointId] = React.useState('');
  const endpoint = host.endpoints?.find((ep) => ep.id === endpointId);
  const [sessions, setSessions] = React.useState<TmuxSession[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState('');
  const [seq, setSeq] = React.useState(0);
  const [busy, setBusy] = React.useState<{ id: string; kind: 'rename' | 'kill' | 'preview' } | null>(null);
  const [editing, setEditing] = React.useState('');
  const [label, setLabel] = React.useState('');
  const [preview, setPreview] = React.useState<{ id: string; cwd?: string; text?: string }>();

  React.useEffect(() => {
    let ignore = false;
    setLoading(true);
    setError('');
    setPreview(undefined);
    setEditing('');
    setSessions([]);
    api
      .tmux(host.id, endpointId, { action: 'list' })
      .then((res) => !ignore && setSessions(res.sessions || []))
      .catch((err) => !ignore && setError(err?.message || String(err)))
      .finally(() => !ignore && setLoading(false));
    return () => {
      ignore = true;
    };
  }, [host.id, endpointId, seq]);

  const run = async (id: string, kind: 'rename' | 'kill' | 'preview', fn: () => Promise<void>) => {
    if (busy) return;
    setError('');
    setBusy({ id, kind });
    try {
      await fn();
    } catch (err: any) {
      setError(err?.message || String(err));
    } finally {
      setBusy(null);
    }
  };

  const rename = (s: TmuxSession) =>
    run(s.id, 'rename', async () => {
      const next = label.trim();
      await api.tmux(host.id, endpointId, { action: 'rename', id: s.id, label: next });
      setSessions((prev) => prev.map((x) => (x.id === s.id ? { ...x, label: next } : x)));
      renameSessionTabs(s.id, next);
      setEditing('');
    });

  const kill = async (s: TmuxSession) => {
    if (busy) return;
    const ok = await confirm({
      title: `结束会话「${displayName(s)}」？`,
      description: '其中所有窗口、分屏和正在运行的程序都会被关闭，无法恢复。',
      confirmText: '结束会话',
      destructive: true,
    });
    if (!ok) return;
    run(s.id, 'kill', async () => {
      await api.tmux(host.id, endpointId, { action: 'kill', id: s.id, confirm: true });
      setSessions((prev) => prev.filter((x) => x.id !== s.id));
      removeSessionTabs(s.id);
      toast.success(`已结束 ${displayName(s)}`);
    });
  };

  const togglePreview = (s: TmuxSession) => {
    if (preview?.id === s.id) return setPreview(undefined);
    run(s.id, 'preview', async () => {
      const [output, path] = await Promise.all([
        api.tmux(host.id, endpointId, { action: 'preview', id: s.id }),
        api.tmux(host.id, endpointId, { action: 'cwd', id: s.id }).catch(() => ({ cwd: undefined })),
      ]);
      setPreview({ id: s.id, text: output.preview, cwd: path.cwd });
    });
  };

  const mode = host.terminalMode || 'auto';

  return (
    <div className="grid gap-3 p-6">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-xs text-fg-muted">
          tmux 会话在主机上常驻：关掉标签页、断网、锁定面板或换设备后都能接着用。
        </p>
        {!!host.endpoints?.length && (
          <Select aria-label="连接通道" className="w-44" value={endpointId} disabled={!!busy} onChange={(e) => setEndpointId(e.target.value)}>
            <option value="">主地址 · {host.host}</option>
            {host.endpoints.map((ep) => (
              <option key={ep.id} value={ep.id}>{ep.label || ep.host}</option>
            ))}
          </Select>
        )}
        <Button size="sm" variant="ghost" onClick={() => setSeq((v) => v + 1)} disabled={loading || !!busy}>
          <RefreshCw className={loading ? 'animate-spin' : undefined} /> 刷新
        </Button>
        <Button variant="primary" size="sm" onClick={() => openSsh(host, endpoint)}>
          <SquareTerminal /> 新终端
        </Button>
      </div>

      {error && (
        <Callout tone="danger" title={sessions.length ? '操作失败' : '无法读取会话'}>
          <span className="break-words">{error}</span>
        </Callout>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-xs text-fg-muted">
          <Loader2 className="size-3.5 animate-spin" /> 正在通过 SSH 读取会话…
        </div>
      ) : !sessions.length ? (
        !error && (
          <Empty icon={<SquareTerminal />} title="没有可恢复的 tmux 会话">
            {mode === 'shell' ? '此主机的终端模式为普通 Shell，新终端不会留下会话。可在「设置」里改为自动或 tmux。' : '打开一个新终端后，它会以 tmux 会话的形式出现在这里。'}
          </Empty>
        )
      ) : (
        <div className="grid gap-2 md:grid-cols-2">
          {sessions.map((s) => (
            <div key={s.id} className="group rounded-lg border border-border bg-surface">
              <div className="flex min-h-7 items-center gap-2 px-4 pt-3">
                {editing === s.id ? (
                  <form
                    className="flex min-w-0 flex-1 items-center gap-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (label.trim()) rename(s);
                    }}
                  >
                    <Input
                      autoFocus
                      aria-label="会话名称"
                      className="h-7 max-w-56"
                      maxLength={48}
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      onKeyDown={(e) => e.key === 'Escape' && setEditing('')}
                    />
                    <Button type="submit" size="icon" variant="ghost" title="保存名称" disabled={!label.trim()} loading={busy?.kind === 'rename'}>{busy?.kind !== 'rename' && <Check />}</Button>
                    <Button size="icon" variant="ghost" title="取消" onClick={() => setEditing('')}><X /></Button>
                  </form>
                ) : (
                  <>
                    <span className="min-w-0 truncate text-[13px] font-medium" title={s.id}>{displayName(s)}</span>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      title="重命名"
                      disabled={!!busy}
                      onClick={() => {
                        setEditing(s.id);
                        setLabel(displayName(s));
                      }}
                    >
                      <Pencil />
                    </Button>
                  </>
                )}
                {s.attached > 0 ? <Badge tone="success">{s.attached} 个连接</Badge> : <Badge>后台</Badge>}
                <span className="ml-auto shrink-0 text-[11px] tabular-nums text-fg-subtle">
                  {s.windows} 窗口 · {new Date(s.created * 1000).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>

              {preview?.id === s.id ? (
                <div className="mx-4 mt-2.5 rounded-md border border-border bg-field text-[11px]">
                  <div className="flex items-center gap-1.5 border-b border-border px-2.5 py-1.5 text-fg-secondary">
                    <FolderOpen className="size-3 shrink-0 text-fg-subtle" />
                    <span className="truncate font-mono" title={preview.cwd}>{preview.cwd || '无法获取目录'}</span>
                  </div>
                  <pre className="max-h-52 overflow-auto px-2.5 py-2 font-mono text-fg-muted">{preview.text?.trimEnd() || '当前面板没有输出'}</pre>
                  <div className="border-t border-border px-2.5 py-1.5 text-fg-subtle">
                    <Copyable text={`tmux -L vpscoop attach -t ${s.id}`} />
                  </div>
                </div>
              ) : (
                <div className="mx-4 mt-2.5 truncate font-mono text-[11px] text-fg-subtle">
                  {s.label && <span className="mr-2">{s.id.slice(-8)}</span>}
                  tmux -L vpscoop
                </div>
              )}

              <div className="flex items-center gap-1 px-2.5 py-2">
                <Button size="sm" variant="ghost" onClick={() => togglePreview(s)} disabled={!!busy} loading={busy?.id === s.id && busy.kind === 'preview'}>
                  {!(busy?.id === s.id && busy.kind === 'preview') && <SquareTerminal />} {preview?.id === s.id ? '收起' : '预览'}
                </Button>
                <div className="ml-auto flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => openSsh(host, endpoint, s, true)} title="只读旁观，不会向会话发送按键">
                    <Eye /> 旁观
                  </Button>
                  <Button size="sm" variant="danger-ghost" disabled={!!busy} loading={busy?.id === s.id && busy.kind === 'kill'} onClick={() => kill(s)}>结束</Button>
                  <Button size="sm" onClick={() => openSsh(host, endpoint, s)}>{s.attached ? '进入' : '恢复'}</Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <p className="text-[11px] text-fg-subtle">
        {host.name} 的终端模式为 {MODE_LABEL[mode]}。关闭标签后会话仍在后台运行；「结束」会关闭其中的程序。
      </p>
    </div>
  );
}
