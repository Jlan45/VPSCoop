import React, { useEffect, useState } from 'react';
import { Check, Copy, Cpu, Download, Loader2, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { Host, HostMetrics } from '../types';

interface AgentInstallModalProps {
  host: Host | null;
  metrics?: HostMetrics;
  onClose: () => void;
}

export const AgentInstallModal: React.FC<AgentInstallModalProps> = ({ host, metrics, onClose }) => {
  const [serverUrl, setServerUrl] = useState('');
  const [oneLiner, setOneLiner] = useState('');
  const [windowsOneLiner, setWindowsOneLiner] = useState('');
  const [osTab, setOsTab] = useState<'linux' | 'windows'>('linux');
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [uninstalling, setUninstalling] = useState(false);
  const [copied, setCopied] = useState(false);
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!host) return;
    setLoading(true);
    setOutput('');
    setError('');
    const saved = window.localStorage.getItem('vpscoop-agent-server-url') || '';
    api
      .getMonitorAgentInfo(host.id, saved || undefined)
      .then((res) => {
        setServerUrl(saved || res.serverUrl || window.location.origin);
        setOneLiner(res.oneLiner);
        setWindowsOneLiner(res.windowsOneLiner || '');
        setToken(res.token);
      })
      .catch((e: any) => setError(e?.message || '获取探针配置失败'))
      .finally(() => setLoading(false));
  }, [host]);

  if (!host) return null;

  const isAgentActive = metrics?.source === 'agent' && metrics?.online;

  const refreshOneLiner = async (urlVal: string) => {
    setServerUrl(urlVal);
    if (urlVal.trim()) {
      window.localStorage.setItem('vpscoop-agent-server-url', urlVal.trim());
    }
    try {
      const res = await api.getMonitorAgentInfo(host.id, urlVal.trim());
      setOneLiner(res.oneLiner);
      setWindowsOneLiner(res.windowsOneLiner || '');
    } catch {
      // ignore
    }
  };

  const handleInstall = async () => {
    const u = serverUrl.trim();
    if (!u) {
      setError('请填写 VPS 能够访问到的 VPSCoop 服务端地址（例如 https://panel.example.com）');
      return;
    }
    window.localStorage.setItem('vpscoop-agent-server-url', u);
    setInstalling(true);
    setError('');
    setOutput('');
    try {
      const res = await api.installMonitorAgent(host.id, u);
      setOutput(res.output || '探针已安装并启动，约 2~5 秒内会自动切为探针实时上报。');
    } catch (e: any) {
      setError(e?.message || '一键安装探针失败');
    } finally {
      setInstalling(false);
    }
  };

  const handleUninstall = async () => {
    if (!window.confirm(`确定卸载主机 "${host.name}" 上的 vpscoop-agent 探针吗？`)) return;
    setUninstalling(true);
    setError('');
    setOutput('');
    try {
      const res = await api.uninstallMonitorAgent(host.id);
      setOutput(res.output || '探针已卸载。');
    } catch (e: any) {
      setError(e?.message || '卸载失败');
    } finally {
      setUninstalling(false);
    }
  };

  const activeOneLiner = osTab === 'windows' && windowsOneLiner ? windowsOneLiner : oneLiner;

  const handleCopy = () => {
    navigator.clipboard.writeText(activeOneLiner);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs" onClick={onClose}>
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0e0e11] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 ring-1 ring-emerald-500/30">
              <Cpu className="h-4 w-4 text-emerald-400" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">轻量探针管理 · {host.name}</h3>
              <p className="text-[11px] text-zinc-500">
                {isAgentActive
                  ? `探针运行中 (${metrics?.agentVersion || 'agent'}) · 无需 SSH 长连接`
                  : '部署极简探针后每 2s 主动推送指标，支持 NAT/防火墙后主机'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs">
          {loading ? (
            <div className="flex items-center justify-center py-8 text-zinc-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 正在生成探针令牌...
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <label className="block font-medium text-zinc-300">
                  VPSCoop 服务端上报地址（被控 VPS 需能访问该地址）
                </label>
                <input
                  value={serverUrl}
                  onChange={(e) => refreshOneLiner(e.target.value)}
                  placeholder="https://panel.example.com 或 http://服务端IP:8090"
                  className="w-full rounded-xl border border-white/[0.08] bg-[#141418] px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500/50"
                />
                <p className="text-[11px] text-zinc-500">
                  请避免填写 <span className="font-mono">localhost</span> 或 <span className="font-mono">127.0.0.1</span>，应填写公网域名、公网 IP 或 Tailscale 内网 IP。
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={installing || uninstalling}
                  onClick={handleInstall}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
                >
                  {installing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  {installing ? '正在通过 SSH 部署...' : isAgentActive ? '重新部署 / 更新探针' : '一键 SSH 安装并启动探针'}
                </button>
                <button
                  type="button"
                  disabled={installing || uninstalling}
                  onClick={handleUninstall}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-300 transition hover:bg-red-500/20 disabled:opacity-50"
                >
                  {uninstalling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                  卸载探针
                </button>
              </div>

              <div className="space-y-1.5 border-t border-white/[0.08] pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-zinc-400">手动安装命令（适合 NAT / 无 SSH 凭证主机）</span>
                  <div className="flex items-center gap-1.5">
                    {windowsOneLiner && (
                      <div className="flex items-center rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setOsTab('linux')}
                          className={`rounded px-2 py-0.5 transition ${
                            osTab === 'linux' ? 'bg-white/[0.08] text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          Linux
                        </button>
                        <button
                          type="button"
                          onClick={() => setOsTab('windows')}
                          className={`rounded px-2 py-0.5 transition ${
                            osTab === 'windows' ? 'bg-white/[0.08] text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          Windows
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-white/[0.08]"
                    >
                      {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                      {copied ? '已复制' : '复制'}
                    </button>
                  </div>
                </div>
                <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-white/[0.08] bg-[#08080b] p-3 font-mono text-[10.5px] text-zinc-300">
                  {activeOneLiner}
                </pre>
                <div className="text-[10.5px] text-zinc-500">
                  Host ID: <span className="font-mono text-zinc-400">{host.id}</span> · Token:{' '}
                  <span className="font-mono text-zinc-400">{token.slice(0, 10)}...</span>
                </div>
              </div>

              {output && (
                <pre className="max-h-36 overflow-auto whitespace-pre-wrap rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 font-mono text-[11px] text-emerald-200">
                  {output}
                </pre>
              )}
              {error && (
                <pre className="max-h-36 overflow-auto whitespace-pre-wrap rounded-xl border border-red-500/25 bg-red-500/10 p-3 font-mono text-[11px] text-red-200">
                  {error}
                </pre>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
