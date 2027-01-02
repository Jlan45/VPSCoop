import React, { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import {
  ArrowRightLeft, Columns2, Eraser, Eye, FolderOpen, Loader2, Lock, PanelRightClose, PanelRightOpen, PanelsTopLeft,
  RotateCw, Rows2, Unplug, Upload, X, Zap,
} from 'lucide-react';
import { api } from '../api';
import type { Host } from '../types';
import { Button } from '@/components/ui/button';
import { Badge, isMac, modKey } from '@/components/ops';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/cn';
import { copyText } from '@/lib/clipboard';
import { ScpFileManager } from './ScpFileManager';
import { TerminalSidePanel } from './workspace/TerminalSidePanel';

interface TerminalViewProps {
  host: Host;
  sessionId: string;
  tmuxId?: string;
  readOnly?: boolean;
  onTmuxReady: (tab: string, id: string) => void;
  onSessions: () => void;
  onDetach: () => void;
  endpointId?: string;
  endpointLabel?: string;
  active: boolean;
  /** Accepted for API compatibility: the terminal itself stays dark in both app themes. */
  themeMode?: 'dark' | 'light';
}

// Terminal canvas is always dark (like every native terminal), so one palette tuned for contrast on it.
const TERM_THEME = {
  background: '#0a0a0c',
  foreground: '#e4e4e7',
  cursor: '#e4e4e7',
  cursorAccent: '#0a0a0c',
  selectionBackground: 'rgba(161, 161, 170, 0.35)',
  black: '#27272a',
  red: '#f87171',
  green: '#4ade80',
  yellow: '#facc15',
  blue: '#60a5fa',
  magenta: '#c084fc',
  cyan: '#22d3ee',
  white: '#d4d4d8',
  brightBlack: '#71717a',
  brightRed: '#fca5a5',
  brightGreen: '#86efac',
  brightYellow: '#fde68a',
  brightBlue: '#93c5fd',
  brightMagenta: '#d8b4fe',
  brightCyan: '#67e8f9',
  brightWhite: '#fafafa',
};

const SIDE_KEY = 'vpscoop-terminal-side';
type Side = 'info' | 'files' | null;

export const TerminalView: React.FC<TerminalViewProps> = ({
  host,
  sessionId,
  tmuxId,
  readOnly = false,
  onTmuxReady,
  onSessions,
  onDetach,
  endpointId,
  endpointLabel,
  active,
}) => {
  const endpoint = host.endpoints?.find((ep) => ep.id === endpointId);
  const [route, setRoute] = useState<{ label: string; addr: string } | null>(null);
  const autoRoute = !endpointId && (host.endpoints?.length ?? 0) > 0;
  const address = autoRoute && route
    ? `${host.username}@${route.addr}`
    : `${host.username}@${endpoint?.host || host.host}:${endpoint?.port || host.port}`;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const remoteRef = useRef(tmuxId);
  const [fallback, setFallback] = useState(false);
  const [suspended, setSuspended] = useState(Boolean(tmuxId && !active));
  const [busy, setBusy] = useState(false);
  const cwdRef = useRef<string>('~');
  const dragCounterRef = useRef(0);

  const [status, setStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [retrying, setRetrying] = useState(false);
  const [connectSeq, setConnectSeq] = useState(0);
  const [side, setSide] = useState<Side>(() => (localStorage.getItem(SIDE_KEY) === 'closed' ? null : 'info'));
  const [detectedCwd, setDetectedCwd] = useState('~');
  const [dragOver, setDragOver] = useState(false);
  const [uploadError, setUploadError] = useState('');

  // Only the info rail's open/closed state is remembered; the file drawer is per-visit.
  const toggleInfo = () => {
    const next: Side = side === 'info' ? null : 'info';
    setSide(next);
    localStorage.setItem(SIDE_KEY, next === 'info' ? 'open' : 'closed');
  };

  // Hidden tmux tabs release their SSH client. The remote processes remain alive.
  useEffect(() => {
    if (active) {
      setSuspended(false);
    } else if (tmuxId) {
      const timer = window.setTimeout(() => setSuspended(true), 60_000);
      return () => window.clearTimeout(timer);
    }
  }, [active, tmuxId]);

  useEffect(() => {
    if (suspended) return;
    const el = containerRef.current;
    if (!el) return;
    let teardown: (() => void) | undefined;
    let raf = 0;
    // Opening xterm in a hidden/zero-size pane (restored background tabs) or disposing it in the same
    // tick it was opened (StrictMode) leaves its viewport timer reading a missing renderer: wait for a real size.
    const visible = () => el.clientWidth > 0 && el.clientHeight > 0;
    const start = () => {
      cwdRef.current = '~';
      setDetectedCwd('~');
      const term = new Terminal({
        cursorBlink: !readOnly,
        disableStdin: readOnly,
        fontSize: 13,
        lineHeight: 1.3,
        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
        theme: TERM_THEME,
        allowProposedApi: true,
        // tmux mouse mode owns plain drags; Shift (Option on macOS) still selects natively.
        macOptionClickForcesSelection: true,
      });

      // With a native selection, the copy shortcut copies instead of sending ^C to the remote.
      term.attachCustomKeyEventHandler((e) => {
        if (e.type !== 'keydown' || e.key.toLowerCase() !== 'c' || !(e.ctrlKey || e.metaKey)) return true;
        if (!term.hasSelection()) return !e.shiftKey;
        const text = term.getSelection();
        term.clearSelection();
        void copyText(text).then((ok) => {
          if (!ok) toast.error('复制失败', { description: '浏览器拒绝访问剪贴板' });
        });
        e.preventDefault();
        return false;
      });

      const fitAddon = new FitAddon();
      term.loadAddon(fitAddon);
      term.loadAddon(new WebLinksAddon());
      term.open(el);
      fitAddon.fit();
      term.focus();

      // OSC 7 cwd reports from the remote shell (plain shells only; tmux asks the pane instead).
      const oscDisp = term.parser.registerOscHandler(7, (data) => {
        if (remoteRef.current) return true;
        try {
          const u = new URL(data);
          if (u.protocol === 'file:' && u.pathname) {
            const decoded = decodeURIComponent(u.pathname);
            cwdRef.current = decoded;
            setDetectedCwd(decoded);
          }
        } catch {
          // ignore malformed OSC 7
        }
        return true;
      });

      // tmux forwards a copy-mode selection as OSC 52 ("c;<base64>"). Only writes are honoured:
      // a remote host must never read the local clipboard, so "?" queries are dropped.
      const clipDisp = term.parser.registerOscHandler(52, (data) => {
        const sep = data.indexOf(';');
        const payload = sep < 0 ? '' : data.slice(sep + 1);
        if (!payload || payload === '?') return true;
        let text = '';
        try {
          text = new TextDecoder().decode(Uint8Array.from(atob(payload), (c) => c.charCodeAt(0)));
        } catch {
          return true;
        }
        if (!text) return true;
        void copyText(text).then((ok) => {
          if (ok) toast.success('已复制', { description: text.length > 60 ? text.slice(0, 60) + '…' : text });
          else toast.error('复制失败', { description: `浏览器拒绝访问剪贴板，可按住 ${isMac ? 'Option' : 'Shift'} 拖动选择后按 ${modKey('C')} 复制` });
        });
        return true;
      });

      termRef.current = term;
      fitRef.current = fitAddon;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      let disposed = false;
      let ws: WebSocket;
      let attempts = 0;
      let retryTimer: number | undefined;
      let lastMessage = Date.now();
      let ready = false;

      const resize = () => {
        if (!el.clientWidth || !el.clientHeight) return;
        fitAddon.fit();
        if (ready && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        }
      };

      const connect = () => {
        ready = false;
        let ended = false;
        lastMessage = Date.now();
        setStatus('connecting');
        setRetrying(false);
        const query = new URLSearchParams({
          protocol: '2', sessionId, cols: String(term.cols), rows: String(term.rows),
        });
        if (endpointId) query.set('endpointId', endpointId);
        if (remoteRef.current) query.set('tmuxId', remoteRef.current);
        if (readOnly) query.set('readOnly', '1');
        ws = new WebSocket(`${proto}//${window.location.host}/api/ws/ssh/${host.id}?${query}`);
        ws.binaryType = 'arraybuffer';
        wsRef.current = ws;

        ws.onmessage = ({ data }) => {
          if (disposed) return;
          lastMessage = Date.now();
          if (typeof data === 'string' && data.startsWith('{')) {
            const event = JSON.parse(data);
            if (event.type === 'ready') {
              if (attempts) term.reset();
              attempts = 0;
              ready = true;
              if (event.mode === 'tmux') {
                remoteRef.current = event.tmuxId;
                onTmuxReady(sessionId, event.tmuxId);
              }
              setFallback(event.fallback);
              if (event.route?.addr) setRoute(event.route);
              setStatus('connected');
              resize();
            }
            if (event.type === 'exit') ended = true;
            return;
          }
          term.write(typeof data === 'string' ? data : new Uint8Array(data));
        };

        ws.onclose = () => {
          if (disposed) return;
          ready = false;
          setStatus('disconnected');
          if (!ended && remoteRef.current && attempts < 5) {
            const delay = 2 ** attempts++;
            setRetrying(true);
            term.writeln(`\r\n[连接中断，${delay} 秒后尝试恢复 tmux · ${attempts}/5]`);
            retryTimer = window.setTimeout(connect, delay * 1000);
          }
        };
      };

      const dataDisp = term.onData((data) => {
        if (ready && !readOnly && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'input', data }));
        }
      });

      const resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(el);
      connect();
      const pingInterval = window.setInterval(() => {
        if (Date.now() - lastMessage > 65_000) ws.close();
        else if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping' }));
      }, 25_000);

      teardown = () => {
        disposed = true;
        window.clearTimeout(retryTimer);
        window.clearInterval(pingInterval);
        resizeObserver.disconnect();
        oscDisp.dispose();
        clipDisp.dispose();
        dataDisp.dispose();
        ws.close();
        wsRef.current = null;
        termRef.current = null;
        fitRef.current = null;
        term.dispose();
      };
    };
    const gate = new ResizeObserver(() => {
      if (teardown || raf || !visible()) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!teardown && visible()) {
          gate.disconnect();
          start();
        }
      });
    });
    gate.observe(el);

    return () => {
      gate.disconnect();
      cancelAnimationFrame(raf);
      teardown?.();
    };
  }, [host.id, sessionId, endpointId, connectSeq, readOnly, suspended, onTmuxReady]);

  useEffect(() => {
    if (active && fitRef.current && termRef.current) {
      const timer = window.setTimeout(() => {
        const el = containerRef.current;
        if (!el || !el.clientWidth || !el.clientHeight || !fitRef.current) return;
        fitRef.current.fit();
        termRef.current?.focus();
        if (wsRef.current?.readyState === WebSocket.OPEN && termRef.current) {
          wsRef.current.send(JSON.stringify({ type: 'resize', cols: termRef.current.cols, rows: termRef.current.rows }));
        }
      }, 40);
      return () => window.clearTimeout(timer);
    }
  }, [active, side, suspended, connectSeq]);

  const tmuxAction = async (action: 'split-horizontal' | 'split-vertical' | 'next-pane') => {
    if (!tmuxId || readOnly || busy) return;
    setBusy(true);
    try {
      await api.tmux(host.id, endpointId, { action, id: tmuxId });
      termRef.current?.focus();
    } catch (err: any) {
      toast.error(err?.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  const currentDir = async () => {
    if (!remoteRef.current) return cwdRef.current;
    const { cwd } = await api.tmux(host.id, endpointId, { action: 'cwd', id: remoteRef.current });
    if (!cwd) throw new Error('无法获取当前面板目录');
    setDetectedCwd(cwd);
    return cwd;
  };

  const toggleFiles = async () => {
    if (side === 'files') return setSide(localStorage.getItem(SIDE_KEY) === 'closed' ? null : 'info');
    setBusy(true);
    try {
      await currentDir();
    } catch (err: any) {
      setDetectedCwd('~');
      toast.error('已打开主目录，无法同步当前路径', { description: err?.message || String(err) });
    } finally {
      setBusy(false);
      setSide('files');
    }
  };

  const handleTerminalDrop = async (files: FileList | null) => {
    if (!files || !files.length || readOnly || status !== 'connected') return;
    const list = Array.from(files);
    const id = toast.loading('正在准备上传…');
    setUploadError('');
    try {
      const targetDir = await currentDir();
      for (let i = 0; i < list.length; i++) {
        toast.loading(`正在上传 ${i + 1}/${list.length}`, { id, description: `${list[i].name} → ${targetDir}` });
        await api.scpUpload(host.id, targetDir, list[i], endpointId);
      }
      toast.success(`已上传 ${list.length} 个文件`, { id, description: targetDir });
    } catch (err: any) {
      toast.dismiss(id);
      setUploadError(err?.message || 'SCP 上传失败');
    }
  };

  const canAct = !busy && status === 'connected';
  const routeTitle = autoRoute
    ? `自动选路：主地址与 ${host.endpoints?.length} 个备用入口竞速，当前 ${route ? route.label : '探测中'}`
    : endpointLabel
      ? `已锁定入口 ${endpointLabel}`
      : '主地址';

  return (
    <div className="flex h-full min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border bg-surface px-3 text-xs">
          <ConnDot status={status} retrying={retrying} />
          <span className="max-w-48 shrink-0 truncate font-medium text-fg" title={host.name}>{host.name}</span>
          {tmuxId ? (
            <Badge tone="outline" className="font-mono">
              <span title={`tmux -L vpscoop attach -t ${tmuxId}\n滚轮回看历史；拖动选择即复制；按住 ${isMac ? 'Option' : 'Shift'} 拖动为浏览器原生选择`}>tmux · {tmuxId.slice(0, 8)}</span>
            </Badge>
          ) : status === 'connected' ? (
            fallback ? (
              <Badge tone="warning"><span title="远端 tmux 不可用，已回退普通 Shell，关闭标签会结束进程">Shell · 回退</span></Badge>
            ) : (
              <Badge tone="outline">Shell</Badge>
            )
          ) : null}
          <Badge tone="outline" className="max-sm:hidden">
            <span className="flex items-center gap-1" title={routeTitle}>
              {autoRoute ? <Zap /> : endpointLabel ? <Lock /> : null}
              {autoRoute ? `自动 · ${route ? route.label : '探测中'}` : endpointLabel ? `锁定 · ${endpointLabel}` : '主地址'}
            </span>
          </Badge>
          {readOnly && <Badge tone="info"><Eye /> 旁观（只读）</Badge>}
          <span className="min-w-0 truncate font-mono text-fg-subtle max-md:hidden" title={`${host.name} · ${address}`}>{address}</span>

          <div className="ml-auto flex shrink-0 items-center gap-0.5">
            {tmuxId && !readOnly && (
              <>
                <Button size="icon" variant="ghost" title="左右分屏" disabled={!canAct} onClick={() => tmuxAction('split-horizontal')}><Columns2 /></Button>
                <Button size="icon" variant="ghost" title="上下分屏" disabled={!canAct} onClick={() => tmuxAction('split-vertical')}><Rows2 /></Button>
                <Button size="icon" variant="ghost" title="切换到下一个面板" disabled={!canAct} onClick={() => tmuxAction('next-pane')}><ArrowRightLeft /></Button>
                <Divider />
              </>
            )}
            {!readOnly && (
              <>
                <Button size="icon" variant="ghost" title="远程会话管理" onClick={onSessions}><PanelsTopLeft /></Button>
                <Button
                  size="icon"
                  variant="ghost"
                  title={side === 'files' ? '关闭文件管理' : '在文件管理中打开当前目录'}
                  disabled={busy}
                  onClick={toggleFiles}
                  className={cn(side === 'files' && 'bg-active text-fg')}
                >
                  {busy ? <Loader2 className="animate-spin" /> : <FolderOpen />}
                </Button>
              </>
            )}
            <Button size="icon" variant="ghost" title="清屏" onClick={() => termRef.current?.clear()}><Eraser /></Button>
            <Button
              size="icon"
              variant="ghost"
              title={tmuxId ? '重新附加远程会话' : '断开并重新连接'}
              disabled={status === 'connecting'}
              onClick={async () => {
                if (!tmuxId) await api.closeSshSession(sessionId).catch(() => {});
                setConnectSeq((s) => s + 1);
              }}
            >
              <RotateCw />
            </Button>
            {tmuxId && (
              <Button size="sm" variant="ghost" title={readOnly ? '关闭旁观标签' : '关闭标签并保留远程会话'} onClick={onDetach}>
                <Unplug /> {readOnly ? '退出旁观' : '转后台'}
              </Button>
            )}
            <Divider />
            <Button size="icon" variant="ghost" title={side === 'info' ? '收起侧栏' : '展开侧栏'} onClick={toggleInfo}>
              {side === 'info' ? <PanelRightClose /> : <PanelRightOpen />}
            </Button>
          </div>
        </div>

        <div
          className="relative min-h-0 flex-1 overflow-hidden"
          style={{ background: TERM_THEME.background }}
          onDragEnter={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (readOnly || status !== 'connected') return;
            dragCounterRef.current += 1;
            setDragOver(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            dragCounterRef.current -= 1;
            if (dragCounterRef.current <= 0) {
              dragCounterRef.current = 0;
              setDragOver(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            dragCounterRef.current = 0;
            setDragOver(false);
            handleTerminalDrop(e.dataTransfer.files);
          }}
        >
          <div ref={containerRef} className="h-full w-full" />

          {status === 'disconnected' && !retrying && (
            <div className="absolute inset-x-0 bottom-6 z-10 flex justify-center">
              <div className="flex items-center gap-3 rounded-lg border border-border bg-elevated px-3 py-2 text-xs shadow-lg">
                <span className="size-2 rounded-full bg-danger" />
                <span className="text-fg-secondary">连接已断开</span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    if (!tmuxId) await api.closeSshSession(sessionId).catch(() => {});
                    setConnectSeq((s) => s + 1);
                  }}
                >
                  <RotateCw /> {tmuxId ? '重新附加' : '重新连接'}
                </Button>
              </div>
            </div>
          )}

          {uploadError && (
            <div className="absolute top-3 right-3 z-20 flex max-w-sm items-start gap-2 rounded-lg border border-danger/25 bg-elevated px-3 py-2 text-xs text-fg-secondary shadow-lg">
              <span className="mt-1 size-1.5 shrink-0 rounded-full bg-danger" />
              <span className="min-w-0 flex-1 break-words">上传失败：{uploadError}</span>
              <button type="button" className="text-fg-subtle hover:text-fg" onClick={() => setUploadError('')} aria-label="关闭">
                <X className="size-3.5" />
              </button>
            </div>
          )}

          {dragOver && (
            <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-lg border-2 border-dashed border-ring bg-app/80">
              <div className="flex flex-col items-center gap-2 text-sm text-fg">
                <Upload className="size-5 text-fg-muted" />
                <span>
                  松开通过 SCP 上传到{' '}
                  <span className="font-mono">{tmuxId ? '当前 tmux 面板目录' : detectedCwd}</span>
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {side === 'info' && (
        <TerminalSidePanel host={host} endpoint={endpoint} currentTmuxId={tmuxId} connected={status === 'connected'} />
      )}
      {side === 'files' && (
        <div className="flex h-full w-[420px] max-w-full shrink-0 flex-col border-l border-border xl:w-[480px]">
          <ScpFileManager host={host} endpointId={endpointId} initialPath={detectedCwd} compact />
        </div>
      )}
    </div>
  );
};

function Divider() {
  return <div className="mx-1 h-4 w-px bg-border" />;
}

function ConnDot({ status, retrying }: { status: 'connecting' | 'connected' | 'disconnected'; retrying: boolean }) {
  const label = status === 'connected' ? '已连接' : status === 'connecting' ? '连接中' : retrying ? '正在恢复' : '已断开';
  return (
    <span className="flex shrink-0 items-center gap-1.5" title={label}>
      <span
        className={cn(
          'size-2 rounded-full',
          status === 'connected' && 'bg-success',
          (status === 'connecting' || retrying) && 'animate-pulse bg-warning',
          status === 'disconnected' && !retrying && 'bg-danger',
        )}
      />
      <span className={cn('max-lg:hidden', status === 'disconnected' && !retrying ? 'text-danger' : 'text-fg-muted')}>{label}</span>
    </span>
  );
}
