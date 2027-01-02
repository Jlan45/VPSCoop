import * as React from 'react';
import { Copy, Eye, EyeOff, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { confirm } from '@/components/ui/confirm';
import { toast } from '@/components/ui/toaster';
import { Badge } from '@/components/ops';
import { api } from '../api';
import { SectionHead } from './settings-layout';
import { copyText } from '@/lib/clipboard';

async function copy(text: string, what: string) {
  if (await copyText(text)) toast.success(`已复制${what}`);
  else toast.error('复制失败', { description: '浏览器拒绝访问剪贴板，请手动选择复制' });
}

function Block({ label, extra, children }: { label: React.ReactNode; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <span className="text-xs font-medium text-fg-secondary">{label}</span>
        {extra && <div className="flex items-center gap-1">{extra}</div>}
      </div>
      {children}
    </div>
  );
}

const box = 'rounded-md border border-border bg-field px-2.5 py-2 font-mono text-xs break-all text-fg';

export function McpSection() {
  const [token, setToken] = React.useState('');
  const [fromEnv, setFromEnv] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [show, setShow] = React.useState(false);
  const [rotating, setRotating] = React.useState(false);
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    api
      .getMCPToken()
      .then((res) => {
        setToken(res.token);
        setFromEnv(res.fromEnv);
      })
      .catch((err: any) => setError(err?.message || '获取 MCP Token 失败'))
      .finally(() => setLoading(false));
  }, []);

  const url = `${window.location.origin}/mcp`;
  const config = JSON.stringify(
    { mcpServers: { vpscoop: { url, headers: { Authorization: `Bearer ${token || '<YOUR_TOKEN>'}` } } } },
    null,
    2,
  );

  const rotate = async () => {
    const ok = await confirm({
      title: '重置 MCP Token？',
      description: '旧 Token 会立即失效，所有已配置的 MCP 客户端都需要换成新 Token 才能继续连接。',
      confirmText: '重置 Token',
      destructive: true,
    });
    if (!ok) return;
    setRotating(true);
    setError('');
    try {
      const res = await api.rotateMCPToken();
      setToken(res.token);
      toast.success('Token 已重置', { description: '记得更新客户端配置' });
    } catch (err: any) {
      setError(err?.message || '重置失败');
    } finally {
      setRotating(false);
    }
  };

  return (
    <>
      <SectionHead title="MCP 接入" desc="让 Claude、Cursor 等 AI 客户端通过 HTTP MCP（Streamable HTTP）管理你的主机，请求需携带 Authorization Bearer 头鉴权。" />
      {error && <Callout tone="danger">{error}</Callout>}

      <Block label="端点" extra={<Button size="sm" variant="ghost" className="h-6" onClick={() => copy(url, '地址')}><Copy /> 复制地址</Button>}>
        <div className={box}>{url}</div>
      </Block>

      <Block
        label={<span className="flex items-center gap-2">Bearer Token {fromEnv && <Badge tone="outline">来自环境变量</Badge>}</span>}
        extra={
          <>
            <Button size="sm" variant="ghost" className="h-6" disabled={!token} onClick={() => setShow((v) => !v)}>
              {show ? <><EyeOff /> 隐藏</> : <><Eye /> 显示</>}
            </Button>
            <Button size="sm" variant="ghost" className="h-6" disabled={!token} onClick={() => copy(token, ' Token')}><Copy /> 复制</Button>
            {!fromEnv && (
              <Button size="sm" variant="danger-ghost" className="h-6" disabled={loading || rotating} onClick={rotate}>
                <RotateCw className={rotating ? 'animate-spin' : undefined} /> 重置
              </Button>
            )}
          </>
        }
      >
        <div className={box}>{loading ? <span className="text-fg-subtle">加载中…</span> : show ? token || '—' : '•'.repeat(32)}</div>
        {fromEnv && <p className="text-xs text-fg-subtle">Token 由服务端环境变量指定，无法在此重置。</p>}
      </Block>

      <Block label="客户端配置示例" extra={<Button size="sm" variant="ghost" className="h-6" onClick={() => copy(config, '配置')}><Copy /> 复制 JSON</Button>}>
        <pre className="overflow-x-auto rounded-md border border-border bg-field p-3 font-mono text-[11px] leading-relaxed text-fg-muted">
          {show ? config : config.replace(token || '\u0000', '•'.repeat(12))}
        </pre>
      </Block>

      <div className="flex gap-2">
        <Button variant="primary" disabled={loading || !token} onClick={() => copy(config, '客户端配置')}><Copy /> 复制客户端配置</Button>
      </div>
    </>
  );
}
