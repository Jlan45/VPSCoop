import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Bot,
  Brain,
  ChevronDown,
  ChevronRight,
  ImagePlus,
  Loader2,
  Plus,
  Send,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { Host } from '../types';

interface AgentDrawerProps {
  open: boolean;
  onClose: () => void;
  hosts: Host[];
  onHostsChanged: () => void | Promise<void>;
  initialPrompt?: string;
  onConsumeInitialPrompt?: () => void;
}

interface ImageAttachment {
  id: string;
  type: 'image';
  data: string; // base64 without data: prefix
  mimeType: string;
  previewUrl: string;
  name: string;
}

interface ToolCallItem {
  id: string;
  name: string;
  args?: any;
  status: 'running' | 'done' | 'error';
  resultText?: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  thinking?: string;
  images?: { data: string; mimeType: string }[];
  toolCalls?: ToolCallItem[];
  streaming?: boolean;
}

interface PiModelInfo {
  provider: string;
  id: string;
  name?: string;
  input?: string[];
}

const MUTATING_TOOLS = new Set([
  'update_host',
  'add_host',
  'delete_host',
  'inject_host_key',
  'tailscale_check',
  'tailscale_inject',
]);

const QUICK_PROMPTS = [
  {
    label: '整理现有 VPS 分组与标签',
    prompt: '请先查看我现有的所有 VPS 主机，按服务商、地区和用途帮我梳理一份分组和标签整理方案，确认合理后直接用 update_host 帮我整理好。',
  },
  {
    label: '排查即将到期主机',
    prompt: '帮我检查未来 30 天内即将到期或已过期的主机，按紧急程度汇总费用与续费周期。',
  },
  {
    label: '从已上传 Invoice 同步账单',
    prompt: '帮我查看已上传的 Invoice 列表，读取其中尚未同步到主机记录的账单或截图，提取价格、币种、周期和到期时间并更新对应主机。',
  },
];

function extractTextFromContent(content: any): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text)
    .join('\n');
}

function extractThinkingFromContent(content: any): string {
  if (!Array.isArray(content)) return '';
  return content
    .filter((c) => c && c.type === 'thinking' && typeof c.thinking === 'string')
    .map((c) => c.thinking)
    .join('\n');
}

function extractImagesFromContent(content: any): { data: string; mimeType: string }[] {
  if (!Array.isArray(content)) return [];
  return content
    .filter((c) => c && c.type === 'image' && typeof c.data === 'string')
    .map((c) => ({ data: c.data, mimeType: c.mimeType || 'image/png' }));
}

function extractToolCallsFromContent(content: any): ToolCallItem[] {
  if (!Array.isArray(content)) return [];
  return content
    .filter((c) => c && c.type === 'toolCall')
    .map((c) => ({
      id: c.id || `${c.name}-${Math.random()}`,
      name: String(c.name || 'tool').replace(/^mcp__vpscoop__/, ''),
      args: c.arguments,
      status: 'done' as const,
    }));
}

function convertHistoryMessages(rawMessages: any[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of rawMessages) {
    if (!m) continue;
    if (m.role === 'toolResult') {
      const tcId = m.toolCallId;
      const resultText = extractTextFromContent(m.content);
      for (let i = out.length - 1; i >= 0; i--) {
        const tcs = out[i].toolCalls;
        if (!tcs?.length) continue;
        const idx = tcs.findIndex((t) => t.id === tcId);
        if (idx >= 0) {
          tcs[idx] = {
            ...tcs[idx],
            status: m.isError ? 'error' : 'done',
            resultText,
          };
          break;
        }
      }
      continue;
    }
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const text = extractTextFromContent(m.content);
    const thinking = m.role === 'assistant' ? extractThinkingFromContent(m.content) : '';
    const images = extractImagesFromContent(m.content);
    const toolCalls = m.role === 'assistant' ? extractToolCallsFromContent(m.content) : [];
    if (!text && !thinking && images.length === 0 && toolCalls.length === 0) continue;
    out.push({
      id: m.id || `hist-${out.length}-${Date.now()}`,
      role: m.role,
      text,
      thinking: thinking || undefined,
      images: images.length > 0 ? images : undefined,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
    });
  }
  return out;
}

