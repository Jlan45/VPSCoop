import * as React from 'react';
import { Copy, Download, KeyRound, Lock, Pencil, Plus, SquareTerminal, Trash2, Upload } from 'lucide-react';
import { useApp } from '@/app/context';
import { Button, buttonVariants } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { confirm } from '@/components/ui/confirm';
import { toast } from '@/components/ui/toaster';
import { Badge, Copyable, Empty, KV, PageHeader, StatusDot, Td, Th, hostStatus } from '@/components/ops';
import { cn } from '@/lib/cn';
import { api } from '../api';
import type { SSHKey } from '../types';
import { KeyEditorDialog, type EditorState } from './keys-editor';
import { copyText } from '@/lib/clipboard';

const installCmd = (k: SSHKey) =>
  `mkdir -p ~/.ssh && chmod 700 ~/.ssh && echo '${k.publicKey}' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys`;

function fmtDate(s: string) {
  if (!s) return '—';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

export function KeysView() {
  const { keys, hosts, metrics, refreshKeys, refreshHosts, openHost } = useApp();
  const [sel, setSel] = React.useState<string | null>(null);
  const [editor, setEditor] = React.useState<EditorState>(null);
  const [error, setError] = React.useState('');
  const [loaded, setLoaded] = React.useState(keys.length > 0);

  React.useEffect(() => {
    refreshKeys().finally(() => setLoaded(true));
  }, [refreshKeys]);

  const usage = React.useMemo(() => {
    const m = new Map<string, typeof hosts>();
    for (const h of hosts) if (h.keyId) m.set(h.keyId, [...(m.get(h.keyId) ?? []), h]);
    return m;
  }, [hosts]);

  const k = keys.find((x) => x.id === sel) ?? keys[0];
  const used = k ? usage.get(k.id) ?? [] : [];

  const remove = async (key: SSHKey) => {
    const n = usage.get(key.id)?.length ?? 0;
    const ok = await confirm({
      title: `删除密钥「${key.name}」？`,
      description: n
        ? `有 ${n} 台主机正在使用这把密钥，删除后会解除绑定，需要重新指定登录方式。此操作无法撤销。`
        : '私钥会从密钥库中永久删除，此操作无法撤销。',
      confirmText: '删除密钥',
      destructive: true,
    });
    if (!ok) return;
    setError('');
    try {
      await api.deleteKey(key.id);
      toast.success('密钥已删除', { description: key.name });
      await Promise.all([refreshKeys(), n ? refreshHosts() : undefined]);
    } catch (err: any) {
      setError(err?.message || '删除密钥失败');
    }
  };

  const copy = async (text: string, what: string, description?: string) => {
    if (await copyText(text)) toast.success(`已复制${what}`, { description });
    else toast.error('复制失败', { description: '浏览器拒绝访问剪贴板，请手动选择复制' });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="密钥"
        meta={<span>私钥使用主密钥加密存储，只在建立连接时解密</span>}
        actions={
          <>
            <Button onClick={() => setEditor({ mode: 'create' })}><Upload /> 导入</Button>
            <Button variant="primary" onClick={() => setEditor({ mode: 'create', generate: true })}><Plus /> 生成密钥</Button>
          </>
        }
      />
      {error && <Callout tone="danger" className="mx-6 mb-3">{error}</Callout>}

      {!loaded && !keys.length ? (
        <div className="border-t border-border px-6 py-10 text-xs text-fg-subtle">加载中…</div>
      ) : !keys.length ? (
        <div className="border-t border-border">
          <Empty icon={<KeyRound />} title="密钥库为空">
            生成 Ed25519 / ECDSA / RSA 密钥对，或导入已有私钥。主机可以直接引用密钥库里的密钥登录。
          </Empty>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 border-t border-border">
          <div className="min-w-0 flex-1 overflow-auto">
            <table className="w-full border-separate border-spacing-0">
              <thead>
                <tr>
                  <Th className="pl-6">名称</Th><Th>算法</Th><Th className="w-[40%]">指纹</Th><Th className="text-right">使用中</Th><Th>创建</Th><Th className="pr-6" />
                </tr>
              </thead>
              <tbody>
                {keys.map((x) => {
                  const n = usage.get(x.id)?.length ?? 0;
                  return (
                    <tr
                      key={x.id}
                      onClick={() => setSel(x.id)}
                      onDoubleClick={() => setEditor({ mode: 'edit', key: x })}
                      className={cn('group cursor-default', k?.id === x.id ? 'bg-active' : 'hover:bg-hover')}
                    >
                      <Td className="pl-6">
                        <span className="flex items-center gap-2 font-medium" title={x.name}>
                          <KeyRound className="size-3.5 shrink-0 text-fg-subtle" />
                          <span className="max-w-[220px] truncate">{x.name}</span>
                          {x.hasPassphrase && <Lock className="size-3 shrink-0 text-fg-subtle" aria-label="已设置私钥口令" />}
                        </span>
                      </Td>
                      <Td><Badge tone="outline" className="uppercase">{x.algorithm}</Badge></Td>
                      <Td className="max-w-0 truncate font-mono text-fg-muted" title={x.fingerprint}>{x.fingerprint}</Td>
                      <Td className="text-right tabular-nums">{n ? `${n} 台` : <span className="text-fg-subtle">未使用</span>}</Td>
                      <Td className="tabular-nums text-fg-muted">{fmtDate(x.createdAt)}</Td>
                      <Td className="pr-6 text-right">
                        <span className="inline-flex gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                          <Button size="icon-sm" variant="ghost" title="查看 / 编辑" onClick={(e) => { e.stopPropagation(); setEditor({ mode: 'edit', key: x }); }}><Pencil /></Button>
                          <Button size="icon-sm" variant="ghost" title="复制公钥" onClick={(e) => { e.stopPropagation(); copy(x.publicKey, '公钥'); }}><Copy /></Button>
                        </span>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {k && (
            <aside className="w-[340px] shrink-0 overflow-y-auto border-l border-border bg-surface p-5 xl:w-[380px]">
              <div className="flex items-center gap-2">
                <h2 className="min-w-0 truncate text-sm font-semibold" title={k.name}>{k.name}</h2>
                <Badge tone="outline" className="uppercase">{k.algorithm}</Badge>
              </div>
              {k.comment && <p className="mt-1 truncate font-mono text-xs text-fg-muted" title={k.comment}>{k.comment}</p>}
              <div className="mt-4 grid gap-1">
                <KV k="私钥口令">{k.hasPassphrase ? '已设置' : '无'}</KV>
                <KV k="创建">{fmtDate(k.createdAt)}</KV>
              </div>
              <div className="mt-4 grid gap-1.5">
                <div className="text-xs font-medium text-fg-secondary">指纹</div>
                <Copyable text={k.fingerprint} className="text-[11px] text-fg-muted [&>span]:break-all [&>span]:whitespace-normal" />
              </div>
              <div className="mt-5 grid gap-1.5">
                <div className="text-xs font-medium text-fg-secondary">公钥</div>
                <pre className="max-h-40 overflow-y-auto rounded-md border border-border bg-field p-2.5 font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap text-fg-muted">{k.publicKey}</pre>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => copy(k.publicKey, '公钥')}><Copy /> 复制公钥</Button>
                  <Button size="sm" variant="ghost" onClick={() => copy(installCmd(k), '安装命令', '在目标主机执行，追加到 ~/.ssh/authorized_keys')}>
                    <SquareTerminal /> 复制 authorized_keys 命令
                  </Button>
                </div>
              </div>
              <div className="mt-5 grid gap-1.5">
                <div className="text-xs font-medium text-fg-secondary">使用此密钥的主机{used.length ? ` · ${used.length}` : ''}</div>
                <div className="overflow-hidden rounded-md border border-border">
                  {used.map((h) => (
                    <button
                      key={h.id}
                      onClick={() => openHost(h.id)}
                      className="flex w-full items-center gap-2 border-b border-border px-3 py-1.5 text-left text-xs last:border-b-0 hover:bg-hover"
                    >
                      <StatusDot status={hostStatus(metrics[h.id])} />
                      <span className="min-w-0 truncate" title={h.name}>{h.name}</span>
                      <span className="ml-auto shrink-0 font-mono text-fg-subtle">{h.username}@{h.host}</span>
                    </button>
                  ))}
                  {!used.length && <div className="px-3 py-3 text-xs text-fg-subtle">没有主机使用，可以安全删除。</div>}
                </div>
              </div>
              <div className="mt-6 flex gap-2 border-t border-border pt-4">
                <Button size="sm" onClick={() => setEditor({ mode: 'edit', key: k })}><Pencil /> 查看 / 编辑</Button>
                <a href={api.downloadPrivateKeyUrl(k.id)} title="下载私钥 (.pem)" className={buttonVariants({ size: 'sm', variant: 'ghost' })}>
                  <Download /> 下载私钥
                </a>
                <Button size="sm" variant="danger-ghost" className="ml-auto" onClick={() => remove(k)}><Trash2 /> 删除</Button>
              </div>
            </aside>
          )}
        </div>
      )}

      <KeyEditorDialog
        state={editor}
        onClose={() => setEditor(null)}
        onSaved={async (saved) => {
          await refreshKeys();
          if (saved?.id) setSel(saved.id);
        }}
      />
    </div>
  );
}
