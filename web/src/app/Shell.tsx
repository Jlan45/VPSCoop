import * as React from 'react';
import {
  Bell, FolderOpen, KeyRound, Lock, Menu, Moon, Receipt, Search, Server, Settings, Sparkles, SquareTerminal, Sun, X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmHost } from '@/components/ui/confirm';
import { Toaster } from '@/components/ui/toaster';
import { Badge, Kbd, StatusDot, hostStatus, isExpiring, isMac, modKey, type Status } from '@/components/ops';
import { cn } from '@/lib/cn';
import type { WorkspaceTab } from '../types';
import { useApp, type View } from './context';
import { CommandPalette } from './CommandPalette';
import { FleetView } from '../views/FleetView';

const HostView = React.lazy(() => import('../views/host/HostView').then((m) => ({ default: m.HostView })));
const AlertsView = React.lazy(() => import('../views/AlertsView').then((m) => ({ default: m.AlertsView })));
const BillingView = React.lazy(() => import('../views/BillingView').then((m) => ({ default: m.BillingView })));
const KeysView = React.lazy(() => import('../views/KeysView').then((m) => ({ default: m.KeysView })));
const SettingsView = React.lazy(() => import('../views/SettingsView').then((m) => ({ default: m.SettingsView })));
const BigScreen = React.lazy(() => import('../views/BigScreen').then((m) => ({ default: m.BigScreen })));

const TerminalView = React.lazy(() => import('../components/TerminalView').then((m) => ({ default: m.TerminalView })));
const ScpFileManager = React.lazy(() => import('../components/ScpFileManager').then((m) => ({ default: m.ScpFileManager })));
const AgentDrawer = React.lazy(() => import('../components/AgentDrawer').then((m) => ({ default: m.AgentDrawer })));
const HostModal = React.lazy(() => import('../components/HostModal').then((m) => ({ default: m.HostModal })));
const ImportModal = React.lazy(() => import('../components/ImportModal').then((m) => ({ default: m.ImportModal })));
const BackupModal = React.lazy(() => import('../components/BackupModal').then((m) => ({ default: m.BackupModal })));

const viewMeta: Record<View, { label: string; icon: React.ReactNode }> = {
  fleet: { label: '主机', icon: <Server /> },
  host: { label: '主机', icon: <Server /> },
  alerts: { label: '告警', icon: <Bell /> },
  billing: { label: '账单', icon: <Receipt /> },
  keys: { label: '密钥', icon: <KeyRound /> },
  settings: { label: '设置', icon: <Settings /> },
};

