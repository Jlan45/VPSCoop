import React, { useEffect, useState } from 'react';
import { Bell, Check, Loader2, Send, X } from 'lucide-react';
import { api } from '../api';
import type { AlertConfig, AlertEvent, Host } from '../types';

interface AlertSettingsModalProps {
  open: boolean;
  hosts: Host[];
  alertsSupported: boolean;
  onClose: () => void;
}

const DEFAULT_CFG: AlertConfig = {
  enabled: false,
  offlineEnabled: true,
  cpuThreshold: 90,
  memThreshold: 90,
  diskThreshold: 90,
  trafficWarnPercent: 80,
  cooldownMinutes: 15,
  telegramBotToken: '',
  telegramChatId: '',
  webhookUrl: '',
  hostTrafficQuotasGB: {},
};

export const AlertSettingsModal: React.FC<AlertSettingsModalProps> = ({
  open,
  hosts,
  alertsSupported,
  onClose,
}) => {
  const [tab, setTab] = useState<'rules' | 'quotas' | 'events'>('rules');
  const [cfg, setCfg] = useState<AlertConfig>(DEFAULT_CFG);
  const [events, setEvents] = useState<AlertEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setMsg('');
    setErr('');
    Promise.all([
      api.getAlertConfig().catch(() => DEFAULT_CFG),
      api.listAlertEvents().catch(() => []),
    ])
      .then(([c, evs]) => {
        setCfg({ ...DEFAULT_CFG, ...c, hostTrafficQuotasGB: c.hostTrafficQuotasGB || {} });
        setEvents(evs);
      })
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  const handleSave = async () => {
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      await api.saveAlertConfig(cfg);
      setMsg('已保存告警与月流量配额配置');
    } catch (e: any) {
      setErr(e?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setMsg('');
    setErr('');
    try {
      await api.testAlertConfig(cfg);
      setMsg('测试通知已发送，请检查 Telegram / Webhook');
    } catch (e: any) {
      setErr(e?.message || '发送测试通知失败');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs" onClick={onClose}>
      <div
        className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0e0e11] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-zinc-100">监控告警与月流量配额</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!alertsSupported && (
          <div className="mx-5 mt-4 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            当前为桌面端纯本地模式：24×7 后台离线告警、历史曲线与月流量累计需要连接常驻 VPSCoop 服务端后自动生效。你仍可提前编辑配置。
          </div>
        )}

        <div className="flex gap-1.5 border-b border-white/[0.08] px-5 pt-3 pb-2.5">
          {([
            ['rules', '阈值与通知渠道'],
            ['quotas', '主机月流量配额 (GB)'],
            ['events', `最近告警 (${events.length})`],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === key ? 'bg-white/[0.1] text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex items-center justify-center py-10 text-xs text-zinc-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载配置...
            </div>
          ) : tab === 'rules' ? (
            <div className="space-y-4 text-xs">
              <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.02] px-3.5 py-2.5">
                <div>
                  <div className="font-medium text-zinc-200">启用自动告警推送</div>
                  <div className="text-[11px] text-zinc-500">触发离线或资源阈值时自动推送 Telegram / Webhook</div>
                </div>
                <input
                  type="checkbox"
                  checked={cfg.enabled}
                  onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })}
                  className="h-4 w-4 accent-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-zinc-400">CPU 告警阈值 (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={cfg.cpuThreshold}
                    onChange={(e) => setCfg({ ...cfg, cpuThreshold: Number(e.target.value) })}
                    className="w-full rounded-lg border border-white/[0.08] bg-[#141418] px-3 py-1.5 font-mono text-zinc-100 outline-none focus:border-emerald-500/50"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-400">内存告警阈值 (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={cfg.memThreshold}
                    onChange={(e) => setCfg({ ...cfg, memThreshold: Number(e.target.value) })}
                    className="w-full rounded-lg border border-white/[0.08] bg-[#141418] px-3 py-1.5 font-mono text-zinc-100 outline-none focus:border-emerald-500/50"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-400">磁盘告警阈值 (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={cfg.diskThreshold}
                    onChange={(e) => setCfg({ ...cfg, diskThreshold: Number(e.target.value) })}
                    className="w-full rounded-lg border border-white/[0.08] bg-[#141418] px-3 py-1.5 font-mono text-zinc-100 outline-none focus:border-emerald-500/50"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-400">月流量预警 (%) / 冷却(分)</span>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={cfg.trafficWarnPercent}
                      onChange={(e) => setCfg({ ...cfg, trafficWarnPercent: Number(e.target.value) })}
                      className="w-1/2 rounded-lg border border-white/[0.08] bg-[#141418] px-2.5 py-1.5 font-mono text-zinc-100 outline-none focus:border-emerald-500/50"
                    />
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      value={cfg.cooldownMinutes}
                      onChange={(e) => setCfg({ ...cfg, cooldownMinutes: Number(e.target.value) })}
                      className="w-1/2 rounded-lg border border-white/[0.08] bg-[#141418] px-2.5 py-1.5 font-mono text-zinc-100 outline-none focus:border-emerald-500/50"
                    />
                  </div>
                </label>
              </div>

              <label className="flex items-center gap-2 text-zinc-300">
                <input
                  type="checkbox"
                  checked={cfg.offlineEnabled}
                  onChange={(e) => setCfg({ ...cfg, offlineEnabled: e.target.checked })}
                  className="h-3.5 w-3.5 accent-emerald-500"
                />
                主机从在线变为离线时立即推送告警
              </label>

              <div className="space-y-2.5 border-t border-white/[0.08] pt-3">
                <div className="font-medium text-zinc-300">Telegram Bot 通知</div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    value={cfg.telegramBotToken}
                    onChange={(e) => setCfg({ ...cfg, telegramBotToken: e.target.value })}
                    placeholder="Bot Token (123456:ABC...)"
                    className="rounded-lg border border-white/[0.08] bg-[#141418] px-3 py-1.5 font-mono text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500/50"
                  />
                  <input
                    value={cfg.telegramChatId}
                    onChange={(e) => setCfg({ ...cfg, telegramChatId: e.target.value })}
                    placeholder="Chat ID (如 123456789)"
                    className="rounded-lg border border-white/[0.08] bg-[#141418] px-3 py-1.5 font-mono text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500/50"
                  />
                </div>
                <div className="font-medium text-zinc-300 pt-1">Webhook URL (JSON POST)</div>
                <input
                  value={cfg.webhookUrl}
                  onChange={(e) => setCfg({ ...cfg, webhookUrl: e.target.value })}
                  placeholder="https://hooks.example.com/..."
                  className="w-full rounded-lg border border-white/[0.08] bg-[#141418] px-3 py-1.5 font-mono text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500/50"
                />
              </div>
            </div>
          ) : tab === 'quotas' ? (
            <div className="space-y-2 text-xs">
              <p className="text-[11px] text-zinc-500">
                为每台主机设置月流量配额（单位 GB，留空或填 0 表示不限制）。超过预警比例将在监控卡片高亮并触发告警。
              </p>
              <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#111114]">
                {hosts.map((h) => (
                  <div key={h.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-zinc-200">{h.name}</div>
                      <div className="truncate font-mono text-[10px] text-zinc-500">{h.host}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <input
                        type="number"
                        min={0}
                        step={50}
                        placeholder="0"
                        value={cfg.hostTrafficQuotasGB[h.id] || ''}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          const next = { ...cfg.hostTrafficQuotasGB };
                          if (!val || val <= 0) delete next[h.id];
                          else next[h.id] = val;
                          setCfg({ ...cfg, hostTrafficQuotasGB: next });
                        }}
                        className="w-24 rounded-lg border border-white/[0.08] bg-[#18181d] px-2.5 py-1 text-right font-mono text-zinc-100 outline-none focus:border-emerald-500/50"
                      />
                      <span className="text-zinc-500">GB</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-2 text-xs">
              {events.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/[0.08] py-10 text-center text-zinc-500">
                  暂无历史告警记录
                </div>
              ) : (
                events.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-xl border border-white/[0.08] bg-[#111114] px-3.5 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          ev.severity === 'critical'
                            ? 'bg-red-500/15 text-red-300'
                            : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {ev.kind.toUpperCase()}
                      </span>
                      <span className="font-mono text-[10px] text-zinc-500">
                        {new Date(ev.createdAt * 1000).toLocaleString()}
                      </span>
                    </div>
                    <div className="mt-1 text-zinc-200">{ev.message}</div>
                  </div>
                ))
              )}
            </div>
          )}

          {msg && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              {msg}
            </div>
          )}
          {err && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {err}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.08] px-5 py-3.5">
          <button
            type="button"
            disabled={testing}
            onClick={handleTest}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-xs text-zinc-300 transition hover:bg-white/[0.08]"
          >
            {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5 text-sky-400" />}
            发送测试通知
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-white/[0.08] px-3.5 py-1.5 text-xs text-zinc-400 hover:text-zinc-200"
            >
              关闭
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              保存配置
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
