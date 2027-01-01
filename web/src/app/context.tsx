import * as React from 'react';
import { api } from '../api';
import type {
  AlertEvent, Host, HostEndpoint, HostMetrics, MonitorCapabilities, SSHKey, TmuxSession, WorkspaceTab,
} from '../types';
import { confirm } from '@/components/ui/confirm';
import { toast } from '@/components/ui/toaster';

/**
 * App-wide state and actions. Every view reads hosts/metrics and navigates through useApp();
 * nothing below the shell should fetch the host list or open tabs on its own.
 */

export type View = 'fleet' | 'host' | 'alerts' | 'billing' | 'keys' | 'settings';
export type HostTab = 'overview' | 'processes' | 'containers' | 'ports' | 'network' | 'sessions' | 'billing' | 'settings';
export type SettingsSection = 'general' | 'backup' | 'mcp' | 'security' | 'about';

export interface AuthInfo {
  initialized: boolean;
  unlocked: boolean;
  authenticated: boolean;
  remoteMode?: boolean;
  remoteUrl?: string;
  desktopOS?: string;
  version?: string;
}

export type UpgradeInfo = Awaited<ReturnType<typeof api.checkUpgrade>>;

interface Nav {
  view: View;
  hostId?: string;
  hostTab: HostTab;
  settings: SettingsSection;
  /** Group filter applied to the fleet view. */
  group: string | null;
}

export interface AppContextValue {
  auth: AuthInfo;
  /* data */
  hosts: Host[];
  hostMap: Map<string, Host>;
  keys: SSHKey[];
  metrics: Record<string, HostMetrics>;
  caps: MonitorCapabilities | null;
  monitorConnected: boolean;
  monitorPaused: boolean;
  alertEvents: AlertEvent[];
  upgrade: UpgradeInfo | null;
  loading: boolean;
  error: string;
  refreshHosts: () => Promise<void>;
  refreshKeys: () => Promise<void>;
  refreshAlerts: () => Promise<void>;
  setUpgrade: (u: UpgradeInfo | null) => void;
  toggleMonitorPause: () => Promise<void>;

  /* navigation (home tab) */
  nav: Nav;
  go: (view: View, opts?: Partial<Omit<Nav, 'view'>>) => void;
  openHost: (hostId: string, tab?: HostTab) => void;

  /* workspace tabs */
  tabs: WorkspaceTab[];
  activeTabId: string; // 'main' = the home tab
  setActiveTabId: (id: string) => void;
  openSsh: (host: Host, endpoint?: HostEndpoint, session?: TmuxSession, readOnly?: boolean) => void;
  openScp: (host: Host, endpoint?: HostEndpoint) => void;
  closeTab: (tab: WorkspaceTab) => void;
  rememberTmux: (tabId: string, tmuxId: string) => void;
  renameSessionTabs: (tmuxId: string, title: string) => void;
  removeSessionTabs: (tmuxId: string) => void;
  removeHostTabs: (hostId: string) => void;

  /* global surfaces */
  theme: 'dark' | 'light';
  setTheme: (t: 'dark' | 'light') => void;
  paletteOpen: boolean;
  setPaletteOpen: (o: boolean) => void;
  assistantOpen: boolean;
  setAssistantOpen: (o: boolean) => void;
  /** Open the assistant with a pre-filled prompt. */
  ask: (prompt: string) => void;
  assistantPrompt: string;
  consumeAssistantPrompt: () => void;
  /** Add-host dialog (edit happens in the host view's settings tab). */
  hostEditor: { open: boolean; host: Host | null };
  openHostEditor: (host?: Host | null) => void;
  closeHostEditor: () => void;
  importOpen: boolean;
  setImportOpen: (o: boolean) => void;
  backupOpen: boolean;
  setBackupOpen: (o: boolean) => void;
  bigScreen: boolean;
  setBigScreen: (o: boolean) => void;
  lock: () => Promise<void>;
}