export function Shell() {
  const app = useApp();
  const { nav, hosts, metrics, tabs, activeTabId } = app;
  const [mobileNav, setMobileNav] = React.useState(false);
  const searchRef = React.useRef<HTMLInputElement>(null);

  const isMacDesktop = React.useMemo(() => {
    const p = new URLSearchParams(location.search).get('desktop');
    if (p === 'darwin') sessionStorage.setItem('vpscoop-desktop-os', 'darwin');
    return sessionStorage.getItem('vpscoop-desktop-os') === 'darwin' || app.auth.desktopOS === 'darwin';
  }, [app.auth.desktopOS]);

  // Global shortcuts.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const inTerminal = !!el.closest('.xterm');
      // Ctrl+K / Ctrl+J are shell keys; inside a terminal only ⌘ on macOS is ours.
      if (inTerminal && !(isMac && e.metaKey)) return;
      const typing = /INPUT|TEXTAREA|SELECT/.test(el.tagName) || el.isContentEditable || inTerminal;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        app.setPaletteOpen(!app.paletteOpen);
      } else if (mod && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        app.setAssistantOpen(!app.assistantOpen);
      } else if (!typing && !mod && e.key === '/' && activeTabId === 'main' && nav.view === 'fleet') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    // Capture phase so xterm doesn't swallow ⌘K/⌘J first.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [app, activeTabId, nav.view]);

  React.useEffect(() => setMobileNav(false), [nav, activeTabId]);

  const homeHost = nav.view === 'host' && nav.hostId ? app.hostMap.get(nav.hostId) : undefined;
  const homeLabel = homeHost?.name ?? (nav.view === 'fleet' && nav.group ? nav.group : viewMeta[nav.view].label);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-app text-fg antialiased">
      <div className="flex min-h-0 flex-1">
        {mobileNav && <div className="fixed inset-0 z-40 bg-black/60 md:hidden" onClick={() => setMobileNav(false)} />}
        <Sidebar macTitleBar={isMacDesktop} className={cn(mobileNav ? 'fixed inset-y-0 left-0 z-50 flex' : 'hidden md:flex')} />

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Tab bar */}
          <header className="flex h-10 shrink-0 items-stretch border-b border-border bg-surface" onMouseDown={isMacDesktop ? dragWindow : undefined}>
            <button className="flex w-10 shrink-0 items-center justify-center border-r border-border text-fg-muted md:hidden" onClick={() => setMobileNav(true)} aria-label="菜单">
              <Menu className="size-4" />
            </button>
            <div className="flex min-w-0 flex-1 items-stretch overflow-x-auto">
              <TabButton active={activeTabId === 'main'} onClick={() => app.setActiveTabId('main')} icon={viewMeta[nav.view].icon} label={homeLabel} />
              {tabs.map((t) => {
                const h = app.hostMap.get(t.hostId);
                if (!h) return null;
                return (
                  <TabButton
                    key={t.id}
                    active={activeTabId === t.id}
                    onClick={() => app.setActiveTabId(t.id)}
                    onClose={() => app.closeTab(t)}
                    icon={t.kind === 'ssh' ? <SquareTerminal /> : <FolderOpen />}
                    label={
                      <>
                        {t.title}
                        {t.readOnly && <span className="text-fg-subtle"> · 只读</span>}
                      </>
                    }
                    title={`${t.subtitle}${t.kind === 'scp' ? ' · 文件' : ''}`}
                    dot={hostStatus(metrics[t.hostId])}
                  />
                );
              })}
            </div>
            <div className="flex shrink-0 items-center gap-1 border-l border-border px-2">
              <Button size="sm" variant={app.assistantOpen ? 'secondary' : 'ghost'} onClick={() => app.setAssistantOpen(!app.assistantOpen)}>
                <Sparkles /> <span className="max-sm:hidden">助手</span> <Kbd className="ml-0.5 max-sm:hidden">{modKey('J')}</Kbd>
              </Button>
            </div>
          </header>

          <div className="flex min-h-0 flex-1">
            <main className="flex min-w-0 flex-1 flex-col">
              {activeTabId === 'main' && (
                <React.Suspense fallback={<div className="flex-1" />}>
                  {nav.view === 'fleet' && <FleetView searchRef={searchRef} />}
                  {nav.view === 'host' && <HostView />}
                  {nav.view === 'alerts' && <AlertsView />}
                  {nav.view === 'billing' && <BillingView />}
                  {nav.view === 'keys' && <KeysView />}
                  {nav.view === 'settings' && <SettingsView />}
                </React.Suspense>
              )}
              {/* Workspace tabs stay mounted so terminals keep their connection while hidden. */}
              {tabs.map((t) => (
                <WorkspacePane key={t.id} tab={t} active={activeTabId === t.id} />
              ))}
            </main>
            {app.assistantOpen && (
              <React.Suspense fallback={null}>
                <AgentDrawer
                  open
                  onClose={() => app.setAssistantOpen(false)}
                  hosts={hosts}
                  onHostsChanged={app.refreshHosts}
                  initialPrompt={app.assistantPrompt}
                  onConsumeInitialPrompt={app.consumeAssistantPrompt}
                />
              </React.Suspense>
            )}
          </div>

          <StatusBar />
        </div>
      </div>

      <React.Suspense fallback={null}>
        {app.hostEditor.open && (
          <HostModal
            open
            host={app.hostEditor.host}
            savedKeys={app.keys}
            onClose={app.closeHostEditor}
            onSave={async (input, id) => {
              const { api } = await import('../api');
              if (id) await api.updateHost(id, input);
              else await api.createHost(input);
              await app.refreshHosts();
            }}
          />
        )}
        {app.importOpen && <ImportModal open savedKeys={app.keys} onClose={() => app.setImportOpen(false)} onImported={app.refreshHosts} />}
        {app.backupOpen && (
          <BackupModal
            open
            onClose={() => app.setBackupOpen(false)}
            onRestored={async () => {
              await app.refreshHosts();
              await app.refreshKeys();
            }}
          />
        )}
      </React.Suspense>
      {app.bigScreen && (
        <React.Suspense fallback={null}>
          <BigScreen />
        </React.Suspense>
      )}
      <CommandPalette />
      <ConfirmHost />
      <Toaster theme={app.theme} />
    </div>
  );
}

