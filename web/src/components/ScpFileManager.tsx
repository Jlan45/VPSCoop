import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUp, ChevronRight, Download, Eye, File, Folder, FolderOpen, FolderPlus, Home, Link2, Loader2, Pencil, RefreshCw,
  Search, SquareTerminal, TextCursorInput, Trash2, Upload,
} from 'lucide-react';
import { api } from '../api';
import type { FileEntry, Host } from '../types';
import { formatBytes } from '../utils/format';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { confirm } from '@/components/ui/confirm';
import {
  Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { Empty, Td, Th } from '@/components/ops';
import { cn } from '@/lib/cn';

interface ScpFileManagerProps {
  host: Host;
  endpointId?: string;
  initialPath?: string;
  /** Narrow drawer inside a terminal tab: hides permissions/mtime and the SSH shortcut. */
  compact?: boolean;
  onOpenSsh?: (host: Host) => void;
}

const join = (dir: string, name: string) => (dir === '/' ? `/${name}` : `${dir}/${name}`);

export const ScpFileManager: React.FC<ScpFileManagerProps> = ({ host, endpointId, initialPath, compact = false, onOpenSsh }) => {
  const [currentPath, setCurrentPath] = useState('~');
  const [pathInput, setPathInput] = useState('~');
  const [editingPath, setEditingPath] = useState(false);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const dragCounterRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [editingFile, setEditingFile] = useState<{ entry: FileEntry; content: string; saving: boolean } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [nameDialog, setNameDialog] = useState<
    { kind: 'mkdir' } | { kind: 'rename'; entry: FileEntry } | null
  >(null);

  const loadDir = useCallback(
    async (targetPath: string) => {
      setLoading(true);
      setError('');
      try {
        const res = await api.scpList(host.id, targetPath, endpointId);
        const sorted = [...res.entries].sort((a, b) => {
          if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        setEntries(sorted);
        setCurrentPath(res.path);
        setPathInput(res.path);
        setLoaded(true);
      } catch (err: any) {
        setError(err?.message || '无法读取远程目录');
      } finally {
        setLoading(false);
      }
    },
    [host.id, endpointId],
  );

  useEffect(() => {
    loadDir(initialPath || '~');
  }, [loadDir, initialPath]);

  const handleGoUp = () => {
    if (currentPath === '/' || currentPath === '') return;
    const parts = currentPath.split('/').filter(Boolean);
    parts.pop();
    loadDir('/' + parts.join('/'));
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    setUploading(true);
    setError('');
    try {
      for (let i = 0; i < list.length; i++) {
        setUploadStatus(`${i + 1}/${list.length} ${list[i].name}`);
        await api.scpUpload(host.id, currentPath, list[i], endpointId);
      }
      toast.success(`已上传 ${list.length} 个文件`, { description: currentPath });
      await loadDir(currentPath);
    } catch (err: any) {
      setError(err?.message || 'SCP 上传失败');
    } finally {
      setUploading(false);
      setUploadStatus('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const submitName = async (name: string) => {
    if (!nameDialog) return;
    if (nameDialog.kind === 'mkdir') {
      await api.scpMkdir(host.id, join(currentPath, name), endpointId);
      toast.success(`已创建文件夹 ${name}`);
    } else {
      if (name === nameDialog.entry.name) return;
      await api.scpRename(host.id, nameDialog.entry.path, join(currentPath, name), endpointId);
      toast.success(`已重命名为 ${name}`);
    }
    await loadDir(currentPath);
  };

  const handleDelete = async (entry: FileEntry) => {
    const ok = await confirm({
      title: `删除${entry.isDir ? '文件夹' : '文件'} ${entry.name}？`,
      description: entry.isDir
        ? `文件夹及其中所有内容会从 ${host.name} 上永久删除，无法恢复。`
        : `文件会从 ${host.name} 上永久删除，无法恢复。`,
      confirmText: '删除',
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.scpDelete(host.id, entry.path, endpointId);
      toast.success(`已删除 ${entry.name}`);
      await loadDir(currentPath);
    } catch (err: any) {
      setError(err?.message || '删除失败');
    }
  };

  const handlePreview = async (entry: FileEntry) => {
    setError('');
    setOpening(entry.path);
    try {
      const res = await api.scpRead(host.id, entry.path, endpointId);
      setEditingFile({ entry, content: res.content, saving: false });
    } catch (err: any) {
      setError(err?.message || '无法预览该文件');
    } finally {
      setOpening(null);
    }
  };

  const [saveError, setSaveError] = useState('');
  const handleSavePreview = async () => {
    if (!editingFile) return;
    setEditingFile({ ...editingFile, saving: true });
    setSaveError('');
    try {
      await api.scpWrite(host.id, currentPath, editingFile.entry.name, editingFile.content, endpointId);
      toast.success(`已保存 ${editingFile.entry.name}`);
      setEditingFile(null);
      await loadDir(currentPath);
    } catch (err: any) {
      setSaveError(err?.message || '保存文件失败');
      setEditingFile((prev) => (prev ? { ...prev, saving: false } : null));
    }
  };

  const q = filter.trim().toLowerCase();
  const filteredEntries = q ? entries.filter((e) => e.name.toLowerCase().includes(q)) : entries;
  const breadcrumbs = currentPath.split('/').filter(Boolean);
  const cols = compact ? 3 : 5;

  return (
    <div
      className="relative flex h-full min-h-0 flex-1 flex-col bg-app"
      onDragEnter={(e) => {
        e.preventDefault();
        e.stopPropagation();
        dragCounterRef.current += 1;
        setDragOver(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        e.stopPropagation();
        dragCounterRef.current -= 1;
        if (dragCounterRef.current <= 0) {
          dragCounterRef.current = 0;
          setDragOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        dragCounterRef.current = 0;
        setDragOver(false);
        handleUploadFiles(e.dataTransfer.files);
      }}
    >
      <div className={cn('flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border', compact ? 'px-3 py-2' : 'min-h-11 px-4 py-2')}>
        <div className={cn('flex min-w-0 items-center gap-0.5', compact ? 'basis-full' : 'flex-1')}>
          <Button size="icon" variant="ghost" title="主目录 (~)" onClick={() => loadDir('~')}><Home /></Button>
          <Button size="icon" variant="ghost" title="上级目录" disabled={currentPath === '/'} onClick={handleGoUp}><ArrowUp /></Button>
          {editingPath ? (
            <form
              className="ml-1 min-w-0 flex-1"
              onSubmit={(e) => {
                e.preventDefault();
                setEditingPath(false);
                loadDir(pathInput.trim() || '~');
              }}
            >
              <Input
                autoFocus
                value={pathInput}
                onChange={(e) => setPathInput(e.target.value)}
                onBlur={() => {
                  setEditingPath(false);
                  setPathInput(currentPath);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setEditingPath(false);
                    setPathInput(currentPath);
                  }
                }}
                placeholder="/path/to/dir"
                className="h-7 font-mono text-xs"
              />
            </form>
          ) : (
            <nav className="ml-1 flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto font-mono text-xs" onDoubleClick={() => setEditingPath(true)}>
              <Crumb onClick={() => loadDir('/')} current={breadcrumbs.length === 0}>/</Crumb>
              {breadcrumbs.map((seg, idx) => {
                const target = '/' + breadcrumbs.slice(0, idx + 1).join('/');
                return (
                  <React.Fragment key={target}>
                    <ChevronRight className="size-3 shrink-0 text-fg-subtle" />
                    <Crumb onClick={() => loadDir(target)} current={idx === breadcrumbs.length - 1}>{seg}</Crumb>
                  </React.Fragment>
                );
              })}
              <Button size="icon-sm" variant="ghost" title="输入路径（或双击路径栏）" className="ml-0.5" onClick={() => setEditingPath(true)}>
                <TextCursorInput />
              </Button>
            </nav>
          )}
        </div>

        <div className={cn('flex items-center gap-1', compact ? 'basis-full' : 'shrink-0')}>
          <Input
            icon={<Search />}
            className={cn('h-7 text-xs', compact ? 'w-full' : 'w-44')}
            placeholder="过滤"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className={cn('flex shrink-0 items-center gap-1', compact && 'ml-auto')}>
            <Button size="icon" variant="ghost" title="刷新" onClick={() => loadDir(currentPath)}>
              <RefreshCw className={cn(loading && 'animate-spin')} />
            </Button>
            <Button size="sm" variant="ghost" title="新建文件夹" onClick={() => setNameDialog({ kind: 'mkdir' })}>
              <FolderPlus /> {!compact && '新建文件夹'}
            </Button>
            {!compact && onOpenSsh && (
              <Button size="sm" variant="ghost" title="打开 SSH 终端" onClick={() => onOpenSsh(host)}>
                <SquareTerminal /> SSH
              </Button>
            )}
            <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(e) => handleUploadFiles(e.target.files)} />
            <Button size="sm" variant="primary" loading={uploading} onClick={() => fileInputRef.current?.click()} title="SCP 上传（也可拖拽到此处）">
              {!uploading && <Upload />}
              {uploading ? `上传中 ${uploadStatus}` : '上传'}
            </Button>
          </div>
        </div>
      </div>

      {error && loaded && (
        <Callout tone="danger" className={cn('mt-3', compact ? 'mx-3' : 'mx-4')}>
          <div className="flex items-start justify-between gap-3">
            <span className="break-words">{error}</span>
            <button type="button" className="shrink-0 text-fg-subtle hover:text-fg" onClick={() => setError('')}>关闭</button>
          </div>
        </Callout>
      )}

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full table-fixed border-separate border-spacing-0">
          <thead>
            <tr>
              <Th className={compact ? 'pl-3' : 'pl-4'}>名称</Th>
              {!compact && <Th className="w-28">权限</Th>}
              <Th className="w-24 text-right">大小</Th>
              {!compact && <Th className="w-44">修改时间</Th>}
              <Th className={cn(compact ? 'w-24 pr-3' : 'w-36 pr-4')} />
            </tr>
          </thead>
          <tbody>
            {!loaded && loading ? (
              <tr>
                <td colSpan={cols}>
                  <div className="flex items-center justify-center gap-2 py-16 text-xs text-fg-subtle">
                    <Loader2 className="size-3.5 animate-spin" /> 正在通过 SFTP 读取目录…
                  </div>
                </td>
              </tr>
            ) : !loaded && error ? (
              <tr>
                <td colSpan={cols}>
                  <Empty icon={<FolderOpen />} title="无法读取目录">
                    <span className="block break-words">{error}</span>
                    <Button size="sm" className="mt-2" onClick={() => loadDir(currentPath)}><RefreshCw /> 重试</Button>
                  </Empty>
                </td>
              </tr>
            ) : filteredEntries.length === 0 ? (
              <tr>
                <td colSpan={cols}>
                  <Empty icon={<FolderOpen />} title={q ? '没有匹配的文件' : '目录为空'}>
                    {q ? `当前目录中没有包含「${filter}」的项目。` : '拖拽文件到这里上传到当前目录。'}
                  </Empty>
                </td>
              </tr>
            ) : (
              filteredEntries.map((entry) => (
                <tr key={entry.path} className="group hover:bg-hover">
                  <Td className={cn('max-w-0', compact ? 'pl-3' : 'pl-4')}>
                    {entry.isDir ? (
                      <button
                        type="button"
                        onClick={() => loadDir(entry.path)}
                        className="flex max-w-full items-center gap-2 text-fg hover:underline"
                        title={entry.name}
                      >
                        <Folder className="size-3.5 shrink-0 text-fg-muted" />
                        <span className="truncate font-mono">{entry.name}</span>
                      </button>
                    ) : (
                      <span className="flex max-w-full items-center gap-2 text-fg-secondary" title={entry.name}>
                        {entry.isSymlink ? (
                          <Link2 className="size-3.5 shrink-0 text-fg-subtle" />
                        ) : (
                          <File className="size-3.5 shrink-0 text-fg-subtle" />
                        )}
                        <span className="truncate font-mono">{entry.name}</span>
                      </span>
                    )}
                  </Td>
                  {!compact && <Td className="font-mono text-fg-subtle">{entry.mode}</Td>}
                  <Td className="text-right tabular-nums text-fg-muted">{entry.isDir ? '—' : formatBytes(entry.size)}</Td>
                  {!compact && <Td className="tabular-nums text-fg-muted">{entry.modTime}</Td>}
                  <Td className={cn('text-right', compact ? 'pr-3' : 'pr-4')}>
                    <span className={cn('inline-flex items-center opacity-0 group-hover:opacity-100 focus-within:opacity-100', opening === entry.path && 'opacity-100')}>
                      {!entry.isDir && (
                        <>
                          <Button size="icon-sm" variant="ghost" title="查看 / 编辑" onClick={() => handlePreview(entry)} disabled={opening === entry.path}>
                            {opening === entry.path ? <Loader2 className="animate-spin" /> : <Eye />}
                          </Button>
                          <Button size="icon-sm" variant="ghost" title="下载" asChild>
                            <a href={api.scpDownloadUrl(host.id, entry.path, endpointId)}><Download /></a>
                          </Button>
                        </>
                      )}
                      <Button size="icon-sm" variant="ghost" title="重命名" onClick={() => setNameDialog({ kind: 'rename', entry })}><Pencil /></Button>
                      <Button size="icon-sm" variant="danger-ghost" title="删除" onClick={() => handleDelete(entry)}><Trash2 /></Button>
                    </span>
                  </Td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        {loaded && filteredEntries.length > 0 && (
          <button
            type="button"
            onClick={() => !uploading && fileInputRef.current?.click()}
            className={cn('block w-full py-3 text-left text-[11px] text-fg-subtle hover:text-fg-muted', compact ? 'px-3' : 'px-4')}
          >
            拖拽文件到这里，或点击此处上传到 <span className="font-mono">{currentPath}</span>
          </button>
        )}
      </div>

      {dragOver && (
        <div className="pointer-events-none absolute inset-2 z-20 flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-ring bg-app/80 text-sm text-fg">
          <Upload className="size-5 text-fg-muted" />
          <span>
            松开上传到 <span className="font-mono">{currentPath}</span>
          </span>
        </div>
      )}

      <Dialog
        open={!!editingFile}
        onOpenChange={(o) => {
          if (o || !editingFile || editingFile.saving) return;
          setEditingFile(null);
          setSaveError('');
        }}
      >
        <DialogContent size="xl" onInteractOutside={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle className="truncate font-mono">{editingFile?.entry.path}</DialogTitle>
            <DialogDescription>{host.name} · 通过 SFTP 读取，保存会覆盖远程文件</DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3 py-0">
            {saveError && <Callout tone="danger">{saveError}</Callout>}
            <textarea
              value={editingFile?.content ?? ''}
              onChange={(e) => setEditingFile((prev) => (prev ? { ...prev, content: e.target.value } : prev))}
              spellCheck={false}
              className="h-[60vh] w-full resize-none rounded-md border border-border bg-field p-3 font-mono text-xs leading-relaxed text-fg outline-none focus-visible:border-ring"
            />
          </DialogBody>
          <DialogFooter className="mt-3">
            <Button variant="ghost" disabled={editingFile?.saving} onClick={() => { setEditingFile(null); setSaveError(''); }}>取消</Button>
            <Button variant="primary" loading={editingFile?.saving} onClick={handleSavePreview}>保存</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <NameDialog
        key={nameDialog ? (nameDialog.kind === 'rename' ? nameDialog.entry.path : 'mkdir') : 'closed'}
        state={nameDialog}
        currentPath={currentPath}
        onClose={() => setNameDialog(null)}
        onSubmit={submitName}
      />
    </div>
  );
};

function Crumb({ children, onClick, current }: { children: React.ReactNode; onClick: () => void; current?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn('shrink-0 rounded px-1.5 py-1 hover:bg-hover hover:text-fg', current ? 'text-fg' : 'text-fg-muted')}
    >
      {children}
    </button>
  );
}

function NameDialog({
  state,
  currentPath,
  onClose,
  onSubmit,
}: {
  state: { kind: 'mkdir' } | { kind: 'rename'; entry: FileEntry } | null;
  currentPath: string;
  onClose: () => void;
  onSubmit: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(state?.kind === 'rename' ? state.entry.name : '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const rename = state?.kind === 'rename';
  const trimmed = name.trim();
  const invalid = trimmed.includes('/') ? '名称不能包含 /' : '';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed || invalid) return;
    setSaving(true);
    setError('');
    try {
      await onSubmit(trimmed);
      onClose();
    } catch (err: any) {
      setError(err?.message || (rename ? '重命名失败' : '创建文件夹失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent size="sm">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{rename ? '重命名' : '新建文件夹'}</DialogTitle>
            <DialogDescription className="truncate font-mono">{currentPath}</DialogDescription>
          </DialogHeader>
          <DialogBody className="grid gap-3">
            {error && <Callout tone="danger">{error}</Callout>}
            <Field label={rename ? '新名称' : '文件夹名称'} error={invalid} required>
              <Input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onFocus={(e) => {
                  // Select the stem so typing replaces the name but keeps the extension.
                  const dot = e.target.value.lastIndexOf('.');
                  e.target.setSelectionRange(0, rename && dot > 0 ? dot : e.target.value.length);
                }}
                className="font-mono"
              />
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose} disabled={saving}>取消</Button>
            <Button type="submit" variant="primary" loading={saving} disabled={!trimmed || !!invalid}>
              {rename ? '重命名' : '创建'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
