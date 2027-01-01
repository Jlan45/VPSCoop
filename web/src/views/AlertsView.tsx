import * as React from 'react';
import { AlertOctagon, AlertTriangle, Bell, Info, Pause, Play, RefreshCw, Send, Webhook } from 'lucide-react';
import { useApp } from '@/app/context';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { toast } from '@/components/ui/toaster';
import { Badge, Empty, KV, PageHeader, Panel, Segmented } from '@/components/ops';
import { cn } from '@/lib/cn';
import { api } from '../api';
import type { AlertConfig, AlertEvent } from '../types';
import { AlertConfigDialog, normalizeAlertCfg } from './alerts-config';

type Sev = 'critical' | 'warning' | 'info';
type Filter = 'all' | Sev;

// Backend emits "warn"; treat anything unknown as info.
const sevOf = (e: AlertEvent): Sev => (e.severity === 'critical' ? 'critical' : e.severity === 'warn' || e.severity === 'warning' ? 'warning' : 'info');

const KIND_LABEL: Record<string, string> = { offline: '离线', cpu: 'CPU', mem: '内存', disk: '磁盘', traffic: '流量', test: '测试' };

const MODE_LABEL = {
  server: '服务端常驻采集 · 关闭浏览器后仍会告警',
  'desktop-remote': '远程服务端流 · 本地出口透视',
  'desktop-local': '本地按需采集（闲置 30 秒释放）',
} as const;

function ago(sec: number) {
  const d = Date.now() / 1000 - sec;
  if (d < 60) return '刚刚';
  if (d < 3600) return `${Math.floor(d / 60)} 分钟前`;
  if (d < 86400) return `${Math.floor(d / 3600)} 小时前`;
  return `${Math.floor(d / 86400)} 天前`;
}

const fmtTime = (sec: number) =>
  new Date(sec * 1000).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

function mask(s: string) {
  return s.length <= 6 ? s : `${s.slice(0, 4)}…${s.slice(-3)}`;
}

function webhookLabel(u: string) {
  try {
    const url = new URL(u);
    return url.host + (url.pathname.length > 1 ? '/…' : '');
  } catch {
    return u;
  }
}

