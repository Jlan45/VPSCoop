import * as React from 'react';
import { Bell, CloudUpload, HardDriveDownload, Lock, MonitorCog, Moon, Pause, Play, Plug, ShieldCheck, Sparkles, Sun } from 'lucide-react';
import { useApp, type SettingsSection } from '@/app/context';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { confirm } from '@/components/ui/confirm';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { Badge, Kbd, Segmented, modKey } from '@/components/ops';
import { cn } from '@/lib/cn';
import { api } from '../api';
import { AboutSection } from './settings-about';
import { Row, SectionHead } from './settings-layout';
import { McpSection } from './settings-mcp';

const NAV: { id: SettingsSection; label: string; icon: React.ReactNode }[] = [
  { id: 'general', label: '通用', icon: <MonitorCog /> },
  { id: 'backup', label: '备份与同步', icon: <CloudUpload /> },
  { id: 'mcp', label: 'MCP 接入', icon: <Plug /> },
  { id: 'security', label: '安全', icon: <ShieldCheck /> },
  { id: 'about', label: '版本与升级', icon: <Sparkles /> },
];

export function SettingsView() {
  const { nav, go, upgrade } = useApp();
  const s = nav.settings;
  return (
    <div className="flex min-h-0 flex-1">
      <nav className="w-52 shrink-0 border-r border-border p-3 max-md:w-40">
        <div className="px-2 pt-2 pb-3 text-lg font-semibold tracking-tight">设置</div>
        {NAV.map((n) => (
          <button
            key={n.id}
            onClick={() => go('settings', { settings: n.id })}
            aria-current={s === n.id ? 'page' : undefined}
            className={cn(
              'flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] [&_svg]:size-3.5',
              s === n.id ? 'bg-active text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg',
            )}
          >
            {n.icon}
            {n.label}
            {n.id === 'about' && upgrade?.hasUpdate && <span className="ml-auto size-1.5 rounded-full bg-info" title="有新版本" />}
          </button>
        ))}
      </nav>
      <div className="min-w-0 flex-1 overflow-auto">
        <div className="mx-auto grid max-w-2xl gap-6 p-8" key={s}>
          {s === 'general' && <GeneralSection />}
          {s === 'backup' && <BackupSection />}
          {s === 'mcp' && <McpSection />}
          {s === 'security' && <SecuritySection />}
          {s === 'about' && <AboutSection />}
        </div>
      </div>
    </div>
  );
}

const MODE_LABEL = {
  server: '服务端常驻采集',
  'desktop-remote': '远程服务端流 · 本地出口透视',
  'desktop-local': '本地按需采集（闲置 30 秒释放）',
} as const;