async function fileToImageAttachment(file: File): Promise<ImageAttachment | null> {
  if (!file.type.startsWith('image/')) return null;
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx < 0) {
        resolve(null);
        return;
      }
      const base64 = result.slice(commaIdx + 1);
      resolve({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        type: 'image',
        data: base64,
        mimeType: file.type || 'image/png',
        previewUrl: result,
        name: file.name || 'screenshot.png',
      });
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

export const AgentDrawer: React.FC<AgentDrawerProps> = ({
  open,
  onClose,
  hosts,
  onHostsChanged,
  initialPrompt,
  onConsumeInitialPrompt,
}) => {
  const [statusLoading, setStatusLoading] = useState(false);
  const [agentAvailable, setAgentAvailable] = useState<boolean | null>(null);
  const [agentError, setAgentError] = useState<string>('');
  const [connected, setConnected] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);

  const [models, setModels] = useState<PiModelInfo[]>([]);
  const [currentModel, setCurrentModel] = useState<PiModelInfo | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ImageAttachment[]>([]);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [expandedThinking, setExpandedThinking] = useState<Record<string, boolean>>({});
  const [dragOver, setDragOver] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mutatedInTurnRef = useRef(false);

  useEffect(() => {
    if (open && initialPrompt) {
      setInput(initialPrompt);
      onConsumeInitialPrompt?.();
    }
  }, [open, initialPrompt, onConsumeInitialPrompt]);

  const sendRPC = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(payload));
    return true;
  }, []);

  // Auto-scroll to bottom when messages update
  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, open]);

  // Check agent status & connect WebSocket when opened
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let retries = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const init = async () => {
      setStatusLoading(true);
      setAgentError('');
      try {
        const st = await api.agentStatus();
        if (cancelled) return;
        setAgentAvailable(st.available);
        if (!st.available) {
          setAgentError(st.error || '未检测到 pi CLI');
          setStatusLoading(false);
          return;
        }
      } catch (err: any) {
        if (cancelled) return;
        setAgentAvailable(false);
        setAgentError(err?.message || '无法获取 Agent 状态');
        setStatusLoading(false);
        return;
      }
      setStatusLoading(false);

      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        return;
      }
      connect();
    };

    const connect = () => {
      if (cancelled) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/api/ws/agent`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) return;
        setConnected(true);
      };

      ws.onclose = () => {
        if (cancelled || wsRef.current !== ws) return;
        setConnected(false);
        setIsStreaming(false);
        wsRef.current = null;
        // Backend restarts pi on demand, so just keep the socket alive while the drawer is open.
        if (retries >= 6) return; // persistent start failure: keep the error visible, stop respawning pi
        const delay = Math.min(1000 * 2 ** retries, 15000);
        retries += 1;
        retryTimer = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        if (cancelled) return;
        setAgentError((prev) => prev || 'WebSocket 连接失败，正在自动重连...');
      };

      ws.onmessage = (ev) => {
        if (cancelled) return;
        let msg: any;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }

        if (msg.type === 'agent_ready') {
          retries = 0;
          setAgentError('');
          ws.send(JSON.stringify({ type: 'get_state' }));
          ws.send(JSON.stringify({ type: 'get_available_models' }));
          ws.send(JSON.stringify({ type: 'get_messages' }));
          return;
        }

        if (msg.type === 'agent_error' || msg.type === 'agent_process_exit') {
          setAgentError(msg.error || 'Agent 进程异常退出');
          setIsStreaming(false);
          return;
        }

        if (msg.type === 'response') {
          if (!msg.success) {
            setAgentError(msg.error || `指令 ${msg.command} 失败`);
            return;
          }
          if (msg.command === 'get_state' && msg.data) {
            if (msg.data.model) setCurrentModel(msg.data.model);
            setIsStreaming(Boolean(msg.data.isStreaming));
          } else if (msg.command === 'get_available_models' && msg.data?.models) {
            setModels(msg.data.models);
          } else if (msg.command === 'set_model' && msg.data) {
            setCurrentModel(msg.data);
          } else if (msg.command === 'get_messages' && Array.isArray(msg.data?.messages)) {
            setMessages(convertHistoryMessages(msg.data.messages));
          } else if (msg.command === 'new_session') {
            setMessages([]);
            setAgentError('');
          }
          return;
        }

        if (msg.type === 'agent_start') {
          mutatedInTurnRef.current = false;
          setIsStreaming(true);
          return;
        }

        if (msg.type === 'agent_end') {
          setIsStreaming(false);
          setMessages((prev) =>
            prev.map((m) => (m.streaming ? { ...m, streaming: false } : m))
          );
          if (mutatedInTurnRef.current) {
            mutatedInTurnRef.current = false;
            void onHostsChanged();
          }
          return;
        }

        if (msg.type === 'message_start' && msg.message?.role === 'assistant') {
          setMessages((prev) => [
            ...prev,
            {
              id: msg.message.id || `ast-${Date.now()}`,
              role: 'assistant',
              text: extractTextFromContent(msg.message.content),
              thinking: extractThinkingFromContent(msg.message.content) || undefined,
              toolCalls: [],
              streaming: true,
            },
          ]);
          return;
        }

        if (msg.type === 'message_update') {
          const evt = msg.assistantMessageEvent;
          if (evt?.type === 'thinking_delta' && typeof evt.delta === 'string') {
            setMessages((prev) => {
              const next = [...prev];
              const last = next[next.length - 1];
              if (last && last.role === 'assistant' && last.streaming) {
                next[next.length - 1] = {
                  ...last,
                  thinking: (last.thinking || '') + evt.delta,
                };
                return next;
              }
              return [
                ...next,
                {
                  id: `ast-${Date.now()}`,
                  role: 'assistant',
                  text: '',
                  thinking: evt.delta,
                  toolCalls: [],
                  streaming: true,
                },
              ];
            });
          } else if (evt?.type === 'text_delta' && typeof evt.delta === 'string') {
            setMessages((prev) => {
              const next = [...prev];
              const last = next[next.length - 1];
              if (last && last.role === 'assistant' && last.streaming) {
                next[next.length - 1] = { ...last, text: last.text + evt.delta };
                return next;
              }
              return [
                ...next,
                {
                  id: `ast-${Date.now()}`,
                  role: 'assistant',
                  text: evt.delta,
                  toolCalls: [],
                  streaming: true,
                },
              ];
            });
          } else if (msg.message?.role === 'assistant') {
            const fullText = extractTextFromContent(msg.message.content);
            const fullThinking = extractThinkingFromContent(msg.message.content);
            if (fullText || fullThinking) {
              setMessages((prev) => {
                const next = [...prev];
                const last = next[next.length - 1];
                if (last && last.role === 'assistant' && last.streaming) {
                  next[next.length - 1] = {
                    ...last,
                    text: fullText || last.text,
                    thinking: fullThinking || last.thinking,
                  };
                  return next;
                }
                return next;
              });
            }
          }
          return;
        }

        if (msg.type === 'message_end' && msg.message?.role === 'assistant') {
          const finalText = extractTextFromContent(msg.message.content);
          const finalThinking = extractThinkingFromContent(msg.message.content);
          const errText =
            msg.message.stopReason === 'error' && msg.message.errorMessage
              ? `⚠️ 模型调用失败: ${msg.message.errorMessage}`
              : '';
          setMessages((prev) => {
            const next = [...prev];
            const last = next[next.length - 1];
            if (last && last.role === 'assistant') {
              next[next.length - 1] = {
                ...last,
                text: finalText || last.text || errText,
                thinking: finalThinking || last.thinking,
                streaming: false,
              };
            } else if (errText) {
              next.push({
                id: msg.message.id || `ast-err-${Date.now()}`,
                role: 'assistant',
                text: errText,
                thinking: finalThinking || undefined,
                streaming: false,
              });
            }
            return next;
          });
          if (errText) {
            setAgentError(msg.message.errorMessage);
          }
          return;
        }

        if (msg.type === 'tool_execution_start') {
          const shortName = String(msg.toolName || 'tool').replace(/^mcp__vpscoop__/, '');
          if (MUTATING_TOOLS.has(shortName)) {
            mutatedInTurnRef.current = true;
          }
          const tc: ToolCallItem = {
            id: msg.toolCallId || `tc-${Date.now()}`,
            name: shortName,
            args: msg.args,
            status: 'running',
          };
          setMessages((prev) => {
            const next = [...prev];
            const last = next[next.length - 1];
            if (last && last.role === 'assistant') {
              const existing = last.toolCalls || [];
              next[next.length - 1] = {
                ...last,
                toolCalls: [...existing, tc],
              };
              return next;
            }
            return [
              ...next,
              {
                id: `ast-${Date.now()}`,
                role: 'assistant',
                text: '',
                toolCalls: [tc],
                streaming: true,
              },
            ];
          });
          return;
        }

        if (msg.type === 'tool_execution_end') {
          const shortName = String(msg.toolName || 'tool').replace(/^mcp__vpscoop__/, '');
          if (!msg.isError && MUTATING_TOOLS.has(shortName)) {
            void onHostsChanged();
          }
          const resultText =
            typeof msg.result === 'string'
              ? msg.result
              : msg.result?.content
                ? extractTextFromContent(msg.result.content)
                : JSON.stringify(msg.result, null, 2);
          setMessages((prev) =>
            prev.map((m) => {
              if (!m.toolCalls?.length) return m;
              const updated = m.toolCalls.map((tc) =>
                tc.id === msg.toolCallId
                  ? {
                      ...tc,
                      status: (msg.isError ? 'error' : 'done') as 'done' | 'error',
                      resultText,
                    }
                  : tc
              );
              return { ...m, toolCalls: updated };
            })
          );
        }
      };
    };

    void init();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [open, onHostsChanged]);

  // Close WS on unmount
  useEffect(() => {
    return () => {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, []);

  const handleAddFiles = useCallback(async (files: FileList | File[]) => {
    const list = Array.from(files);
    const converted = await Promise.all(list.map(fileToImageAttachment));
    const valid = converted.filter((x): x is ImageAttachment => Boolean(x));
    if (valid.length > 0) {
      setAttachments((prev) => [...prev, ...valid]);
    }
  }, []);

  const handlePaste = useCallback(
    async (e: React.ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) imageFiles.push(f);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        await handleAddFiles(imageFiles);
      }
    },
    [handleAddFiles]
  );

  const handleSend = useCallback(
    (overrideText?: string) => {
      const text = (overrideText ?? input).trim();
      if (!text && attachments.length === 0) return;
      if (!connected) return;

      const imgs = attachments.map((a) => ({
        type: 'image' as const,
        data: a.data,
        mimeType: a.mimeType,
      }));

      const ok = sendRPC({
        type: 'prompt',
        message: text || '请识别这张截图中的 VPS 价格、计费周期和到期时间，并匹配更新对应主机信息。',
        images: imgs.length > 0 ? imgs : undefined,
        streamingBehavior: isStreaming ? 'steer' : undefined,
      });

      if (ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: `usr-${Date.now()}`,
            role: 'user',
            text: text || '（已发送截图）',
            images: imgs.length > 0 ? imgs.map((i) => ({ data: i.data, mimeType: i.mimeType })) : undefined,
          },
        ]);
        if (!overrideText) setInput('');
        setAttachments([]);
        setAgentError('');
      }
    },
    [attachments, connected, input, isStreaming, sendRPC]
  );

  const supportsImage = useMemo(() => {
    return currentModel?.input?.includes('image') ?? false;
  }, [currentModel]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]">
      <div className="fixed inset-0" onClick={onClose} />
      <aside
        className="relative z-10 flex h-full w-full max-w-[520px] flex-col border-l border-white/[0.08] bg-[#0e0e11] text-zinc-100 shadow-2xl"
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={async (e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files?.length) {
            await handleAddFiles(e.dataTransfer.files);
          }
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-500/15 text-violet-400">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-zinc-100">AI 运维助理</h2>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                    connected
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      connected ? 'bg-emerald-400' : 'bg-zinc-500'
                    }`}
                  />
                  {connected ? 'pi RPC 已连接' : '未连接'}
                </span>
              </div>
              <p className="text-[11px] text-zinc-500">
                已托管 {hosts.length} 台 VPS · 支持自然语言整理与截图/账单识别
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => sendRPC({ type: 'new_session' })}
              disabled={!connected || isStreaming}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-300 transition hover:bg-white/[0.08] disabled:opacity-40"
              title="开启新会话"
            >
              <Plus className="h-3.5 w-3.5" />
              新会话
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/[0.06] hover:text-zinc-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Model Bar */}
        {connected && models.length > 0 && (
          <div className="flex items-center justify-between border-b border-white/[0.06] bg-[#09090b] px-4 py-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-zinc-500">模型:</span>
              <select
                value={currentModel ? `${currentModel.provider}/${currentModel.id}` : ''}
                onChange={(e) => {
                  const [provider, ...rest] = e.target.value.split('/');
                  const modelId = rest.join('/');
                  if (provider && modelId) {
                    sendRPC({ type: 'set_model', provider, modelId });
                  }
                }}
                className="max-w-[260px] rounded-md border border-white/[0.08] bg-zinc-900/80 px-2 py-1 text-xs text-zinc-200 outline-none focus:border-violet-500/50"
              >
                {models.map((m) => {
                  const hasImg = m.input?.includes('image');
                  return (
                    <option key={`${m.provider}/${m.id}`} value={`${m.provider}/${m.id}`}>
                      {m.provider}/{m.name || m.id} {hasImg ? '🖼️' : ''}
                    </option>
                  );
                })}
              </select>
            </div>
            {attachments.length > 0 && !supportsImage && (
              <span className="text-[11px] text-amber-400">
                当前模型不支持识图，建议切换带 🖼️ 的模型
              </span>
            )}
          </div>
        )}

        {/* Messages */}
        <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto p-4">
          {statusLoading && (
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在检查 pi 运行环境...
            </div>
          )}

          {agentAvailable === false && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              <div className="font-medium">未检测到 pi CLI</div>
              <p className="mt-1 text-amber-200/80">{agentError}</p>
              <p className="mt-1 text-zinc-400">
                请确认宿主机已安装 `pi` 并位于 PATH 或 `~/.local/bin/pi`（也可通过环境变量
                `VPSCOOP_PI_BIN` 指定路径）。
              </p>
            </div>
          )}

          {agentError && agentAvailable !== false && (
            <div className="whitespace-pre-wrap break-words rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {agentError}
            </div>
          )}

          {messages.length === 0 && agentAvailable !== false && !statusLoading && (
            <div className="space-y-4 pt-6">
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4">
                <div className="flex items-center gap-2 text-sm font-medium text-zinc-200">
                  <Bot className="h-4 w-4 text-violet-400" />
                  你好，我是你的 VPSCoop 运维助理
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                  你可以直接用自然语言让我整理主机分组/标签、排查到期账单，或者直接
                  <strong className="text-zinc-200">粘贴 / 拖入服务商截图</strong>
                  ，我会自动提取价格与到期时间并更新主机记录。
                </p>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-medium text-zinc-500">快捷指令</div>
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    disabled={!connected || isStreaming}
                    onClick={() => handleSend(q.prompt)}
                    className="block w-full rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2.5 text-left text-xs text-zinc-300 transition hover:border-violet-500/30 hover:bg-violet-500/10 disabled:opacity-40"
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-violet-600/25 text-zinc-100 border border-violet-500/30'
                    : 'bg-[#16161b] text-zinc-200 border border-white/[0.08] w-full'
                }`}
              >
                {m.images && m.images.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-2">
                    {m.images.map((img, idx) => (
                      <img
                        key={idx}
                        src={`data:${img.mimeType};base64,${img.data}`}
                        alt="attachment"
                        className="max-h-40 rounded-lg border border-white/10 object-contain"
                      />
                    ))}
                  </div>
                )}

                {m.thinking && (
                  <div className="mb-2 rounded-lg border border-violet-500/20 bg-violet-500/[0.06] text-[11px]">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedThinking((prev) => ({
                          ...prev,
                          [m.id]: !(prev[m.id] ?? Boolean(m.streaming && !m.text)),
                        }))
                      }
                      className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-violet-300/90"
                    >
                      <span className="flex items-center gap-1.5 font-medium">
                        {m.streaming && !m.text ? (
                          <Loader2 className="h-3 w-3 animate-spin text-violet-400" />
                        ) : (
                          <Brain className="h-3 w-3 text-violet-400" />
                        )}
                        思考过程
                      </span>
                      {(expandedThinking[m.id] ?? Boolean(m.streaming && !m.text)) ? (
                        <ChevronDown className="h-3 w-3 text-violet-400/70" />
                      ) : (
                        <ChevronRight className="h-3 w-3 text-violet-400/70" />
                      )}
                    </button>
                    {(expandedThinking[m.id] ?? Boolean(m.streaming && !m.text)) && (
                      <div className="max-h-48 overflow-y-auto border-t border-violet-500/15 px-2.5 py-2 whitespace-pre-wrap break-words text-[11px] leading-relaxed text-zinc-400">
                        {m.thinking}
                      </div>
                    )}
                  </div>
                )}

                {m.toolCalls && m.toolCalls.length > 0 && (
                  <div className="mb-2 space-y-1.5">
                    {m.toolCalls.map((tc) => {
                      const isExp = Boolean(expandedTools[tc.id]);
                      return (
                        <div
                          key={tc.id}
                          className="rounded-lg border border-white/[0.08] bg-zinc-950/60 text-[11px]"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTools((prev) => ({ ...prev, [tc.id]: !prev[tc.id] }))
                            }
                            className="flex w-full items-center justify-between px-2.5 py-1.5 text-left"
                          >
                            <span className="flex items-center gap-1.5 font-mono text-zinc-300">
                              {tc.status === 'running' ? (
                                <Loader2 className="h-3 w-3 animate-spin text-violet-400" />
                              ) : (
                                <Wrench
                                  className={`h-3 w-3 ${
                                    tc.status === 'error' ? 'text-red-400' : 'text-emerald-400'
                                  }`}
                                />
                              )}
                              <span>{tc.name}</span>
                              <span
                                className={`rounded px-1.5 py-0.5 font-sans text-[10px] ${
                                  tc.status === 'running'
                                    ? 'bg-violet-500/15 text-violet-300'
                                    : tc.status === 'error'
                                      ? 'bg-red-500/15 text-red-300'
                                      : 'bg-emerald-500/15 text-emerald-300'
                                }`}
                              >
                                {tc.status === 'running'
                                  ? '执行中'
                                  : tc.status === 'error'
                                    ? '失败'
                                    : '完成'}
                              </span>
                            </span>
                            {isExp ? (
                              <ChevronDown className="h-3 w-3 text-zinc-500" />
                            ) : (
                              <ChevronRight className="h-3 w-3 text-zinc-500" />
                            )}
                          </button>
                          {isExp && (
                            <div className="border-t border-white/[0.06] px-2.5 py-2 font-mono text-[10px] text-zinc-400">
                              {tc.args && (
                                <div className="mb-1.5 whitespace-pre-wrap break-all">
                                  参数: {JSON.stringify(tc.args, null, 2)}
                                </div>
                              )}
                              {tc.resultText && (
                                <div className="max-h-48 overflow-y-auto whitespace-pre-wrap break-all text-zinc-300">
                                  {tc.resultText}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {m.text &&
                  (m.role === 'assistant' ? (
                    <div className="agent-markdown space-y-2 break-words text-xs leading-relaxed text-zinc-200">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          h1: ({ children }) => (
                            <h1 className="mt-3 mb-1.5 text-sm font-semibold text-zinc-100">
                              {children}
                            </h1>
                          ),
                          h2: ({ children }) => (
                            <h2 className="mt-2.5 mb-1 text-[13px] font-semibold text-zinc-100">
                              {children}
                            </h2>
                          ),
                          h3: ({ children }) => (
                            <h3 className="mt-2 mb-1 text-xs font-semibold text-zinc-200">
                              {children}
                            </h3>
                          ),
                          p: ({ children }) => <p className="my-1 leading-relaxed">{children}</p>,
                          ul: ({ children }) => (
                            <ul className="my-1 list-disc space-y-0.5 pl-4">{children}</ul>
                          ),
                          ol: ({ children }) => (
                            <ol className="my-1 list-decimal space-y-0.5 pl-4">{children}</ol>
                          ),
                          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
                          blockquote: ({ children }) => (
                            <blockquote className="my-1.5 border-l-2 border-violet-500/40 pl-2.5 text-zinc-400">
                              {children}
                            </blockquote>
                          ),
                          hr: () => <hr className="my-2 border-white/[0.08]" />,
                          a: ({ href, children }) => (
                            <a
                              href={href}
                              target="_blank"
                              rel="noreferrer"
                              className="text-violet-400 underline hover:text-violet-300"
                            >
                              {children}
                            </a>
                          ),
                          code: ({ className, children, ...props }) => {
                            const isBlock = Boolean(className?.includes('language-'));
                            if (isBlock) {
                              return (
                                <code className="font-mono text-[11px] text-zinc-200" {...props}>
                                  {children}
                                </code>
                              );
                            }
                            return (
                              <code
                                className="rounded bg-white/[0.08] px-1 py-0.5 font-mono text-[11px] text-violet-300"
                                {...props}
                              >
                                {children}
                              </code>
                            );
                          },
                          pre: ({ children }) => (
                            <pre className="my-1.5 overflow-x-auto rounded-lg border border-white/[0.08] bg-zinc-950/60 p-2.5 font-mono text-[11px] leading-snug">
                              {children}
                            </pre>
                          ),
                          table: ({ children }) => (
                            <div className="my-2 overflow-x-auto rounded-lg border border-white/[0.08]">
                              <table className="w-full border-collapse text-left text-[11px]">
                                {children}
                              </table>
                            </div>
                          ),
                          thead: ({ children }) => (
                            <thead className="bg-white/[0.04] text-zinc-300">{children}</thead>
                          ),
                          th: ({ children }) => (
                            <th className="border-b border-white/[0.08] px-2.5 py-1.5 font-medium">
                              {children}
                            </th>
                          ),
                          td: ({ children }) => (
                            <td className="border-t border-white/[0.06] px-2.5 py-1.5 text-zinc-300">
                              {children}
                            </td>
                          ),
                        }}
                      >
                        {m.text}
                      </ReactMarkdown>
                    </div>
                  ) : (
                    <div className="whitespace-pre-wrap break-words">{m.text}</div>
                  ))}

                {m.streaming && !m.text && (!m.toolCalls || m.toolCalls.length === 0) && (
                  <span className="inline-flex items-center gap-1.5 text-zinc-400">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    思考中...
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Drag overlay hint */}
        {dragOver && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-violet-500/10 backdrop-blur-[1px]">
            <div className="rounded-xl border border-violet-400/50 bg-[#0e0e11] px-4 py-3 text-xs font-medium text-violet-300">
              松开以添加截图 / Invoice 图片
            </div>
          </div>
        )}

        {/* Composer */}
        <div className="border-t border-white/[0.08] bg-[#09090b] p-3">
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {attachments.map((att) => (
                <div key={att.id} className="group relative">
                  <img
                    src={att.previewUrl}
                    alt={att.name}
                    className="h-14 w-14 rounded-lg border border-white/15 object-cover"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setAttachments((prev) => prev.filter((x) => x.id !== att.id))
                    }
                    className="absolute -right-1.5 -top-1.5 rounded-full bg-zinc-900 p-0.5 text-zinc-300 ring-1 ring-white/20 hover:text-red-400"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) void handleAddFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-2.5 text-zinc-400 transition hover:bg-white/[0.08] hover:text-zinc-200"
              title="上传截图（也支持直接 Ctrl+V 粘贴或拖拽）"
            >
              <ImagePlus className="h-4 w-4" />
            </button>

            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              rows={2}
              placeholder="输入运维指令，或 Ctrl+V 粘贴账单截图（Enter 发送，Shift+Enter 换行）..."
              className="flex-1 resize-none rounded-xl border border-white/[0.08] bg-zinc-900/80 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-violet-500/50"
            />

            {isStreaming ? (
              <button
                type="button"
                onClick={() => sendRPC({ type: 'abort' })}
                className="rounded-xl bg-red-500/20 p-2.5 text-red-300 ring-1 ring-red-500/30 transition hover:bg-red-500/30"
                title="停止生成"
              >
                <Square className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={!connected || (!input.trim() && attachments.length === 0)}
                onClick={() => handleSend()}
                className="rounded-xl bg-violet-600 p-2.5 text-white transition hover:bg-violet-500 disabled:opacity-40"
                title="发送"
              >
                <Send className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
};
