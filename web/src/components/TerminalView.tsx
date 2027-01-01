import React, { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import {
  RotateCw,
  Columns2,
  Rows2,
  PanelsTopLeft,
  ArrowRightLeft,
  Unplug,
  Eye,
  Trash2,
  FolderOpen,
  Upload,
  PanelRightClose,
  CheckCircle2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { Host } from '../types';
import { ScpFileManager } from './ScpFileManager';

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
  themeMode?: 'dark' | 'light';
}

const DARK_TERM_THEME = {
  background: '#09090b',
  foreground: '#e4e4e7',
  cursor: '#34d399',
  cursorAccent: '#09090b',
  selectionBackground: 'rgba(52, 211, 153, 0.25)',
  black: '#18181b',
  red: '#f87171',
  green: '#34d399',
  yellow: '#fbbf24',
  blue: '#60a5fa',
  magenta: '#c084fc',
  cyan: '#22d3ee',
  white: '#e4e4e7',
  brightBlack: '#52525b',
  brightRed: '#fca5a5',
  brightGreen: '#6ee7b7',
  brightYellow: '#fde68a',
  brightBlue: '#93c5fd',
  brightMagenta: '#d8b4fe',
  brightCyan: '#67e8f9',
  brightWhite: '#ffffff',
};

const LIGHT_TERM_THEME = {
  background: '#fafafa',
  foreground: '#18181b',
  cursor: '#059669',
  cursorAccent: '#fafafa',
  selectionBackground: 'rgba(16, 185, 129, 0.22)',
  black: '#18181b',
  red: '#dc2626',
  green: '#059669',
  yellow: '#d97706',
  blue: '#2563eb',
  magenta: '#9333ea',
  cyan: '#0891b2',
  white: '#e4e4e7',
  brightBlack: '#71717a',
  brightRed: '#ef4444',
  brightGreen: '#10b981',
  brightYellow: '#f59e0b',
  brightBlue: '#3b82f6',
  brightMagenta: '#a855f7',
  brightCyan: '#06b6d4',
  brightWhite: '#ffffff',
};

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
  themeMode = 'dark',
}) => {
  const endpoint = host.endpoints?.find(ep => ep.id === endpointId);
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
  const [connectSeq, setConnectSeq] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [detectedCwd, setDetectedCwd] = useState('~');
  const [dragOver, setDragOver] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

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

    cwdRef.current = '~';
    setDetectedCwd('~');
    const term = new Terminal({
      cursorBlink: !readOnly,
      disableStdin: readOnly,
      fontSize: 13.5,
      lineHeight: 1.3,
      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      theme: themeMode === 'light' ? LIGHT_TERM_THEME : DARK_TERM_THEME,
      allowProposedApi: true,
    });

    const fitAddon = new FitAddon();
    const webLinksAddon = new WebLinksAddon();
    term.loadAddon(fitAddon);
    term.loadAddon(webLinksAddon);
    term.open(el);
    fitAddon.fit();

    // Track OSC 7 working directory reports if emitted by the remote shell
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

    return () => {
      disposed = true;
      window.clearTimeout(retryTimer);
      window.clearInterval(pingInterval);
      resizeObserver.disconnect();
      oscDisp.dispose();
      dataDisp.dispose();
      ws.close();
      wsRef.current = null;
      termRef.current = null;
      fitRef.current = null;
      term.dispose();
    };
  }, [host.id, sessionId, endpointId, connectSeq, readOnly, suspended, onTmuxReady]);

  useEffect(() => {
    if (active && fitRef.current && termRef.current) {
      const timer = window.setTimeout(() => {
        fitRef.current?.fit();
        termRef.current?.focus();
        if (wsRef.current?.readyState === WebSocket.OPEN && termRef.current) {
          wsRef.current.send(
            JSON.stringify({
              type: 'resize',
              cols: termRef.current.cols,
              rows: termRef.current.rows,
            })
          );
        }
      }, 40);
      return () => window.clearTimeout(timer);
    }
  }, [active, drawerOpen, suspended, connectSeq]);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme =
        themeMode === 'light' ? LIGHT_TERM_THEME : DARK_TERM_THEME;
    }
  }, [themeMode]);

  const tmuxAction = async (action: 'split-horizontal' | 'split-vertical' | 'next-pane') => {
    if (!tmuxId || readOnly || busy) return;
    setBusy(true);
    try {
      await api.tmux(host.id, endpointId, { action, id: tmuxId });
      termRef.current?.focus();
    } catch (err) {
      setNotice({ ok: false, text: String(err) });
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

  const toggleDrawer = async () => {
    if (drawerOpen) return setDrawerOpen(false);
    setBusy(true);
    try {
      await currentDir();
    } catch (err) {
      setDetectedCwd('~');
      setNotice({ ok: false, text: `已打开主目录，无法同步路径 · ${err}` });
    } finally {
      setBusy(false);
      setDrawerOpen(true);
    }
  };

  const handleTerminalDrop = async (files: FileList | null) => {
    if (!files || !files.length || readOnly || status !== 'connected') return;
    const list = Array.from(files);
    try {
      const targetDir = await currentDir();
      for (let i = 0; i < list.length; i++) {
        setNotice({
          ok: true,
          text: `正在通过 SCP 上传 (${i + 1}/${list.length}) ${list[i].name} → ${targetDir} ...`,
        });
        await api.scpUpload(host.id, targetDir, list[i], endpointId);
      }
      setNotice({
        ok: true,
        text: `已上传 ${list.length} 个文件到 ${targetDir}`,
      });
      window.setTimeout(() => setNotice(null), 4000);
    } catch (err: any) {
      setNotice({
        ok: false,
        text: err?.message || 'SCP 上传失败',
      });
    }
  };

  const statusBadge = {
    connecting: { dot: 'bg-amber-400 animate-pulse', text: '连接中...' },
    connected: { dot: 'bg-emerald-400', text: '已连接' },
    disconnected: { dot: 'bg-red-400', text: '已断开' },
  }[status];

  return (
    <div className="flex h-full flex-col bg-[#09090b]">
      {/* Terminal Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0e0e11] px-3 py-2 text-xs">
        <div className="flex min-w-0 flex-1 basis-52 items-center gap-2">
          <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-zinc-300">
            <span className={`h-2 w-2 rounded-full ${statusBadge.dot}`} />
            {statusBadge.text}
          </span>
          {readOnly && <span className="inline-flex shrink-0 items-center gap-1 text-sky-400"><Eye size={14} />只读</span>}
          {(tmuxId || status === 'connected') && (
            <span className="shrink-0 rounded bg-white/[0.04] px-2 py-1 font-mono text-zinc-300"
              title={tmuxId ? `tmux -L vpscoop attach -t ${tmuxId}` : fallback ? '远端 tmux 不可用，已回退普通 Shell' : '普通 Shell'}>
              {tmuxId ? 'tmux' : fallback ? 'Shell · 回退' : 'Shell'}
            </span>
          )}
          <span className="truncate font-mono text-zinc-400"
            title={autoRoute ? `${host.name} · 自动选路：主地址与 ${host.endpoints?.length} 个备用入口竞速，当前 ${route ? route.label : '探测中'}` : `${host.name} · ${address}`}>
            {autoRoute ? `自动 · ${route ? `${route.label} · ` : ''}` : endpointLabel ? `锁定 ${endpointLabel} · ` : ''}{address}
          </span>
        </div>

        <div className="terminal-tools flex max-w-full shrink-0 flex-wrap items-center gap-1">
          {tmuxId && !readOnly && (
            <>
              <button title="左右分屏" disabled={busy || status !== 'connected'} onClick={() => tmuxAction('split-horizontal')}><Columns2 size={15} /></button>
              <button title="上下分屏" disabled={busy || status !== 'connected'} onClick={() => tmuxAction('split-vertical')}><Rows2 size={15} /></button>
              <button title="切换面板" disabled={busy || status !== 'connected'} onClick={() => tmuxAction('next-pane')}><ArrowRightLeft size={15} /></button>
            </>
          )}
          {!readOnly && (
            <>
              <button onClick={onSessions} title="远程会话管理"><PanelsTopLeft size={15} />会话</button>
              <button disabled={busy} onClick={toggleDrawer} title="SCP 文件管理">
                {drawerOpen ? <PanelRightClose size={15} /> : <FolderOpen size={15} />}SCP
              </button>
            </>
          )}
          <button onClick={() => termRef.current?.clear()} title="清屏"><Trash2 size={15} /></button>
          <button
            disabled={status === 'connecting'}
            onClick={async () => {
              if (!tmuxId) await api.closeSshSession(sessionId).catch(() => {});
              setConnectSeq((s) => s + 1);
            }}
            title={tmuxId ? '重新附加远程会话' : '断开并重新连接'}
          ><RotateCw size={15} />重连</button>
          {tmuxId && <button onClick={onDetach} title="关闭标签并保留远程会话"><Unplug size={15} />{readOnly ? '退出旁观' : '转后台'}</button>}
        </div>
      </div>

      {/* Main Split Area: Terminal + Optional Right SCP Drawer */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Terminal with Drag & Drop Upload */}
        <div
          className="relative min-w-0 flex-1 overflow-hidden"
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

          {notice && (
            <div
              className={`absolute right-4 top-3 z-20 flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs shadow-xl backdrop-blur-sm ${
                notice.ok
                  ? 'border-emerald-500/30 bg-zinc-950/90 text-emerald-300'
                  : 'border-red-500/30 bg-zinc-950/90 text-red-300'
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>{notice.text}</span>
              <button type="button" onClick={() => setNotice(null)}>
                <X className="h-3 w-3 opacity-70 hover:opacity-100" />
              </button>
            </div>
          )}

          {dragOver && (
            <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-emerald-400/70 bg-emerald-500/10 backdrop-blur-xs">
              <div className="rounded-xl bg-zinc-950/90 px-6 py-4 text-center shadow-xl">
                <Upload className="mx-auto mb-2 h-6 w-6 text-emerald-400" />
                <p className="text-sm font-medium text-zinc-100">
                  松开通过 SCP 上传到 <span className="font-mono text-emerald-300">{tmuxId ? '当前 tmux 面板目录' : detectedCwd}</span>
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Collapsible Right-Side SCP File Manager Drawer */}
        {drawerOpen && (
          <div className="h-full w-[420px] max-w-full shrink-0 border-l border-white/[0.08] xl:w-[480px]">
            <ScpFileManager host={host} endpointId={endpointId} initialPath={detectedCwd} compact />
          </div>
        )}
      </div>
    </div>
  );
};