function GeneralSection() {
  const { theme, setTheme, auth, caps, monitorPaused, toggleMonitorPause, go, setAssistantOpen } = useApp();
  const [agent, setAgent] = React.useState<Awaited<ReturnType<typeof api.agentStatus>> | null>(null);
  const [agentErr, setAgentErr] = React.useState('');
  const [ts, setTs] = React.useState<boolean | null>(null);
  const [tsOpen, setTsOpen] = React.useState(false);
  const [pausing, setPausing] = React.useState(false);

  React.useEffect(() => {
    api.agentStatus().then(setAgent).catch((e: any) => setAgentErr(e?.message || '无法获取状态'));
    api.getTailscaleSetting().then((r) => setTs(r.hasAuthKey)).catch(() => setTs(null));
  }, []);

  const clearTs = async () => {
    const ok = await confirm({
      title: '清除已保存的 Tailscale Auth Key？',
      description: '之后为主机接入 Tailscale 时需要重新输入 Auth Key。',
      confirmText: '清除',
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.saveTailscaleSetting('');
      setTs(false);
      toast.success('已清除 Tailscale Auth Key');
    } catch (e: any) {
      toast.error(e?.message || '清除失败');
    }
  };

  return (
    <>
      <SectionHead title="通用" />
      <Row title="主题" desc="界面配色，保存在本浏览器">
        <Segmented
          value={theme}
          onChange={setTheme}
          options={[
            { value: 'dark', label: <><Moon className="size-3" /> 深色</> },
            { value: 'light', label: <><Sun className="size-3" /> 浅色</> },
          ]}
        />
      </Row>
      <Row
        title="数据源"
        desc={auth.remoteMode ? <>远程服务 <span className="font-mono">{auth.remoteUrl || '—'}</span> · SSH 与 AI 助手在本地运行</> : '本机数据库'}
      >
        {auth.remoteMode ? <Badge tone="info">远程</Badge> : <Badge tone="outline">本地</Badge>}
      </Row>
      {auth.desktopOS && <Row title="运行环境" desc={`桌面端 · ${auth.desktopOS}`} />}
      <Row
        title="监控采集"
        desc={caps ? `${MODE_LABEL[caps.mode]}${monitorPaused ? ' · 已暂停' : ''}` : '等待监控流连接…'}
      >
        <Button
          size="sm"
          loading={pausing}
          onClick={async () => {
            setPausing(true);
            await toggleMonitorPause();
            setPausing(false);
          }}
        >
          {!pausing && (monitorPaused ? <Play /> : <Pause />)} {monitorPaused ? '恢复采集' : '暂停采集'}
        </Button>
        <Button size="sm" onClick={() => go('alerts')}><Bell /> 告警设置</Button>
      </Row>
      <Row
        title="AI 助手 (pi)"
        desc={
          agentErr ? agentErr
          : !agent ? '检查中…'
          : agent.available ? <>已就绪{agent.piPath && <> · <span className="font-mono">{agent.piPath}</span></>}{agent.running && ' · 运行中'}</>
          : agent.error || '未找到 pi，可在服务端安装后使用'
        }
      >
        {agent && !agent.available && <Badge tone="warning">不可用</Badge>}
        <Button size="sm" onClick={() => setAssistantOpen(true)}><Sparkles /> 打开 <Kbd>{modKey('J')}</Kbd></Button>
      </Row>
      <Row title="Tailscale Auth Key" desc="为主机一键接入 Tailscale 时默认使用，加密保存">
        {ts === null ? <span className="text-xs text-fg-subtle">—</span> : ts ? <Badge tone="success">已保存</Badge> : <Badge tone="outline">未保存</Badge>}
        <Button size="sm" onClick={() => setTsOpen(true)}>{ts ? '替换' : '设置'}</Button>
        {ts && <Button size="sm" variant="danger-ghost" onClick={clearTs}>清除</Button>}
      </Row>
      <Row title="快捷键">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted">
          <span className="flex items-center gap-1"><Kbd>{modKey('K')}</Kbd> 命令面板</span>
          <span className="flex items-center gap-1"><Kbd>{modKey('J')}</Kbd> AI 助手</span>
          <span className="flex items-center gap-1"><Kbd>/</Kbd> 搜索主机</span>
        </span>
      </Row>
      <TailscaleKeyDialog open={tsOpen} onOpenChange={setTsOpen} onSaved={() => setTs(true)} />
    </>
  );
}

function TailscaleKeyDialog({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  const [key, setKey] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [err, setErr] = React.useState('');
  React.useEffect(() => {
    if (open) {
      setKey('');
      setErr('');
    }
  }, [open]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!key.trim()) return setErr('请输入 Auth Key');
    setSaving(true);
    try {
      await api.saveTailscaleSetting(key.trim());
      toast.success('已保存 Tailscale Auth Key');
      onSaved();
      onOpenChange(false);
    } catch (e: any) {
      setErr(e?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Tailscale Auth Key</DialogTitle>
          <DialogDescription>在 Tailscale 管理后台生成可复用的 Auth Key。</DialogDescription>
        </DialogHeader>
        <form id="ts-key" onSubmit={save} className="contents">
          <DialogBody className="grid gap-3">
            {err && <Callout tone="danger">{err}</Callout>}
            <Field label="Auth Key">
              <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="tskey-auth-…" className="font-mono" autoFocus autoComplete="off" />
            </Field>
          </DialogBody>
        </form>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>取消</Button>
          <Button variant="primary" type="submit" form="ts-key" loading={saving}>保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type WebDAV = Awaited<ReturnType<typeof api.getWebDAVConfig>>;

function BackupSection() {
  const { setBackupOpen, backupOpen } = useApp();
  const [dav, setDav] = React.useState<WebDAV | null>(null);
  const [err, setErr] = React.useState('');
  const [loading, setLoading] = React.useState(true);

  // Re-read after the backup dialog closes, since it may have changed the WebDAV config.
  React.useEffect(() => {
    if (backupOpen) return;
    let cancelled = false;
    api
      .getWebDAVConfig()
      .then((c) => {
        if (cancelled) return;
        setDav(c);
        setErr('');
      })
      .catch((e: any) => !cancelled && setErr(e?.message || '读取 WebDAV 配置失败'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [backupOpen]);

  const configured = !!dav?.url;

  return (
    <>
      <SectionHead title="备份与同步" desc="主机凭据、私钥、账单与发票用口令加密后再导出或上传为 .vpscoop 文件。" />
      {err && <Callout tone="danger">{err}</Callout>}
      <Row title="WebDAV 云同步" desc={loading ? '读取中…' : configured ? '手动推送时加密上传，可保留历史快照，并可从云端恢复' : '尚未配置，支持坚果云、Nextcloud 等 WebDAV 服务'}>
        {!loading && (configured ? <Badge tone="success">已配置</Badge> : <Badge tone="outline">未配置</Badge>)}
        <Button size="sm" onClick={() => setBackupOpen(true)}>{configured ? '管理' : '配置'}</Button>
      </Row>
      {configured && dav && (
        <>
          <Row title="目标" desc={<span className="font-mono break-all">{dav.url}</span>}>
            {dav.username && <span className="max-w-40 truncate font-mono text-xs text-fg-muted" title={dav.username}>{dav.username}</span>}
          </Row>
          <Row title="凭据" desc="WebDAV 密码与备份加密口令">
            <Badge tone={dav.hasPassword ? 'neutral' : 'warning'}>{dav.hasPassword ? '密码已保存' : '未保存密码'}</Badge>
            <Badge tone={dav.hasPassphrase ? 'neutral' : 'outline'}>{dav.hasPassphrase ? '口令已保存' : '每次输入口令'}</Badge>
          </Row>
        </>
      )}
      <Row title="立即同步 / 从云端恢复" desc="把当前数据加密上传，或选择云端快照恢复">
        <Button size="sm" variant="primary" onClick={() => setBackupOpen(true)}><CloudUpload /> 打开</Button>
      </Row>
      <Row title="本地导出 / 恢复" desc="下载或导入 .vpscoop 加密备份文件">
        <Button size="sm" onClick={() => setBackupOpen(true)}><HardDriveDownload /> 打开</Button>
      </Row>
    </>
  );
}

function SecuritySection() {
  const { lock, tabs, auth } = useApp();
  const [locking, setLocking] = React.useState(false);
  return (
    <>
      <SectionHead title="安全" desc="主机凭据与私钥用主密钥派生的 AES-256-GCM 密钥加密存储。" />
      <Row
        title="立即锁定"
        desc={
          <>
            清除内存中的主密钥，需要重新输入才能使用。锁定会断开 SSH，远程 tmux 会话会保留
            {tabs.length ? `；当前 ${tabs.length} 个标签页会在解锁后恢复` : ''}
            {!auth.remoteMode && '；锁定期间监控采集与告警暂停'}。
          </>
        }
      >
        <Button
          size="sm"
          loading={locking}
          onClick={async () => {
            setLocking(true);
            await lock();
          }}
        >
          {!locking && <Lock />} 锁定
        </Button>
      </Row>
      {auth.remoteMode && (
        <Row title="远程数据源" desc={<>凭据保存在远程服务 <span className="font-mono">{auth.remoteUrl || '—'}</span>，本地只保留会话。</>}>
          <Badge tone="info">远程</Badge>
        </Row>
      )}
    </>
  );
}