export function AlertsView() {
  const { alertEvents, refreshAlerts, hostMap, hosts, openHost, caps, monitorConnected, monitorPaused, toggleMonitorPause } = useApp();
  const [f, setF] = React.useState<Filter>('all');
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [cfg, setCfg] = React.useState<AlertConfig | null>(null);
  const [cfgErr, setCfgErr] = React.useState('');
  const [editOpen, setEditOpen] = React.useState(false);
  const [testing, setTesting] = React.useState(false);
  const [pausing, setPausing] = React.useState(false);

  React.useEffect(() => {
    refreshAlerts().finally(() => setLoading(false));
    api
      .getAlertConfig()
      .then((c) => setCfg(normalizeAlertCfg(c)))
      .catch((e: any) => setCfgErr(e?.message || '读取告警配置失败'));
  }, [refreshAlerts]);

  const counts = React.useMemo(() => {
    const c = { critical: 0, warning: 0, info: 0 };
    alertEvents.forEach((e) => c[sevOf(e)]++);
    return c;
  }, [alertEvents]);
  const rows = alertEvents.filter((e) => f === 'all' || sevOf(e) === f);

  const alertsSupported = caps ? caps.alerts : true;
  const mode = caps?.mode;
  const live = monitorConnected && !monitorPaused;

  const refresh = async () => {
    setRefreshing(true);
    await refreshAlerts();
    setRefreshing(false);
  };

  const test = async () => {
    if (!cfg) return;
    setTesting(true);
    try {
      await api.testAlertConfig(cfg);
      toast.success('测试通知已发送', { description: '请检查 Telegram / Webhook' });
    } catch (e: any) {
      toast.error(e?.message || '发送测试通知失败');
    } finally {
      setTesting(false);
    }
  };

  const channels = cfg
    ? [
        { icon: <Send />, name: 'Telegram', detail: cfg.telegramBotToken && cfg.telegramChatId ? `chat ${mask(cfg.telegramChatId)}` : cfg.telegramBotToken || cfg.telegramChatId ? '配置不完整' : '未配置', on: !!(cfg.telegramBotToken && cfg.telegramChatId) },
        { icon: <Webhook />, name: 'Webhook', detail: cfg.webhookUrl ? webhookLabel(cfg.webhookUrl) : '未配置', on: !!cfg.webhookUrl },
      ]
    : [];
  const quotaCount = cfg ? Object.keys(cfg.hostTrafficQuotasGB).filter((id) => hostMap.has(id)).length : 0;

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <PageHeader
        title="告警"
        meta={
          <>
            <span className="flex items-center gap-1.5">
              <span className={cn('size-1.5 rounded-full', live ? 'animate-pulse bg-success' : monitorPaused ? 'bg-warning' : 'bg-fg-subtle')} />
              {monitorPaused ? '采集已暂停' : monitorConnected ? '采集中' : '未连接监控流'}
            </span>
            {mode && <span>{MODE_LABEL[mode]}</span>}
          </>
        }
        actions={
          <>
            <Button
              loading={pausing}
              onClick={async () => {
                setPausing(true);
                await toggleMonitorPause();
                setPausing(false);
              }}
            >
              {!pausing && (monitorPaused ? <Play /> : <Pause />)} {monitorPaused ? '恢复采集' : '暂停采集'}
            </Button>
            <Button loading={testing} disabled={!cfg} onClick={test}>{!testing && <Send />} 发送测试通知</Button>
          </>
        }
      />
      <div className="grid gap-4 px-6 pb-6 xl:grid-cols-[1fr_340px]">
        <div className="grid min-w-0 content-start gap-3">
          {caps && !caps.alerts && (
            <Callout tone="warning" title="告警推送需要服务端模式">
              当前为桌面端纯本地模式：24×7 后台离线告警、历史曲线与月流量累计需要连接常驻 VPSCoop 服务端后自动生效。你仍可提前编辑规则与通知渠道。
            </Callout>
          )}
          <div className="flex items-center justify-between gap-2">
            <Segmented
              value={f}
              onChange={setF}
              options={[
                { value: 'all', label: '全部', count: alertEvents.length },
                { value: 'critical', label: '严重', count: counts.critical },
                { value: 'warning', label: '警告', count: counts.warning },
                ...(counts.info ? [{ value: 'info' as const, label: '信息', count: counts.info }] : []),
              ]}
            />
            <Button size="sm" variant="ghost" onClick={refresh} disabled={refreshing}>
              <RefreshCw className={cn(refreshing && 'animate-spin')} /> 刷新
            </Button>
          </div>
          <div className="overflow-hidden rounded-lg border border-border bg-surface">
            {loading && !alertEvents.length ? (
              <div className="px-4 py-10 text-center text-xs text-fg-subtle">加载中…</div>
            ) : !rows.length ? (
              <Empty icon={<Bell />} title={alertEvents.length ? '没有符合筛选的告警' : '暂无历史告警记录'}>
                {alertEvents.length ? '切换上方筛选查看其他级别。' : '主机离线或资源超过阈值时，告警会出现在这里。'}
              </Empty>
            ) : (
              rows.map((e) => {
                const sev = sevOf(e);
                const host = hostMap.get(e.hostId);
                return (
                  <div key={e.id} className="flex items-start gap-3 border-b border-border px-4 py-3 last:border-b-0 hover:bg-hover">
                    {sev === 'critical' ? (
                      <AlertOctagon className="mt-0.5 size-4 shrink-0 text-danger" />
                    ) : sev === 'warning' ? (
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
                    ) : (
                      <Info className="mt-0.5 size-4 shrink-0 text-info" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-[13px]">
                        {host ? (
                          <button className="truncate font-medium hover:underline" title={host.name} onClick={() => openHost(host.id)}>
                            {host.name}
                          </button>
                        ) : (
                          <span className="truncate font-medium text-fg-muted" title="主机已删除">{e.hostName || e.hostId || '—'}</span>
                        )}
                        <Badge tone="outline">{KIND_LABEL[e.kind] ?? e.kind}</Badge>
                        <span className="shrink-0 text-[11px] text-fg-subtle">{ago(e.createdAt)}</span>
                      </div>
                      <div className="mt-0.5 text-xs break-words text-fg-muted">{e.message}</div>
                    </div>
                    <span className="shrink-0 text-[11px] tabular-nums text-fg-subtle">{fmtTime(e.createdAt)}</span>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="grid content-start gap-4">
          <Panel title="规则" action={<Button size="sm" variant="ghost" onClick={() => setEditOpen(true)}>编辑</Button>}>
            {cfgErr ? (
              <Callout tone="danger">{cfgErr}</Callout>
            ) : !cfg ? (
              <div className="py-4 text-center text-xs text-fg-subtle">加载中…</div>
            ) : (
              <>
                <KV k="自动推送">{cfg.enabled ? <Badge tone="success">已启用</Badge> : <Badge tone="outline">未启用</Badge>}</KV>
                <KV k="CPU">≥ {cfg.cpuThreshold}%</KV>
                <KV k="内存">≥ {cfg.memThreshold}%</KV>
                <KV k="磁盘">≥ {cfg.diskThreshold}%</KV>
                <KV k="流量">配额的 {cfg.trafficWarnPercent}%</KV>
                <KV k="流量配额">{quotaCount ? `${quotaCount} 台主机已设置` : '未设置'}</KV>
                <KV k="离线">{cfg.offlineEnabled ? '立即推送' : '不推送'}</KV>
                <KV k="冷却">{cfg.cooldownMinutes} 分钟内不重复</KV>
              </>
            )}
          </Panel>
          <Panel title="通知渠道" bodyClassName="p-0" action={<Button size="sm" variant="ghost" onClick={() => setEditOpen(true)}>编辑</Button>}>
            {!cfg ? (
              <div className="px-4 py-4 text-center text-xs text-fg-subtle">{cfgErr ? '—' : '加载中…'}</div>
            ) : (
              channels.map((c) => (
                <div key={c.name} className="flex items-center gap-3 border-b border-border px-4 py-2.5 text-xs last:border-b-0">
                  <span className="text-fg-subtle [&_svg]:size-3.5">{c.icon}</span>
                  <div className="min-w-0 flex-1">
                    <div>{c.name}</div>
                    <div className="truncate font-mono text-[11px] text-fg-subtle" title={c.name === 'Webhook' ? cfg.webhookUrl : undefined}>{c.detail}</div>
                  </div>
                  {c.on ? (cfg.enabled ? <Badge tone="success">已启用</Badge> : <Badge>已配置</Badge>) : <Badge tone="outline">未配置</Badge>}
                </div>
              ))
            )}
          </Panel>
        </div>
      </div>

      <AlertConfigDialog open={editOpen} onOpenChange={setEditOpen} hosts={hosts} alertsSupported={alertsSupported} onSaved={(c) => { setCfg(c); setCfgErr(''); }} />
    </div>
  );
}
