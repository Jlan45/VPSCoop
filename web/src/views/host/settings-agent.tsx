import * as React from 'react';
import { Check, Copy, Download, Loader2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { confirm } from '@/components/ui/confirm';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { Badge } from '@/components/ops';
import { FormSection } from '@/components/host-form/FormSection';
import { useApp } from '@/app/context';
import { api } from '../../api';
import type { Host } from '../../types';
import { copyText } from '@/lib/clipboard';

const URL_KEY = 'vpscoop-agent-server-url';

export function AgentSection({ host }: { host: Host }) {
  const { metrics } = useApp();
  const m = metrics[host.id];
  const active = m?.source === 'agent' && m.online;
  const [serverUrl, setServerUrl] = React.useState('');
  const [oneLiner, setOneLiner] = React.useState('');
  const [token, setToken] = React.useState('');
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState<'install' | 'uninstall' | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [output, setOutput] = React.useState('');
  const [error, setError] = React.useState('');
  const debounce = React.useRef<number>(undefined);

  React.useEffect(() => {
    let ignore = false;
    const saved = localStorage.getItem(URL_KEY) || '';
    setLoading(true);
    api
      .getMonitorAgentInfo(host.id, saved || undefined)
      .then((res) => {
        if (ignore) return;
        setServerUrl(saved || res.serverUrl || window.location.origin);
        setOneLiner(res.oneLiner);
        setToken(res.token);
      })
      .catch((e) => !ignore && setError(e?.message || '获取探针配置失败'))
      .finally(() => !ignore && setLoading(false));
    return () => {
      ignore = true;
      window.clearTimeout(debounce.current);
    };
  }, [host.id]);

  const changeUrl = (v: string) => {
    setServerUrl(v);
    if (v.trim()) localStorage.setItem(URL_KEY, v.trim());
    window.clearTimeout(debounce.current);
    debounce.current = window.setTimeout(() => {
      api.getMonitorAgentInfo(host.id, v.trim()).then((res) => setOneLiner(res.oneLiner)).catch(() => {});
    }, 400);
  };

  const install = async () => {
    const u = serverUrl.trim();
    if (!u) return setError('请填写被控 VPS 能访问到的 VPSCoop 服务端地址（例如 https://panel.example.com）');
    localStorage.setItem(URL_KEY, u);
    setBusy('install');
    setError('');
    setOutput('');
    try {
      const res = await api.installMonitorAgent(host.id, u);
      setOutput(res.output || '探针已安装并启动，约 2~5 秒内会切换为探针实时上报。');
      toast.success(active ? '探针已重新部署' : '探针已安装');
    } catch (e: any) {
      setError(e?.message || '一键安装探针失败');
    } finally {
      setBusy(null);
    }
  };

  const uninstall = async () => {
    const ok = await confirm({
      title: `卸载 ${host.name} 上的探针？`,
      description: '会停止并删除 vpscoop-agent 服务，之后监控回退为 SSH 采集。',
      confirmText: '卸载',
      destructive: true,
    });
    if (!ok) return;
    setBusy('uninstall');
    setError('');
    setOutput('');
    try {
      const res = await api.uninstallMonitorAgent(host.id);
      setOutput(res.output || '探针已卸载。');
      toast.success('探针已卸载');
    } catch (e: any) {
      setError(e?.message || '卸载失败');
    } finally {
      setBusy(null);
    }
  };

  const copy = async () => {
    if (!(await copyText(oneLiner))) {
      toast.error('复制失败', { description: '浏览器拒绝访问剪贴板，请手动选择复制' });
      return;
    }
    setCopied(true);
    toast.success('已复制安装命令');
    window.setTimeout(() => setCopied(false), 1600);
  };

  const statusBadge = active ? (
    <Badge tone="success">探针在线{m?.agentVersion ? ` · ${m.agentVersion}` : ''}</Badge>
  ) : m?.online ? (
    <Badge>SSH 采集中</Badge>
  ) : m ? (
    <Badge tone="danger">无上报</Badge>
  ) : (
    <Badge>未监控</Badge>
  );

  return (
    <FormSection
      title="监控探针"
      desc="部署极简探针后每 2 秒主动推送指标，无需 SSH 长连接，NAT / 防火墙后的主机也能监控。"
      action={statusBadge}
    >
      <div className="grid gap-4 rounded-lg border border-border p-4">
        {loading ? (
          <div className="flex items-center gap-2 py-4 text-xs text-fg-muted"><Loader2 className="size-3.5 animate-spin" /> 正在生成探针令牌…</div>
        ) : (
          <>
            <Field label="上报地址" hint={<>被控 VPS 需能访问该地址。不要填 <span className="font-mono">localhost</span> / <span className="font-mono">127.0.0.1</span>，应填公网域名、公网 IP 或 Tailscale IP。</>}>
              <Input className="font-mono" value={serverUrl} onChange={(e) => changeUrl(e.target.value)} placeholder="https://panel.example.com 或 http://服务端IP:8090" />
            </Field>

            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={install} loading={busy === 'install'} disabled={!!busy}>
                {busy !== 'install' && <Download />} {active ? '重新部署 / 更新探针' : '一键 SSH 安装并启动'}
              </Button>
              <Button size="sm" variant="danger-ghost" onClick={uninstall} loading={busy === 'uninstall'} disabled={!!busy}>
                {busy !== 'uninstall' && <Trash2 />} 卸载探针
              </Button>
              {busy && <span className="text-xs text-fg-muted">{busy === 'install' ? '正在通过 SSH 下载并启动探针…' : '正在通过 SSH 卸载…'}</span>}
            </div>

            {output && <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all rounded-md border border-success/25 bg-success/5 p-3 font-mono text-[11px] text-fg-secondary">{output}</pre>}
            {error && <Callout tone="danger"><pre className="whitespace-pre-wrap break-all font-mono text-[11px]">{error}</pre></Callout>}

            <div className="grid gap-1.5 border-t border-border pt-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-fg-secondary">手动安装命令 <span className="font-normal text-fg-subtle">· 适合 NAT / 无 SSH 凭证的主机</span></span>
                <Button size="sm" variant="ghost" onClick={copy} disabled={!oneLiner}>
                  {copied ? <Check className="text-success" /> : <Copy />} {copied ? '已复制' : '复制'}
                </Button>
              </div>
              <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-field p-3 font-mono text-[11px] text-fg-secondary">{oneLiner || '—'}</pre>
              <div className="text-[11px] text-fg-subtle">
                Host ID <span className="font-mono text-fg-muted">{host.id}</span> · Token <span className="font-mono text-fg-muted">{token ? `${token.slice(0, 10)}…` : '—'}</span>
              </div>
            </div>
          </>
        )}
      </div>
    </FormSection>
  );
}
