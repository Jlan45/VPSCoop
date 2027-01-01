import * as React from 'react';
import { Globe, Lock, Plug } from 'lucide-react';
import { Callout } from '@/components/ui/callout';
import { Badge, Empty, Segmented, Td, Th } from '@/components/ops';
import type { Host, PortInfo } from '../../types';
import { InspectFrame } from './inspect-frame';
import { useInspectSnapshot } from './inspect-data';

type Filter = 'all' | 'public' | 'local';

const portOf = (addr: string) => Number(addr.slice(addr.lastIndexOf(':') + 1)) || 0;

export function PortsTab({ host }: { host: Host }) {
  const [filter, setFilter] = React.useState<Filter>('all');
  const list = useInspectSnapshot(host.id).data?.ports;
  const pub = list?.filter((p) => p.public).length ?? 0;
  return (
    <InspectFrame
      host={host}
      toolbar={
        list && list.length > 0 ? (
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: '全部', count: list.length },
              { value: 'public', label: '公网', count: pub },
              { value: 'local', label: '仅本机/内网', count: list.length - pub },
            ]}
          />
        ) : null
      }
    >
      {(data) => <PortTable list={data.ports} filter={filter} />}
    </InspectFrame>
  );
}

function PortTable({ list, filter }: { list: PortInfo[]; filter: Filter }) {
  const pub = list.filter((p) => p.public).length;
  const rows = React.useMemo(
    () =>
      list
        .filter((p) => (filter === 'all' ? true : filter === 'public' ? p.public : !p.public))
        .sort((a, b) => Number(b.public) - Number(a.public) || portOf(a.localAddr) - portOf(b.localAddr)),
    [list, filter],
  );

  if (list.length === 0) {
    return (
      <div className="rounded-lg border border-border">
        <Empty icon={<Plug />} title="没有监听中的端口">未采集到 TCP/UDP 监听套接字。</Empty>
      </div>
    );
  }

  return (
    <>
      {pub > 0 && filter !== 'local' && (
        <Callout tone="warning">
          {pub} 个端口监听在 0.0.0.0 / :: 等公网地址上。确认它们都需要对外开放，否则改为监听 127.0.0.1 或用防火墙限制来源。
        </Callout>
      )}
      <div className="overflow-hidden rounded-lg border border-border">
        <table className="w-full border-separate border-spacing-0">
          <thead>
            <tr>
              <Th className="w-20">协议</Th>
              <Th className="w-24 text-right">端口</Th>
              <Th>监听地址</Th>
              <Th>暴露</Th>
              <Th>进程</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p, i) => (
              <tr key={`${p.proto}-${p.localAddr}-${i}`} className="hover:bg-hover">
                <Td className="font-mono uppercase text-fg-muted">{p.proto}</Td>
                <Td className="text-right font-mono tabular-nums">{portOf(p.localAddr) || '—'}</Td>
                <Td className="font-mono text-fg-secondary">{p.localAddr}</Td>
                <Td>{p.public ? <Badge tone="warning"><Globe /> 公网</Badge> : <Badge><Lock /> 仅本机/内网</Badge>}</Td>
                <Td className="max-w-0 truncate font-mono text-fg-secondary" title={p.process}>{p.process || '—'}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