const Ctx = React.createContext<AppContextValue | null>(null);

export function useApp() {
  const v = React.useContext(Ctx);
  if (!v) throw new Error('useApp outside AppProvider');
  return v;
}

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

export function AppProvider({
  auth,
  onLocked,
  children,
}: {
  auth: AuthInfo;
  onLocked: () => void;
  children: React.ReactNode;
}) {
  const [hosts, setHosts] = React.useState<Host[]>([]);
  const [keys, setKeys] = React.useState<SSHKey[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState('');
  const [metrics, setMetrics] = React.useState<Record<string, HostMetrics>>({});
  const [caps, setCaps] = React.useState<MonitorCapabilities | null>(null);
  const [monitorConnected, setMonitorConnected] = React.useState(false);
  const [monitorPaused, setMonitorPaused] = React.useState(false);
  const [alertEvents, setAlertEvents] = React.useState<AlertEvent[]>([]);
  const [upgrade, setUpgrade] = React.useState<UpgradeInfo | null>(null);

  const [nav, setNav] = React.useState<Nav>({ view: 'fleet', hostTab: 'overview', settings: 'general', group: null });
  const [tabs, setTabs] = React.useState<WorkspaceTab[]>([]);
  const [activeTabId, setActiveTabId] = React.useState('main');
  const tabsLoaded = React.useRef(false);

  const [theme, setTheme] = React.useState<'dark' | 'light'>(() =>
    localStorage.getItem('vpscoop-theme') === 'dark' ? 'dark' : 'light',
  );
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [assistantOpen, setAssistantOpen] = React.useState(false);
  const [assistantPrompt, setAssistantPrompt] = React.useState('');
  const [hostEditor, setHostEditor] = React.useState<{ open: boolean; host: Host | null }>({ open: false, host: null });
  const [importOpen, setImportOpen] = React.useState(false);
  const [backupOpen, setBackupOpen] = React.useState(false);
  const [bigScreen, setBigScreen] = React.useState(false);

  /* ---------- data ---------- */

  const refreshHosts = React.useCallback(async () => {
    try {
      setHosts(await api.listHosts());
      setError('');
    } catch (err: any) {
      setError(err?.message || '加载主机列表失败');
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshKeys = React.useCallback(async () => {
    try {
      setKeys(await api.listKeys());
    } catch {
      /* non-fatal */
    }
  }, []);

  const refreshAlerts = React.useCallback(async () => {
    try {
      setAlertEvents(await api.listAlertEvents());
    } catch {
      /* alerts unsupported in some modes */
    }
  }, []);

  React.useEffect(() => {
    refreshHosts();
    refreshKeys();
    refreshAlerts();
    api.checkUpgrade().then(setUpgrade).catch(() => {});
    api
      .getWorkspaceTabs()
      .then((res) => {
        if (Array.isArray(res.tabs)) setTabs(res.tabs);
        if (res.activeTabId) setActiveTabId(res.activeTabId);
      })
      .catch(() => {})
      .finally(() => {
        tabsLoaded.current = true;
      });
    const t = window.setInterval(refreshAlerts, 60_000);
    return () => window.clearInterval(t);
  }, [refreshHosts, refreshKeys, refreshAlerts]);

  // Persist tabs (debounced, and flushed with keepalive on pagehide).
  React.useEffect(() => {
    if (!tabsLoaded.current) return;
    let pending = true;
    const save = (event?: PageTransitionEvent) => {
      if (!pending) return;
      pending = false;
      api.saveWorkspaceTabs(tabs, activeTabId, !!event).catch(() => {});
    };
    const timer = window.setTimeout(save, 200);
    window.addEventListener('pagehide', save);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', save);
    };
  }, [tabs, activeTabId]);

  // Live metrics over SSE.
  React.useEffect(() => {
    const es = new EventSource('/api/monitor/stream');
    es.onopen = () => setMonitorConnected(true);
    es.onerror = () => setMonitorConnected(false);
    es.addEventListener('snapshot', (e: MessageEvent) => {
      try {
        const snap = JSON.parse(e.data);
        if (snap.capabilities) setCaps(snap.capabilities);
        if (typeof snap.paused === 'boolean') setMonitorPaused(snap.paused);
        if (Array.isArray(snap.metrics)) {
          const next: Record<string, HostMetrics> = {};
          snap.metrics.forEach((m: HostMetrics) => (next[m.hostId] = m));
          setMetrics(next);
        }
      } catch {
        /* ignore malformed event */
      }
    });
    es.addEventListener('metric', (e: MessageEvent) => {
      try {
        const m: HostMetrics = JSON.parse(e.data);
        setMetrics((prev) => ({ ...prev, [m.hostId]: m }));
      } catch {
        /* ignore */
      }
    });
    return () => {
      es.close();
      setMonitorConnected(false);
    };
  }, []);

  const toggleMonitorPause = React.useCallback(async () => {
    const next = !monitorPaused;
    try {
      await api.setMonitorPaused(next);
      setMonitorPaused(next);
    } catch (err: any) {
      toast.error(err?.message || '切换采集状态失败');
    }
  }, [monitorPaused]);

  /* ---------- theme ---------- */

  React.useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('light', theme === 'light');
    root.classList.toggle('dark', theme === 'dark');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f4f4f5' : '#09090b');
    localStorage.setItem('vpscoop-theme', theme);
  }, [theme]);

  /* ---------- navigation ---------- */

  const go = React.useCallback((view: View, opts?: Partial<Omit<Nav, 'view'>>) => {
    setNav((n) => ({ ...n, ...opts, view }));
    setActiveTabId('main');
  }, []);

  const openHost = React.useCallback(
    (hostId: string, tab: HostTab = 'overview') => go('host', { hostId, hostTab: tab }),
    [go],
  );

  /* ---------- tabs ---------- */

  const openSsh = React.useCallback(
    (host: Host, endpoint?: HostEndpoint, session?: TmuxSession, readOnly = false) => {
      if (session) {
        const existing = tabs.find((t) => t.tmuxId === session.id && !!t.readOnly === readOnly);
        if (existing) return setActiveTabId(existing.id);
      }
      const id = 'ssh-' + randomId();
      const epLabel = endpoint ? endpoint.label || endpoint.host : undefined;
      setTabs((prev) => [
        ...prev,
        {
          id,
          kind: 'ssh',
          tmuxId: session?.id,
          readOnly,
          hostId: host.id,
          endpointId: endpoint?.id,
          endpointLabel: epLabel,
          title: session?.label || (epLabel ? `${host.name} (${epLabel})` : host.name),
          subtitle: `${host.username}@${endpoint ? endpoint.host : host.host}`,
        },
      ]);
      setActiveTabId(id);
    },
    [tabs],
  );

  const openScp = React.useCallback(
    (host: Host, endpoint?: HostEndpoint) => {
      const existing = tabs.find((t) => t.kind === 'scp' && t.hostId === host.id && (t.endpointId || '') === (endpoint?.id || ''));
      if (existing) return setActiveTabId(existing.id);
      const id = `scp-${host.id}-${endpoint?.id || 'primary'}-${Date.now()}`;
      const epLabel = endpoint ? endpoint.label || endpoint.host : undefined;
      setTabs((prev) => [
        ...prev,
        {
          id,
          kind: 'scp',
          hostId: host.id,
          endpointId: endpoint?.id,
          endpointLabel: epLabel,
          title: epLabel ? `${host.name} (${epLabel})` : host.name,
          subtitle: endpoint ? endpoint.host : host.host,
        },
      ]);
      setActiveTabId(id);
    },
    [tabs],
  );

  const removeTabs = React.useCallback(
    (matches: (t: WorkspaceTab) => boolean) => {
      setTabs((prev) => {
        const remaining = prev.filter((t) => !matches(t));
        setActiveTabId((cur) => (prev.some((t) => t.id === cur && matches(t)) ? remaining.at(-1)?.id || 'main' : cur));
        return remaining;
      });
    },
    [],
  );

  const removeSessionTabs = React.useCallback((tmuxId: string) => removeTabs((t) => t.tmuxId === tmuxId), [removeTabs]);
  const removeHostTabs = React.useCallback((hostId: string) => removeTabs((t) => t.hostId === hostId), [removeTabs]);

  /**
   * Closing a tmux-backed tab never kills the session: it moves to the background and the toast
   * offers to end it. Plain shells and file tabs just close.
   */
  const closeTab = React.useCallback(
    (tab: WorkspaceTab) => {
      if (tab.kind === 'ssh' && !tab.tmuxId) api.closeSshSession(tab.id).catch(() => {});
      removeTabs((t) => t.id === tab.id);
      if (tab.tmuxId && !tab.readOnly) {
        const tmuxId = tab.tmuxId;
        toast('会话已转入后台', {
          description: `「${tab.title}」仍在远端运行，可在主机的「会话」里恢复。`,
          action: {
            label: '结束会话',
            onClick: async () => {
              const ok = await confirm({
                title: `结束会话「${tab.title}」？`,
                description: '其中所有分屏和运行中的程序都会被关闭，无法恢复。',
                confirmText: '结束会话',
                destructive: true,
              });
              if (!ok) return;
              try {
                await api.tmux(tab.hostId, tab.endpointId, { action: 'kill', id: tmuxId, confirm: true });
                removeSessionTabs(tmuxId);
                toast.success('会话已结束');
              } catch (err: any) {
                toast.error(err?.message || '结束会话失败');
              }
            },
          },
        });
      }
    },
    [removeTabs, removeSessionTabs],
  );

  const rememberTmux = React.useCallback((tabId: string, tmuxId: string) => {
    setTabs((prev) =>
      prev.some((t) => t.id === tabId && t.tmuxId !== tmuxId) ? prev.map((t) => (t.id === tabId ? { ...t, tmuxId } : t)) : prev,
    );
  }, []);

  const renameSessionTabs = React.useCallback((tmuxId: string, title: string) => {
    setTabs((prev) => prev.map((t) => (t.tmuxId === tmuxId ? { ...t, title } : t)));
  }, []);

  /* ---------- misc ---------- */

  const ask = React.useCallback((prompt: string) => {
    setAssistantPrompt(prompt);
    setAssistantOpen(true);
  }, []);

  const lock = React.useCallback(async () => {
    try {
      await api.saveWorkspaceTabs(tabs, activeTabId).catch(() => {});
      await api.authLock();
    } finally {
      setTabs([]);
      onLocked();
    }
  }, [tabs, activeTabId, onLocked]);

  const hostMap = React.useMemo(() => new Map(hosts.map((h) => [h.id, h])), [hosts]);

  const value: AppContextValue = {
    auth, hosts, hostMap, keys, metrics, caps, monitorConnected, monitorPaused, alertEvents, upgrade, loading, error,
    refreshHosts, refreshKeys, refreshAlerts, setUpgrade, toggleMonitorPause,
    nav, go, openHost,
    tabs, activeTabId, setActiveTabId, openSsh, openScp, closeTab, rememberTmux, renameSessionTabs, removeSessionTabs, removeHostTabs,
    theme, setTheme, paletteOpen, setPaletteOpen, assistantOpen, setAssistantOpen, ask, assistantPrompt,
    consumeAssistantPrompt: () => setAssistantPrompt(''),
    hostEditor, openHostEditor: (host = null) => setHostEditor({ open: true, host }), closeHostEditor: () => setHostEditor((s) => ({ ...s, open: false })),
    importOpen, setImportOpen, backupOpen, setBackupOpen, bigScreen, setBigScreen, lock,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
