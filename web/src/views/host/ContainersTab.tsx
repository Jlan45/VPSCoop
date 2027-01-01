import * as React from 'react';
import { Box, FileText, Loader2, Play, RefreshCw, RotateCw, Search, Square, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { confirm } from '@/components/ui/confirm';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { Empty, StatusDot, Td, Th } from '@/components/ops';
import { cn } from '@/lib/cn';
import { api } from '../../api';
import type { ContainerInfo, Host } from '../../types';
import { InspectFrame } from './inspect-frame';
import type { InspectHandle } from './inspect-data';

type Action = 'start' | 'stop' | 'restart';
const actionLabel: Record<Action, string> = { start: '启动', stop: '停止', restart: '重启' };
const LOG_TAIL = 200;

export function ContainersTab({ host }: { host: Host }) {
  const [q, setQ] = React.useState('');
  return (
    <InspectFrame
      host={host}
      toolbar={<Input className="w-64" icon={<Search />} placeholder="过滤名称、镜像" value={q} onChange={(e) => setQ(e.target.value)} />}
    >
      {(data, inspect) =>
        !data.hasDocker ? (
          <div className="rounded-lg border border-border">
            <Empty icon={<Box />} title="未检测到 Docker">这台主机没有安装 Docker，或当前 SSH 用户无权访问 docker 命令。</Empty>
          </div>
        ) : data.containers.length === 0 ? (
          <div className="rounded-lg border border-border">
            <Empty icon={<Box />} title="没有容器">Docker 已安装，但当前没有任何容器（包括已停止的）。</Empty>
          </div>
        ) : (
          <ContainerTable host={host} list={data.containers} q={q} inspect={inspect} />
        )
      }
    </InspectFrame>
  );
}

function ContainerTable({ host, list, q, inspect }: { host: Host; list: ContainerInfo[]; q: string; inspect: InspectHandle }) {
  const [busy, setBusy] = React.useState('');
  const [actionError, setActionError] = React.useState('');
  const [logsFor, setLogsFor] = React.useState<ContainerInfo | null>(null);

  const needle = q.trim().toLowerCase();
  const rows = needle ? list.filter((c) => c.name.toLowerCase().includes(needle) || c.image.toLowerCase().includes(needle)) : list;
  const running = list.filter((c) => c.state === 'running').length;

  const run = async (c: ContainerInfo, action: Action) => {
    const ok = await confirm({
      title: `${actionLabel[action]}容器「${c.name}」？`,
      description: (
        <>
          将在主机上执行 <span className="font-mono">docker {action} {c.name}</span>
          {action !== 'start' && '，容器内的服务会中断。'}
        </>
      ),
      confirmText: actionLabel[action],
      destructive: action !== 'start',
    });
    if (!ok) return;
    setBusy(c.id);
    setActionError('');
    try {
      await api.dockerHostAction(host.id, c.id, action);
      toast.success(`已${actionLabel[action]} ${c.name}`);
      await inspect.refresh();
    } catch (err) {
      setActionError(`${actionLabel[action]}容器 ${c.name} 失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy('');
    }
  };

  return (
    <>
      {actionError && (
        <Callout tone="danger">
          <div className="flex items-start gap-2">
            <span className="min-w-0 flex-1 break-all">{actionError}</span>
            <button onClick={() => setActionError('')} className="text-fg-subtle hover:text-fg" aria-label="关闭">
              <X className="size-3.5" />
            </button>
          </div>
        </Callout>
      )}
      <div className="text-[11px] text-fg-subtle tabular-nums">
        {list.length} 个容器 · {running} 运行中{needle && ` · 匹配 ${rows.length}`}
      </div>
      <div className="overflow-hidden rounded-lg border border-border">
        <table className="w-full table-fixed border-separate border-spacing-0">
          <thead>
            <tr>
              <Th className="w-8" />
              <Th className="w-[22%]">名称</Th>
              <Th>镜像</Th>
              <Th className="w-[24%]">状态</Th>
              <Th className="w-28">ID</Th>
              <Th className="w-52" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><Td colSpan={6} className="text-center text-fg-muted">没有匹配「{q}」的容器</Td></tr>
            )}
            {rows.map((c) => {
              const isRunning = c.state === 'running';
              return (
                <tr key={c.id} className="group hover:bg-hover">
                  <Td><StatusDot status={isRunning ? 'online' : c.state === 'restarting' ? 'warn' : 'offline'} /></Td>
                  <Td className="truncate font-medium" title={c.name}>{c.name}</Td>
                  <Td className="truncate font-mono text-fg-muted" title={c.image}>{c.image}</Td>
                  <Td className="truncate text-fg-muted" title={c.status}>{c.status}</Td>
                  <Td className="font-mono text-fg-subtle">{c.id.slice(0, 12)}</Td>
                  <Td className="text-right">
                    <span className={cn('inline-flex gap-0.5', busy === c.id ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100')}>
                      {busy === c.id ? (
                        <span className="inline-flex h-7 items-center gap-1.5 px-2 text-xs text-fg-muted">
                          <Loader2 className="size-3.5 animate-spin" /> 执行中
                        </span>
                      ) : (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setLogsFor(c)}><FileText /> 日志</Button>
                          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => run(c, 'restart')}><RotateCw /> 重启</Button>
                          {isRunning ? (
                            <Button size="sm" variant="danger-ghost" disabled={!!busy} onClick={() => run(c, 'stop')}><Square /> 停止</Button>
                          ) : (
                            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => run(c, 'start')}><Play /> 启动</Button>
                          )}
                        </>
                      )}
                    </span>
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <LogsDialog host={host} container={logsFor} onClose={() => setLogsFor(null)} />
    </>
  );
}

function LogsDialog({ host, container, onClose }: { host: Host; container: ContainerInfo | null; onClose: () => void }) {
  const [text, setText] = React.useState('');
  const [error, setError] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const preRef = React.useRef<HTMLPreElement>(null);
  const id = container?.id;

  const load = React.useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.dockerHostLogs(host.id, id, LOG_TAIL);
      setText(res.logs || '');
      requestAnimationFrame(() => preRef.current && (preRef.current.scrollTop = preRef.current.scrollHeight));
    } catch (err) {
      setError(err instanceof Error ? err.message : '拉取容器日志失败');
    } finally {
      setLoading(false);
    }
  }, [host.id, id]);

  React.useEffect(() => {
    setText('');
    load();
  }, [load]);

  return (
    <Dialog open={!!container} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>容器日志 · {container?.name}</DialogTitle>
          <DialogDescription>
            最近 {LOG_TAIL} 行 · <span className="font-mono">{container?.image}</span>
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-3">
          <div className="flex justify-end">
            <Button size="sm" variant="ghost" onClick={load} disabled={loading}>
              <RefreshCw className={cn(loading && 'animate-spin')} /> 重新拉取
            </Button>
          </div>
          {error && <Callout tone="danger" title="拉取日志失败"><span className="break-all font-mono text-[11px]">{error}</span></Callout>}
          {loading && !text ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-fg-muted">
              <Loader2 className="size-3.5 animate-spin" /> 正在拉取日志…
            </div>
          ) : (
            !error && (
              <pre ref={preRef} className="max-h-[60vh] overflow-auto rounded-md border border-border bg-app p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all text-fg-secondary">
                {text || '(暂无日志输出)'}
              </pre>
            )
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
