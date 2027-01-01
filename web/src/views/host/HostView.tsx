import { Activity, ArrowLeft, Bot, Box, FileText, FolderOpen, Globe, Layers, Plug, Settings2, SquareTerminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge, Copyable, StatusDot, fmtUptime, hostStatus, statusLabel } from '@/components/ops';
import { useApp, type HostTab } from '@/app/context';
import { OverviewTab } from './OverviewTab';
import { ProcessesTab } from './ProcessesTab';
import { ContainersTab } from './ContainersTab';
import { PortsTab } from './PortsTab';
import { NetworkTab } from './NetworkTab';
import { SessionsTab } from './SessionsTab';
import { BillingTab } from './BillingTab';
import { SettingsTab } from './SettingsTab';

/** One page per host: replaces the inspector drawer and every per-host modal. */
export function HostView() {
  const { hostMap, metrics, nav, go, openSsh, openScp, ask } = useApp();
  const host = nav.hostId ? hostMap.get(nav.hostId) : undefined;

  if (!host) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-xs text-fg-muted">
        主机不存在或已被删除
        <Button size="sm" onClick={() => go('fleet')}>返回主机列表</Button>
      </div>
    );
  }

  const m = metrics[host.id];
  const status = hostStatus(m);
  const sshCmd = `ssh ${host.username}@${host.host}${host.port !== 22 ? ` -p ${host.port}` : ''}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-6 pt-4">
        <button onClick={() => go('fleet')} className="mb-3 inline-flex items-center gap-1 text-xs text-fg-muted hover:text-fg">
          <ArrowLeft className="size-3.5" /> 全部主机
        </button>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <StatusDot status={status} className="size-2.5" />
              <h1 className="text-lg font-semibold tracking-tight">{host.name}</h1>
              {host.groupName && <Badge tone="outline">{host.groupName}</Badge>}
              <Badge tone={status === 'online' ? 'success' : status === 'warn' ? 'warning' : status === 'offline' ? 'danger' : 'neutral'}>
                {statusLabel[status]}
              </Badge>
              {host.tags.map((t) => (
                <span key={t} className="text-[11px] text-fg-subtle">#{t}</span>
              ))}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-muted">
              <Copyable text={sshCmd} className="text-fg-secondary">
                {host.username}@{host.host}
                {host.port !== 22 ? `:${host.port}` : ''}
              </Copyable>
              {(host.provider || host.region) && <span>{[host.provider, host.region].filter(Boolean).join(' · ')}</span>}
              {host.specs && <span>{host.specs}</span>}
              {m?.online && <span>运行 {fmtUptime(m.uptimeSec)}</span>}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              onClick={() =>
                ask(
                  m?.online
                    ? `诊断主机「${host.name}」(${host.host})：当前 CPU ${m.cpuPercent.toFixed(0)}%，内存 ${m.memPercent.toFixed(0)}%，磁盘 ${m.diskPercent.toFixed(0)}%，负载 ${m.load1.toFixed(2)}。请检查进程、容器和端口，找出异常并给出处理建议。`
                    : `主机「${host.name}」(${host.host}) 当前无法获取监控数据，请帮我排查连接问题。`,
                )
              }
            >
              <Bot /> 让助手诊断
            </Button>
            <Button onClick={() => openScp(host)}><FolderOpen /> 文件</Button>
            <Button variant="primary" onClick={() => openSsh(host)}><SquareTerminal /> 打开终端</Button>
          </div>
        </div>
      </div>

      <Tabs value={nav.hostTab} onValueChange={(v) => go('host', { hostTab: v as HostTab })} className="mt-4 flex min-h-0 flex-1 flex-col">
        <TabsList className="overflow-x-auto px-6">
          <TabsTrigger value="overview"><Activity /> 概览</TabsTrigger>
          <TabsTrigger value="processes"><Layers /> 进程</TabsTrigger>
          <TabsTrigger value="containers"><Box /> 容器</TabsTrigger>
          <TabsTrigger value="ports"><Plug /> 端口</TabsTrigger>
          <TabsTrigger value="network"><Globe /> 网络</TabsTrigger>
          <TabsTrigger value="sessions"><SquareTerminal /> 会话</TabsTrigger>
          <TabsTrigger value="billing"><FileText /> 账单</TabsTrigger>
          <TabsTrigger value="settings"><Settings2 /> 设置</TabsTrigger>
        </TabsList>
        {/* key={host.id}: switching hosts resets every tab's local state. */}
        <div key={host.id} className="min-h-0 flex-1 overflow-auto">
          <TabsContent value="overview"><OverviewTab host={host} /></TabsContent>
          <TabsContent value="processes"><ProcessesTab host={host} /></TabsContent>
          <TabsContent value="containers"><ContainersTab host={host} /></TabsContent>
          <TabsContent value="ports"><PortsTab host={host} /></TabsContent>
          <TabsContent value="network"><NetworkTab host={host} /></TabsContent>
          <TabsContent value="sessions"><SessionsTab host={host} /></TabsContent>
          <TabsContent value="billing"><BillingTab host={host} /></TabsContent>
          <TabsContent value="settings"><SettingsTab host={host} /></TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
