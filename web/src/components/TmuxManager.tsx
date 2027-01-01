import { useEffect, useState } from 'react';
import { ArrowUpRight, Check, Eye, FolderOpen, Loader2, PanelsTopLeft, Pencil, Plus, RefreshCw, SquareTerminal, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { Host, HostEndpoint, TmuxSession } from '../types';

interface Props {
  hosts: Host[];
  initialHostId: string;
  initialEndpointId?: string;
  onClose: () => void;
  onOpen: (host: Host, endpoint?: HostEndpoint, session?: TmuxSession, readOnly?: boolean) => void;
  onKilled: (id: string) => void;
  onRenamed: (id: string, label: string) => void;
}

const input = 'min-w-0 rounded-lg border border-white/[0.08] bg-[var(--vp-bg-input)] px-3 py-2 text-xs text-zinc-200 outline-none focus:border-emerald-500/60';
const displayName = (s: TmuxSession) => s.label || `终端 · ${s.id.slice(-8)}`;

export function TmuxManager({ hosts, initialHostId, initialEndpointId, onClose, onOpen, onKilled, onRenamed }: Props) {
  const [hostId, setHostId] = useState(initialHostId);
  const [endpointId, setEndpointId] = useState(initialEndpointId || '');
  const host = hosts.find(h => h.id === hostId);
  const endpoint = host?.endpoints?.find(ep => ep.id === endpointId);
  const [sessions, setSessions] = useState<TmuxSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [seq, setSeq] = useState(0);
  const [busy, setBusy] = useState('');
  const [editing, setEditing] = useState('');
  const [label, setLabel] = useState('');
  const [preview, setPreview] = useState<{ id: string; cwd?: string; text?: string }>();

  useEffect(() => {
    let ignore = false;
    setLoading(true);
    setError('');
    setPreview(undefined);
    setEditing('');
    setSessions([]);
    if (!hostId) { setLoading(false); return; }
    api.tmux(hostId, endpointId, { action: 'list' }).then(res => {
      if (!ignore) setSessions(res.sessions);
    }).catch(err => {
      if (!ignore) setError(err.message);
    }).finally(() => {
      if (!ignore) setLoading(false);
    });
    return () => { ignore = true; };
  }, [hostId, endpointId, seq]);


  const act = async (session: TmuxSession, action: 'rename' | 'kill' | 'preview') => {
    if (busy) return;
    const { id } = session;
    if (action === 'kill' && !window.confirm(`确定结束「${displayName(session)}」？所有分屏和正在运行的程序都将被关闭，无法恢复。`)) return;
    setError('');
    setBusy(id);
    try {
      if (action === 'rename') {
        await api.tmux(hostId, endpointId, { action, id, label });
        setSessions(prev => prev.map(s => s.id === id ? { ...s, label: label.trim() } : s));
        onRenamed(id, label.trim());
        setEditing('');
      } else if (action === 'kill') {
        await api.tmux(hostId, endpointId, { action, id, confirm: true });
        setSessions(prev => prev.filter(s => s.id !== id));
        onKilled(id);
      } else if (preview?.id === id) {
        setPreview(undefined);
      } else {
        const [output, path] = await Promise.all([
          api.tmux(hostId, endpointId, { action, id }),
          api.tmux(hostId, endpointId, { action: 'cwd', id }).catch(() => ({ cwd: undefined })),
        ]);
        setPreview({ id, text: output.preview, cwd: path.cwd });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy('');
    }
  };

  return (
    <dialog
      ref={el => { if (el && !el.open) el.showModal(); }}
      aria-label="远程会话"
      onCancel={onClose}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
      className="m-auto w-full max-w-2xl rounded-2xl bg-transparent text-zinc-100 shadow-2xl backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <section className="flex max-h-[85vh] w-full flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#111114]">
        <header className="flex items-center gap-3 border-b border-white/[0.08] px-5 py-4">
          <PanelsTopLeft size={19} className="shrink-0 text-emerald-400" />
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold">远程会话</h2>
            <p className="mt-1 text-xs text-zinc-400">按主机和端点查看 VPSCoop 创建的 tmux 会话</p>
          </div>
          <button onClick={onClose} title="关闭" className="shrink-0 rounded-md p-1.5 text-zinc-400 hover:bg-white/[0.04]"><X size={17} /></button>
        </header>
        <div className="flex flex-wrap items-center gap-2 px-5 py-4">
          <select aria-label="主机" className={input + ' flex-1'} value={hostId} disabled={!!busy} onChange={e => { setHostId(e.target.value); setEndpointId(''); }}>
            <option value="" disabled>选择主机</option>
            {hosts.map(h => <option key={h.id} value={h.id}>{h.name} · {h.username}@{h.host}</option>)}
          </select>
          {!!host?.endpoints?.length && (
            <select aria-label="端点" className={input + ' max-w-[35%]'} value={endpointId} disabled={!!busy} onChange={e => setEndpointId(e.target.value)}>
              <option value="">主地址</option>
              {host.endpoints.map(ep => <option value={ep.id} key={ep.id}>{ep.label || ep.host}</option>)}
            </select>
          )}
          <button className="rounded-lg p-2 text-zinc-400 hover:bg-white/[0.04]" disabled={!host || loading || !!busy} title="刷新会话" onClick={() => setSeq(v => v + 1)}>
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
          <button className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40" disabled={!host} onClick={() => host && onOpen(host, endpoint)}>
            <Plus size={14} />新建终端
          </button>
        </div>
        {error && <p role="alert" className="mx-5 mb-3 break-words rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-400">{error}</p>}
        <div className="min-h-0 overflow-y-auto px-5 pb-4">
          {!host ? <p className="py-8 text-center text-xs text-zinc-400">选择主机后，通过 SSH 查看该账户的远程会话</p> : loading ? <p className="py-8 text-center text-xs text-zinc-400">正在通过 SSH 读取会话…</p> :
            !sessions.length && !error && <div className="py-8 text-center text-xs text-zinc-400"><SquareTerminal size={25} className="mx-auto mb-3 text-zinc-500" />此端点没有可恢复的 tmux 会话</div>}
          {host && sessions.map(s => (
            <article key={s.id} className="border-t border-white/[0.08] py-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  {editing === s.id ? (
                    <form className="flex items-center gap-1" onSubmit={e => { e.preventDefault(); act(s, 'rename'); }}>
                      <input autoFocus aria-label="会话名称" className={input + ' w-40'} maxLength={48} value={label} onChange={e => setLabel(e.target.value)} />
                      <button title="保存名称" disabled={!label.trim() || !!busy}><Check size={15} className="text-emerald-400" /></button>
                      <button title="取消" type="button" onClick={() => setEditing('')}><X size={15} /></button>
                    </form>
                  ) : (
                    <h3 className="break-words text-sm font-medium" title={s.id}>{displayName(s)}</h3>
                  )}
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-zinc-500">
                    <span className={s.attached ? 'text-emerald-400' : 'text-zinc-400'}>{s.attached ? `${s.attached} 个连接` : '后台运行'}</span>
                    {s.label && <span className="font-mono">{s.id.slice(-8)}</span>}
                    <span>{s.windows} 个窗口</span>
                    <time>{new Date(s.created * 1000).toLocaleString()}</time>
                  </p>
                </div>
                <div className="terminal-tools flex shrink-0 items-center text-xs">
                  {busy === s.id && <Loader2 size={14} className="animate-spin" />}
                  <button disabled={!!busy} title="重命名" onClick={() => { setEditing(s.id); setLabel(displayName(s)); }}><Pencil size={14} /></button>
                  <button disabled={!!busy} title="预览当前面板和目录" onClick={() => act(s, 'preview')}><SquareTerminal size={14} />预览</button>
                  <button title="只读旁观" onClick={() => onOpen(host, endpoint, s, true)}><Eye size={14} />旁观</button>
                  <button onClick={() => onOpen(host, endpoint, s)}><ArrowUpRight size={14} className="text-emerald-400" />{s.attached ? '进入' : '恢复'}</button>
                  <button disabled={!!busy} title="结束远程会话" onClick={() => act(s, 'kill')}><Trash2 size={14} className="text-red-400" /></button>
                </div>
              </div>
              {preview?.id === s.id && (
                <div className="mt-3 rounded-lg border border-white/[0.08] bg-[#09090b] p-3 text-xs">
                  <div className="mb-2 flex items-center gap-1.5 text-emerald-400"><FolderOpen size={13} /><span className="truncate" title={preview.cwd}>{preview.cwd || '无法获取目录'}</span></div>
                  <pre className="max-h-52 overflow-auto text-zinc-300">{preview.text || '当前面板没有输出'}</pre>
                  <p className="mt-2 select-all break-all border-t border-white/[0.08] pt-2 font-mono text-[11px] text-zinc-500">tmux -L vpscoop attach -t {s.id}</p>
                </div>
              )}
            </article>
          ))}
        </div>
        <footer className="border-t border-white/[0.08] px-5 py-3 text-xs text-zinc-400">
          关闭标签或锁定面板后，远程 tmux 会话仍会运行。结束会话会关闭其中的程序。
        </footer>
      </section>
    </dialog>
  );
}
