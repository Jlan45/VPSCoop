import * as React from 'react';
import { Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { confirm } from '@/components/ui/confirm';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { Empty, Td, Th } from '@/components/ops';
import { cn } from '@/lib/cn';
import { api } from '../../api';
import type { Host, ProcessInfo } from '../../types';
import { InspectFrame } from './inspect-frame';
import type { InspectHandle } from './inspect-data';

type SortKey = 'pid' | 'cpu' | 'mem' | 'rssKb';

const fmtRss = (kb: number) =>
  kb >= 1024 * 1024 ? `${(kb / 1024 / 1024).toFixed(1)} GB` : kb >= 1024 ? `${Math.round(kb / 1024)} MB` : `${kb} KB`;

export function ProcessesTab({ host }: { host: Host }) {
  const [q, setQ] = React.useState('');
  const [sort, setSort] = React.useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'cpu', dir: 'desc' });

  return (
    <InspectFrame
      host={host}
      toolbar={
        <Input
          className="w-64"
          icon={<Search />}
          placeholder="过滤 PID、用户、命令"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      }
    >
      {(data, inspect) => <ProcessTable host={host} list={data.processes} q={q} sort={sort} setSort={setSort} inspect={inspect} />}
    </InspectFrame>
  );
}

function ProcessTable({
  host,
  list,
  q,
  sort,
  setSort,
  inspect,
}: {
  host: Host;
  list: ProcessInfo[];
  q: string;
  sort: { key: SortKey; dir: 'asc' | 'desc' };
  setSort: (s: { key: SortKey; dir: 'asc' | 'desc' }) => void;
  inspect: InspectHandle;
}) {
  const [busy, setBusy] = React.useState<number | null>(null);
  const [actionError, setActionError] = React.useState('');

  const rows = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    const filtered = needle
      ? list.filter(
          (p) => String(p.pid).includes(needle) || p.user.toLowerCase().includes(needle) || p.command.toLowerCase().includes(needle),
        )
      : list;
    const k = sort.key;
    return [...filtered].sort((a, b) => (sort.dir === 'desc' ? b[k] - a[k] : a[k] - b[k]));
  }, [list, q, sort]);

  const toggle = (key: SortKey) =>
    setSort(sort.key === key ? { key, dir: sort.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: key === 'pid' ? 'asc' : 'desc' });
  const sorted = (key: SortKey) => (sort.key === key ? sort.dir : null);

  const signal = async (p: ProcessInfo, sig: 'TERM' | 'KILL') => {
    const ok = await confirm({
      title: `向 PID ${p.pid} 发送 SIG${sig}？`,
      description: (
        <>
          {sig === 'KILL' ? '强制终止：进程无法清理现场，可能丢失未写入的数据。' : '优雅终止：进程可以自行清理后退出。'}
          <span className="mt-2 block break-all font-mono text-[11px] text-fg-secondary">{p.command}</span>
        </>
      ),
      confirmText: sig === 'KILL' ? '强制结束' : '结束进程',
      destructive: true,
    });
    if (!ok) return;
    setBusy(p.pid);
    setActionError('');
    try {
      await api.killHostProcess(host.id, p.pid, sig);
      toast.success(`已发送 SIG${sig} → ${p.pid}`);
      await inspect.refresh();
    } catch (err) {
      setActionError(`结束进程 ${p.pid} 失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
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
      <div className="text-[11px] text-fg-subtle">
        {q ? `匹配 ${rows.length} / ${list.length} 个进程` : `共 ${list.length} 个进程`} · 点击表头排序
      </div>
      {list.length === 0 ? (
        <div className="rounded-lg border border-border"><Empty title="没有采集到进程" /></div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border">
          <table className="w-full table-fixed border-separate border-spacing-0">
            <thead>
              <tr>
                <Th className="w-20" onClick={() => toggle('pid')} sorted={sorted('pid')}>PID</Th>
                <Th className="w-28">用户</Th>
                <Th className="w-20 text-right" onClick={() => toggle('cpu')} sorted={sorted('cpu')}>CPU</Th>
                <Th className="w-20 text-right" onClick={() => toggle('mem')} sorted={sorted('mem')}>内存</Th>
                <Th className="w-24 text-right" onClick={() => toggle('rssKb')} sorted={sorted('rssKb')}>RSS</Th>
                <Th>命令</Th>
                <Th className="w-36" />
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr><Td colSpan={7} className="text-center text-fg-muted">没有匹配「{q}」的进程</Td></tr>
              )}
              {rows.map((p) => (
                <tr key={p.pid} className="group hover:bg-hover">
                  <Td className="font-mono tabular-nums text-fg-muted">{p.pid}</Td>
                  <Td className="truncate text-fg-muted" title={p.user}>{p.user}</Td>
                  <Td className={cn('text-right tabular-nums', p.cpu >= 50 ? 'text-danger' : 'text-fg')}>{p.cpu.toFixed(1)}%</Td>
                  <Td className={cn('text-right tabular-nums', p.mem >= 50 ? 'text-warning' : 'text-fg')}>{p.mem.toFixed(1)}%</Td>
                  <Td className="text-right tabular-nums text-fg-muted">{fmtRss(p.rssKb)}</Td>
                  <Td className="truncate font-mono text-fg-secondary" title={p.command}>{p.command}</Td>
                  <Td className="text-right">
                    {p.pid > 1 && (
                      <span className={cn('inline-flex gap-0.5', busy === p.pid ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100')}>
                        <Button size="sm" variant="ghost" disabled={busy !== null} loading={busy === p.pid} onClick={() => signal(p, 'TERM')} title="发送 SIGTERM">
                          结束
                        </Button>
                        <Button size="sm" variant="danger-ghost" disabled={busy !== null} onClick={() => signal(p, 'KILL')} title="发送 SIGKILL">
                          强杀
                        </Button>
                      </span>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

