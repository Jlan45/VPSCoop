import React, { useState } from 'react';
import { Upload } from 'lucide-react';
import { api } from '../api';
import type { SSHKey } from '../types';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import {
  Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/cn';
import { Select as NativeSelect } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

interface ImportModalProps {
  open: boolean;
  savedKeys: SSHKey[];
  onClose: () => void;
  onImported: () => Promise<void>;
}

type Format = 'auto' | 'ssh_config' | 'csv' | 'json';

export const ImportModal: React.FC<ImportModalProps> = ({ open, savedKeys, onClose, onImported }) => {
  const [format, setFormat] = useState<Format>('auto');
  const [content, setContent] = useState('');
  const [keyId, setKeyId] = useState('');
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [fileName, setFileName] = useState('');
  const [dropping, setDropping] = useState(false);
  const [summary, setSummary] = useState<{ format: string; total: number; imported: number; skipped: number } | null>(null);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setContent(await file.text());
    setFileName(file.name);
    setSummary(null);
    setError('');
  };

  const handleImport = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!content.trim()) {
      setError('请粘贴或上传 Termius 导出的 SSH Config / CSV / JSON 内容');
      return;
    }
    setError('');
    setImporting(true);
    try {
      const res = await api.importHosts({ format, content, keyId });
      setSummary(res);
      await onImported();
      toast.success(`已导入 ${res.imported} 台主机`, res.skipped ? { description: `跳过重复 ${res.skipped} 台` } : undefined);
    } catch (err: any) {
      setError(err?.message || '导入失败');
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !importing && onClose()}>
      <DialogContent size="lg">
        <form onSubmit={handleImport} className="contents">
          <DialogHeader>
            <DialogTitle>导入主机</DialogTitle>
            <DialogDescription>支持 Termius 导出的 SSH Config、CSV、JSON，或本机 ~/.ssh/config。已存在的主机会自动跳过。</DialogDescription>
          </DialogHeader>
          <DialogBody className="grid gap-4">
            <Callout tone="neutral" title="从 Termius 迁移">
              在 Termius 桌面端打开 <code className="font-mono text-fg-secondary">Settings → Data</code>（或运行{' '}
              <code className="font-mono text-fg-secondary">termius export-ssh-config</code>）导出为 SSH Config / CSV / JSON，
              再把文件拖到下方或直接粘贴内容。
            </Callout>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="格式">
                <NativeSelect value={format} onChange={(e) => setFormat(e.target.value as Format)}>
                  <option value="auto">自动识别</option>
                  <option value="ssh_config">OpenSSH Config (~/.ssh/config)</option>
                  <option value="csv">CSV 表格</option>
                  <option value="json">JSON</option>
                </NativeSelect>
              </Field>
              <Field label="默认关联密钥" hint="用于需要私钥登录的主机">
                <NativeSelect value={keyId} onChange={(e) => setKeyId(e.target.value)}>
                  <option value="">不自动关联</option>
                  {savedKeys.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.name} ({k.algorithm})
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </div>

            <div className="grid gap-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="import-content" className="text-xs font-medium text-fg-secondary">
                  导入内容<span className="ml-0.5 text-fg-subtle">*</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-fg-muted hover:text-fg">
                  <Upload className="size-3" />
                  {fileName ? <span className="max-w-48 truncate font-mono">{fileName}</span> : '从文件读取'}
                  <input
                    type="file"
                    accept=".conf,.config,.txt,.csv,.json"
                    className="hidden"
                    onChange={(e) => {
                      void handleFile(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              <Textarea
                id="import-content"
                rows={10}
                value={content}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDropping(true);
                }}
                onDragLeave={() => setDropping(false)}
                onDrop={async (e) => {
                  e.preventDefault();
                  setDropping(false);
                  await handleFile(e.dataTransfer.files?.[0]);
                }}
                onChange={(e) => {
                  setContent(e.target.value);
                  setSummary(null);
                }}
                placeholder={`Host la-cn2\n  HostName 192.0.2.10\n  User root\n  Port 22\n\n或把 ~/.ssh/config、CSV、JSON 文件拖到这里`}
                className={cn('resize-y font-mono text-xs', dropping && 'border-dashed border-ring')}
              />
            </div>

            {error && <Callout tone="danger">{error}</Callout>}
            {summary && (
              <Callout tone="success" title="导入完成">
                识别为 <span className="font-mono">{summary.format}</span>：共解析{' '}
                <span className="tabular-nums">{summary.total}</span> 台，导入{' '}
                <span className="font-medium text-fg tabular-nums">{summary.imported}</span> 台，跳过重复{' '}
                <span className="tabular-nums">{summary.skipped}</span> 台。
              </Callout>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose} disabled={importing}>
              {summary ? '完成' : '取消'}
            </Button>
            <Button type="submit" variant="primary" loading={importing} disabled={!content.trim()}>
              导入
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