function WorkspacePane({ tab, active }: { tab: WorkspaceTab; active: boolean }) {
  const app = useApp();
  const host = app.hostMap.get(tab.hostId);
  if (!host) return null;
  return (
    <div className={active ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
      <React.Suspense fallback={<div className="flex flex-1 items-center justify-center text-xs text-fg-subtle">正在加载…</div>}>
        {tab.kind === 'ssh' ? (
          <TerminalView
            host={host}
            sessionId={tab.id}
            endpointId={tab.endpointId}
            endpointLabel={tab.endpointLabel}
            active={active}
            themeMode={app.theme}
            tmuxId={tab.tmuxId}
            readOnly={tab.readOnly}
            onTmuxReady={app.rememberTmux}
            onSessions={() => app.openHost(host.id, 'sessions')}
            onDetach={() => app.closeTab(tab)}
          />
        ) : (
          <ScpFileManager host={host} endpointId={tab.endpointId} onOpenSsh={(h) => app.openSsh(h)} />
        )}
      </React.Suspense>
    </div>
  );
}

/* ---------------- Sidebar ---------------- */

/** Frameless macOS window: empty chrome drags the window (the page is served over HTTP, so no Wails runtime JS). */
function dragWindow(e: React.MouseEvent) {
  if (e.button !== 0 || (e.target as HTMLElement).closest('button, a, input, textarea, select, [role="tab"]')) return;
  (window as any).webkit?.messageHandlers?.external?.postMessage?.('drag');
}

function Sidebar({ className, macTitleBar }: { className?: string; macTitleBar?: boolean }) {
  const app = useApp();
  const { nav, hosts, metrics, activeTabId } = app;
  const home = activeTabId === 'main';

  const groups = React.useMemo(() => {
    const map = new Map<string, typeof hosts>();
    hosts.forEach((h) => {
      const g = h.groupName || '未分组';
      map.set(g, [...(map.get(g) ?? []), h]);
    });
    return [...map.entries()].sort(([a], [b]) => (a === '未分组' ? 1 : b === '未分组' ? -1 : a.localeCompare(b)));
  }, [hosts]);

  const recent = React.useMemo(
    () =>
      [...hosts]
        .filter((h) => h.lastConnectedAt)
        .sort((a, b) => b.lastConnectedAt.localeCompare(a.lastConnectedAt))
        .slice(0, 6),
    [hosts],
  );

  const dayAgo = Date.now() - 86_400_000;
  const alertCount = app.alertEvents.filter((e) => e.severity !== 'info' && e.createdAt * (e.createdAt < 1e12 ? 1000 : 1) > dayAgo).length;
  const expiring = hosts.filter(isExpiring).length;

  const worst = (list: typeof hosts): Status => {
    const s = list.map((h) => hostStatus(metrics[h.id]));
    return s.includes('offline') ? 'offline' : s.includes('warn') ? 'warn' : s.includes('online') ? 'online' : 'unknown';
  };

  return (
    <aside className={cn('w-56 shrink-0 flex-col border-r border-border bg-surface', className)}>
      {/* macOS: the traffic lights float over this strip, which also drags the window. */}
      {macTitleBar && <div className="h-7 shrink-0 select-none" onMouseDown={dragWindow} />}
      <div className={cn('flex h-12 items-center gap-2 px-4', macTitleBar && 'h-10 select-none')} onMouseDown={macTitleBar ? dragWindow : undefined}>
        <span className="flex size-6 items-center justify-center rounded bg-primary font-mono text-[11px] font-bold text-primary-fg">V</span>
        <span className="text-[13px] font-semibold">VPSCoop</span>
        {app.auth.remoteMode && <Badge tone="info" className="ml-auto">远程</Badge>}
      </div>

      <div className="px-3 pb-2">
        <button
          onClick={() => app.setPaletteOpen(true)}
          className="flex h-8 w-full items-center gap-2 rounded-md border border-border bg-field px-2.5 text-xs text-fg-subtle hover:border-border-strong"
        >
          <Search className="size-3.5" />
          搜索或跳转…
          <Kbd className="ml-auto">{modKey('K')}</Kbd>
        </button>
      </div>

      <nav className="grid gap-px px-3 py-1">
        <NavItem icon={<Server />} label="主机" count={hosts.length} active={home && (nav.view === 'fleet' || nav.view === 'host') && !nav.group} onClick={() => app.go('fleet', { group: null })} />
        <NavItem icon={<Bell />} label="告警" badge={alertCount ? <Badge tone="danger" className="h-4 px-1 text-[10px]">{alertCount}</Badge> : null} active={home && nav.view === 'alerts'} onClick={() => app.go('alerts')} />
        <NavItem icon={<Receipt />} label="账单" badge={expiring ? <Badge tone="warning" className="h-4 px-1 text-[10px]">{expiring}</Badge> : null} active={home && nav.view === 'billing'} onClick={() => app.go('billing')} />
        <NavItem icon={<KeyRound />} label="密钥" count={app.keys.length} active={home && nav.view === 'keys'} onClick={() => app.go('keys')} />
        <NavItem icon={<Settings />} label="设置" active={home && nav.view === 'settings'} onClick={() => app.go('settings')} />
      </nav>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {groups.length > 1 && (
          <>
            <SideHeading>分组</SideHeading>
            <div className="grid gap-px px-3">
              {groups.map(([g, list]) => {
                const bad = list.filter((h) => ['offline', 'warn'].includes(hostStatus(metrics[h.id]))).length;
                return (
                  <button
                    key={g}
                    onClick={() => app.go('fleet', { group: g })}
                    className={cn(
                      'flex h-7 items-center gap-2 rounded-md px-2 text-[13px]',
                      home && nav.view === 'fleet' && nav.group === g ? 'bg-active text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg',
                    )}
                  >
                    <StatusDot status={worst(list)} className="size-1.5" />
                    <span className="truncate">{g}</span>
                    <span className="ml-auto text-[11px] tabular-nums text-fg-subtle" title={bad ? `${bad} 台异常` : undefined}>{list.length}</span>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {recent.length > 0 && (
          <>
            <SideHeading>最近连接</SideHeading>
            <div className="grid gap-px px-3 pb-3">
              {recent.map((h) => (
                <button
                  key={h.id}
                  onClick={() => app.openSsh(h)}
                  title={`${h.username}@${h.host}`}
                  className="group flex h-7 items-center gap-2 rounded-md px-2 text-[13px] text-fg-muted hover:bg-hover hover:text-fg"
                >
                  <StatusDot status={hostStatus(metrics[h.id])} className="size-1.5" />
                  <span className="truncate">{h.name}</span>
                  <SquareTerminal className="ml-auto size-3.5 shrink-0 opacity-0 group-hover:opacity-60" />
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="flex items-center gap-1 border-t border-border p-2">
        <Button size="icon" variant="ghost" title="锁定" onClick={() => app.lock()}><Lock /></Button>
        <Button size="icon" variant="ghost" title="切换主题" onClick={() => app.setTheme(app.theme === 'dark' ? 'light' : 'dark')}>
          {app.theme === 'dark' ? <Sun /> : <Moon />}
        </Button>
        <button
          onClick={() => app.go('settings', { settings: 'about' })}
          className="ml-auto flex items-center gap-1.5 rounded px-1.5 py-1 text-[11px] text-fg-subtle hover:bg-hover"
          title={app.upgrade?.hasUpdate ? `可升级到 ${app.upgrade.latestVersion}` : '版本'}
        >
          {app.upgrade?.currentVersion || app.auth.version || ''}
          {app.upgrade?.hasUpdate && <span className="size-1.5 rounded-full bg-info" />}
        </button>
      </div>
    </aside>
  );
}

function NavItem({ icon, label, count, badge, active, onClick }: { icon: React.ReactNode; label: string; count?: number; badge?: React.ReactNode; active?: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] [&>svg]:size-4',
        active ? 'bg-active font-medium text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg',
      )}
    >
      {icon}
      {label}
      <span className="ml-auto">{badge ?? (count !== undefined && <span className="text-[11px] tabular-nums text-fg-subtle">{count}</span>)}</span>
    </button>
  );
}

function SideHeading({ children }: { children: React.ReactNode }) {
  return <div className="px-5 pt-5 pb-1.5 text-[11px] font-medium text-fg-subtle">{children}</div>;
}

function TabButton({
  active, onClick, onClose, icon, label, dot, title,
}: {
  active: boolean;
  onClick: () => void;
  onClose?: () => void;
  icon: React.ReactNode;
  label: React.ReactNode;
  dot?: Status;
  title?: string;
}) {
  return (
    <div
      role="tab"
      aria-selected={active}
      title={title}
      onClick={onClick}
      onAuxClick={(e) => e.button === 1 && onClose?.()}
      className={cn(
        'group relative flex max-w-56 shrink-0 cursor-default items-center gap-2 border-r border-border pr-2 pl-3 text-xs [&>svg]:size-3.5 [&>svg]:shrink-0',
        active ? 'bg-app text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg',
      )}
    >
      {active && <span className="absolute inset-x-0 -bottom-px h-px bg-app" />}
      {active && <span className="absolute inset-x-0 top-0 h-0.5 bg-fg" />}
      {icon}
      <span className="truncate">{label}</span>
      {dot && dot !== 'online' && <StatusDot status={dot} className="size-1.5" />}
      {onClose ? (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          className={cn('ml-1 rounded p-0.5 text-fg-subtle hover:bg-active hover:text-fg', !active && 'opacity-0 group-hover:opacity-100')}
          title="关闭（tmux 会话转入后台）"
        >
          <X className="size-3" />
        </button>
      ) : (
        <span className="w-1" />
      )}
    </div>
  );
}

/* ---------------- Status bar ---------------- */

function StatusBar() {
  const app = useApp();
  const online = app.hosts.filter((h) => app.metrics[h.id]?.online).length;
  const mode = app.caps?.mode;
  return (
    <footer className="flex h-6 shrink-0 items-center gap-4 border-t border-border bg-surface px-3 text-[11px] text-fg-subtle max-sm:hidden">
      <button onClick={app.toggleMonitorPause} className="flex items-center gap-1.5 hover:text-fg" title={app.monitorPaused ? '点击恢复采集' : '点击暂停采集'}>
        <span className={cn('size-1.5 rounded-full', !app.monitorConnected ? 'bg-fg-subtle' : app.monitorPaused ? 'bg-warning' : 'animate-pulse bg-success')} />
        {!app.monitorConnected ? '监控未连接' : app.monitorPaused ? '采集已暂停' : '采集中'}
      </button>
      <span>{online}/{app.hosts.length} 在线</span>
      {mode && <span>{mode === 'server' ? '服务端常驻采集' : mode === 'desktop-remote' ? '远程数据源' : '本地按需采集'}</span>}
      {app.auth.remoteMode && app.auth.remoteUrl && <span className="truncate">数据源 {app.auth.remoteUrl}</span>}
    </footer>
  );
}
