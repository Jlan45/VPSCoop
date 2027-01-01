import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Brain, Check, ChevronRight, CornerDownLeft, ImagePlus, Loader2, Plus, Sparkles, Square, Wrench, X } from 'lucide-react';
import { api } from '../api';
import type { Host } from '../types';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Badge, modKey } from '@/components/ops';
import { cn } from '@/lib/cn';
import { AgentMarkdown } from './workspace/AgentMarkdown';
import { Select as NativeSelect } from '@/components/ui/select';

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

  const expandedThinkingFor = (m: ChatMessage) => expandedThinking[m.id] ?? Boolean(m.streaming && !m.text);

  return (
    <aside
      className="relative flex w-[400px] shrink-0 flex-col border-l border-border bg-surface max-md:w-full"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
      }}
      onDrop={async (e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer.files?.length) await handleAddFiles(e.dataTransfer.files);
      }}
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <Sparkles className="size-3.5 text-fg-muted" />
        <span className="text-[13px] font-medium">运维助手</span>
        <Badge tone={connected ? 'success' : 'outline'}>
          <span className={cn('size-1.5 rounded-full', connected ? 'bg-success' : 'bg-fg-subtle')} />
          {connected ? '已连接' : '未连接'}
        </Badge>
        <div className="ml-auto flex items-center gap-0.5">
          <Button
            size="sm"
            variant="ghost"
            title="开启新会话（清空当前对话）"
            onClick={() => sendRPC({ type: 'new_session' })}
            disabled={!connected || isStreaming}
          >
            <Plus /> 新会话
          </Button>
          <Button size="icon" variant="ghost" title="关闭" onClick={onClose}>
            <X />
          </Button>
        </div>
      </div>

      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-3 text-xs">
        {connected && models.length > 0 ? (
          <NativeSelect
            aria-label="模型"
            className="min-w-0 flex-1 [&_select]:h-7 [&_select]:text-xs"
            value={currentModel ? `${currentModel.provider}/${currentModel.id}` : ''}
            onChange={(e) => {
              const [provider, ...rest] = e.target.value.split('/');
              const modelId = rest.join('/');
              if (provider && modelId) sendRPC({ type: 'set_model', provider, modelId });
            }}
          >
            {!currentModel && <option value="">选择模型</option>}
            {models.map((m) => (
              <option key={`${m.provider}/${m.id}`} value={`${m.provider}/${m.id}`}>
                {m.provider}/{m.name || m.id}
                {m.input?.includes('image') ? '  · 识图' : ''}
              </option>
            ))}
          </NativeSelect>
        ) : (
          <span className="min-w-0 flex-1 truncate text-fg-subtle">{currentModel ? `${currentModel.provider}/${currentModel.name || currentModel.id}` : '模型未就绪'}</span>
        )}
        <span className="shrink-0 text-fg-subtle" title="助手可读取并修改这些主机">
          已托管 <span className="tabular-nums text-fg-muted">{hosts.length}</span> 台
        </span>
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-[13px]">
        {statusLoading && (
          <div className="flex items-center gap-2 text-xs text-fg-subtle">
            <Loader2 className="size-3.5 animate-spin" /> 正在检查 pi 运行环境…
          </div>
        )}

        {agentAvailable === false && (
          <Callout tone="warning" title="未检测到 pi CLI">
            <p className="break-words">{agentError}</p>
            <p className="mt-1 text-fg-muted">
              请确认宿主机已安装 <code className="font-mono">pi</code> 并位于 PATH 或{' '}
              <code className="font-mono">~/.local/bin/pi</code>，也可用环境变量{' '}
              <code className="font-mono">VPSCOOP_PI_BIN</code> 指定路径。
            </p>
          </Callout>
        )}

        {agentError && agentAvailable !== false && (
          <Callout tone="danger">
            <span className="whitespace-pre-wrap break-words">{agentError}</span>
          </Callout>
        )}

        {agentAvailable && !connected && !agentError && !statusLoading && (
          <div className="flex items-center gap-2 text-xs text-fg-subtle">
            <Loader2 className="size-3.5 animate-spin" /> 正在连接助手…
          </div>
        )}

        {messages.length === 0 && agentAvailable !== false && !statusLoading && (
          <div className="grid gap-4 pt-2">
            <div>
              <div className="text-[13px] font-medium text-fg">有什么可以帮你？</div>
              <p className="mt-1 text-xs leading-relaxed text-fg-muted">
                用自然语言整理主机分组和标签、排查到期账单，或直接<span className="text-fg-secondary">粘贴 / 拖入服务商截图</span>
                ，我会提取价格与到期时间并更新主机记录。
              </p>
            </div>
            <div className="grid gap-1.5">
              <div className="text-[11px] font-medium text-fg-subtle">快捷指令</div>
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q.label}
                  type="button"
                  disabled={!connected || isStreaming}
                  onClick={() => handleSend(q.prompt)}
                  title={q.prompt}
                  className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-left text-xs text-fg-secondary transition-colors hover:border-border-strong hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-50"
                >
                  <CornerDownLeft className="size-3 shrink-0 text-fg-subtle" />
                  {q.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="ml-8 rounded-lg bg-active px-3 py-2">
              <MessageImages images={m.images} />
              <div className="whitespace-pre-wrap break-words">{m.text}</div>
            </div>
          ) : (
            <div key={m.id} className="grid gap-2">
              <MessageImages images={m.images} />
              {m.thinking && (
                <div className="rounded-md border border-border text-xs">
                  <button
                    type="button"
                    onClick={() => setExpandedThinking((prev) => ({ ...prev, [m.id]: !expandedThinkingFor(m) }))}
                    className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-fg-muted hover:text-fg"
                  >
                    {m.streaming && !m.text ? <Loader2 className="size-3 animate-spin" /> : <Brain className="size-3 text-fg-subtle" />}
                    <span>思考过程</span>
                    <ChevronRight className={cn('ml-auto size-3 text-fg-subtle transition-transform', expandedThinkingFor(m) && 'rotate-90')} />
                  </button>
                  {expandedThinkingFor(m) && (
                    <div className="max-h-48 overflow-y-auto border-t border-border px-2.5 py-2 whitespace-pre-wrap break-words leading-relaxed text-fg-muted">
                      {m.thinking}
                    </div>
                  )}
                </div>
              )}

              {m.toolCalls?.map((tc) => {
                const isOpen = Boolean(expandedTools[tc.id]);
                const summary = summarizeArgs(tc.args);
                return (
                  <div key={tc.id} className="rounded-md border border-border text-xs">
                    <button
                      type="button"
                      onClick={() => setExpandedTools((prev) => ({ ...prev, [tc.id]: !prev[tc.id] }))}
                      className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-hover"
                      title={isOpen ? '收起' : '查看参数与结果'}
                    >
                      <Wrench className="size-3 shrink-0 text-fg-subtle" />
                      <span className="shrink-0 font-mono text-fg-secondary">{tc.name}</span>
                      {summary && <span className="min-w-0 truncate font-mono text-fg-subtle">{summary}</span>}
                      <span className="ml-auto shrink-0">
                        {tc.status === 'running' ? (
                          <Loader2 className="size-3 animate-spin text-fg-muted" aria-label="执行中" />
                        ) : tc.status === 'error' ? (
                          <span className="text-danger">失败</span>
                        ) : (
                          <Check className="size-3 text-success" aria-label="完成" />
                        )}
                      </span>
                    </button>
                    {isOpen && (
                      <div className="grid gap-2 border-t border-border px-2.5 py-2 font-mono text-[11px]">
                        {tc.args !== undefined && (
                          <div>
                            <div className="mb-0.5 font-sans text-fg-subtle">参数</div>
                            <pre className="whitespace-pre-wrap break-all text-fg-muted">{JSON.stringify(tc.args, null, 2)}</pre>
                          </div>
                        )}
                        {tc.resultText && (
                          <div>
                            <div className="mb-0.5 font-sans text-fg-subtle">{tc.status === 'error' ? '错误' : '结果'}</div>
                            <pre className={cn('max-h-48 overflow-y-auto whitespace-pre-wrap break-all', tc.status === 'error' ? 'text-danger' : 'text-fg-secondary')}>
                              {tc.resultText}
                            </pre>
                          </div>
                        )}
                        {tc.status === 'running' && !tc.resultText && <div className="font-sans text-fg-subtle">执行中…</div>}
                      </div>
                    )}
                  </div>
                );
              })}

              {m.text && <AgentMarkdown text={m.text} />}

              {m.streaming && !m.text && !m.thinking && (!m.toolCalls || m.toolCalls.length === 0) && (
                <span className="inline-flex items-center gap-1.5 text-xs text-fg-subtle">
                  <Loader2 className="size-3 animate-spin" /> 思考中…
                </span>
              )}
            </div>
          ),
        )}
      </div>

      {dragOver && (
        <div className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-lg border-2 border-dashed border-ring bg-app/80 text-sm text-fg">
          松开添加截图 / Invoice 图片
        </div>
      )}

      <div className="shrink-0 border-t border-border p-3">
        <div className="rounded-lg border border-border bg-field focus-within:border-ring">
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2 px-3 pt-2.5">
              {attachments.map((att) => (
                <div key={att.id} className="group relative">
                  <img src={att.previewUrl} alt={att.name} title={att.name} className="size-12 rounded-md border border-border object-cover" />
                  <button
                    type="button"
                    title="移除"
                    onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                    className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full border border-border bg-elevated text-fg-muted opacity-0 group-hover:opacity-100 hover:text-danger"
                  >
                    <X className="size-2.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onPaste={handlePaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSend();
              }
            }}
            rows={3}
            placeholder={isStreaming ? '继续输入可插话引导当前回答…' : '问任何关于主机的问题，或粘贴账单截图…'}
            className="block w-full resize-none bg-transparent px-3 pt-2.5 text-[13px] text-fg outline-none placeholder:text-fg-subtle"
          />
          <div className="flex items-center gap-1 px-2 pb-2">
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
            <Button size="icon" variant="ghost" title={`上传截图（也可 ${modKey('V')} 粘贴或拖拽）`} onClick={() => fileInputRef.current?.click()}>
              <ImagePlus />
            </Button>
            {attachments.length > 0 && !supportsImage ? (
              <span className="min-w-0 truncate text-[11px] text-warning" title="当前模型不支持识图，请切换到标有「识图」的模型">
                当前模型不支持识图
              </span>
            ) : (
              <span className="min-w-0 truncate text-[11px] text-fg-subtle">Enter 发送 · Shift+Enter 换行</span>
            )}
            <div className="ml-auto flex items-center gap-1">
              {isStreaming && (
                <Button size="icon" variant="secondary" title="停止生成" onClick={() => sendRPC({ type: 'abort' })}>
                  <Square className="fill-current" />
                </Button>
              )}
              <Button
                size="icon"
                variant="primary"
                title={isStreaming ? '插话' : '发送'}
                disabled={!connected || (!input.trim() && attachments.length === 0)}
                onClick={() => handleSend()}
              >
                <ArrowUp />
              </Button>
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
};

function MessageImages({ images }: { images?: { data: string; mimeType: string }[] }) {
  if (!images?.length) return null;
  return (
    <div className="mb-2 flex flex-wrap gap-2">
      {images.map((img, idx) => (
        <img key={idx} src={`data:${img.mimeType};base64,${img.data}`} alt="附件" className="max-h-40 rounded-md border border-border object-contain" />
      ))}
    </div>
  );
}

/** One-line preview of tool arguments for the collapsed row (full JSON shows when expanded). */
function summarizeArgs(args: unknown): string {
  if (args == null) return '';
  if (typeof args !== 'object') return String(args);
  return Object.values(args as Record<string, unknown>)
    .filter((v) => v !== null && v !== '' && (typeof v !== 'object' || Array.isArray(v)))
    .map((v) => (Array.isArray(v) ? v.join(',') : String(v)))
    .join(' · ')
    .slice(0, 120);
}
