import React, { useEffect, useState } from 'react';
import { Cloud, CloudDownload, CloudUpload, Download, FileLock2, Lock, RefreshCw, Upload } from 'lucide-react';
import { api } from '../api';
import { formatBytes } from '../utils/format';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { confirm } from '@/components/ui/confirm';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toaster';

interface BackupModalProps {
  open: boolean;
  onClose: () => void;
  onRestored: () => Promise<void>;
}

type Tab = 'export' | 'import' | 'webdav';

interface ImportSummary {
  hostsImported: number;
  hostsSkipped: number;
  keysImported: number;
  keysSkipped: number;
  invoicesImported: number;
}

const summaryText = (s: ImportSummary) =>
  `主机 +${s.hostsImported}（跳过 ${s.hostsSkipped}）· 密钥 +${s.keysImported}（跳过 ${s.keysSkipped}）· 账单 +${s.invoicesImported}`;

export const BackupModal: React.FC<BackupModalProps> = ({ open, onClose, onRestored }) => {
  const [tab, setTab] = useState<Tab>('export');
  const [passphrase, setPassphrase] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [fileName, setFileName] = useState('');

  const [davUrl, setDavUrl] = useState('');
  const [davUser, setDavUser] = useState('');
  const [davPass, setDavPass] = useState('');
  const [davE2E, setDavE2E] = useState('');
  const [hasDavPass, setHasDavPass] = useState(false);
  const [hasDavE2E, setHasDavE2E] = useState(false);
  const [davFiles, setDavFiles] = useState<{ name: string; size: number; lastModified: string }[]>([]);

  const [busy, setBusy] = useState<null | 'export' | 'import' | 'save' | 'test' | 'push' | 'pull'>(null);
  const [error, setError] = useState('');
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);

  useEffect(() => {
    if (!open) return;
    setError('');
    api
      .getWebDAVConfig()
      .then((cfg) => {
        setDavUrl(cfg.url || '');
        setDavUser(cfg.username || '');
        setHasDavPass(cfg.hasPassword);
        setHasDavE2E(cfg.hasPassphrase);
      })
      .catch(() => {});
  }, [open]);

  /** Run an action with a busy flag; failures land in the inline error callout. */
  const run = async (kind: NonNullable<typeof busy>, fallback: string, fn: () => Promise<void>) => {
    setError('');
    setBusy(kind);
    try {
      await fn();
    } catch (err: any) {
      setError(err?.message || fallback);
    } finally {
      setBusy(null);
    }
  };

  const mismatch = confirmPass !== '' && passphrase !== confirmPass;

  const handleExport = (e: React.FormEvent) => {
    e.preventDefault();
    if (!passphrase.trim() || passphrase !== confirmPass) return;
    run('export', '导出失败', async () => {
      await api.exportEncryptedBackup(passphrase);
      toast.success('加密备份已开始下载', { description: '密钥丢失将无法恢复，请妥善保管。' });
    });
  };

  const handleFilePick = async (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    setFileContent(await file.text());
    setImportSummary(null);
    setError('');
  };

  const handleImport = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fileContent.trim()) {
      setError('请选择 .vpscoop 加密备份文件');
      return;
    }
    setImportSummary(null);
    run('import', '解密或恢复失败', async () => {
      const res = await api.importEncryptedBackup(passphrase, fileContent);
      setImportSummary(res);
      await onRestored();
    });
  };

  const saveDav = async () => {
    await api.saveWebDAVConfig({ url: davUrl, username: davUser, password: davPass, passphrase: davE2E });
    if (davPass) setHasDavPass(true);
    if (davE2E) setHasDavE2E(true);
  };

  const handleSaveWebDAV = () =>
    run('save', '保存配置失败', async () => {
      await saveDav();
      setDavPass('');
      setDavE2E('');
      toast.success('WebDAV 配置已加密保存');
    });

  const handleTestAndListWebDAV = () =>
    run('test', '连接 WebDAV 失败', async () => {
      await saveDav();
      await api.testWebDAV({ url: davUrl, username: davUser, password: davPass });
      const files = await api.listWebDAVFiles();
      setDavFiles(files);
      toast.success('连接成功', { description: `云盘中共有 ${files.length} 个备份文件` });
    });

  const handlePushWebDAV = () =>
    run('push', '上传同步失败', async () => {
      if (davUrl || davUser || davPass || davE2E) await saveDav();
      const res = await api.pushWebDAV(davE2E, true);
      setDavFiles(await api.listWebDAVFiles());
      toast.success(`已同步 ${res.latest}（${formatBytes(res.bytes)}）`, {
        description: `历史快照：${res.snapshot}`,
      });
    });

  const handlePullWebDAV = async (filename: string) => {
    const ok = await confirm({
      title: `从 ${filename} 恢复？`,
      description: '会把快照里的主机、密钥和账单合并到本地，已存在的同名条目会跳过。',
      confirmText: '恢复',
    });
    if (!ok) return;
    run('pull', '拉取或解密失败', async () => {
      const res = await api.pullWebDAV(filename, davE2E);
      await onRestored();
      toast.success(`已从 ${filename} 恢复`, { description: summaryText(res) });
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>备份与同步</DialogTitle>
          <DialogDescription>
            主机凭据、SSH 私钥、账单附件与 Tailscale Auth Key，使用 PBKDF2-SHA256 + AES-256-GCM 加密。
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(v) => {
            setTab(v as Tab);
            setError('');
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <TabsList className="px-5">
            <TabsTrigger value="export">
              <Download /> 导出
            </TabsTrigger>
            <TabsTrigger value="import">
              <Upload /> 恢复
            </TabsTrigger>
            <TabsTrigger value="webdav">
              <Cloud /> WebDAV 同步
            </TabsTrigger>
          </TabsList>

          {/* ---------- Export ---------- */}
          <TabsContent value="export" asChild>
            <form onSubmit={handleExport} className="flex min-h-0 flex-1 flex-col">
              <DialogBody className="grid gap-4">
                {error && <Callout tone="danger">{error}</Callout>}
                <Field label="加密密钥" required hint="恢复时需要同一个密钥，丢失后无法找回。">
                  <Input
                    type="password"
                    icon={<Lock />}
                    required
                    autoFocus
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="至少 12 位的强密码"
                  />
                </Field>
                <Field label="确认密钥" required error={mismatch ? '两次输入不一致' : undefined}>
                  <Input
                    type="password"
                    required
                    aria-invalid={mismatch || undefined}
                    value={confirmPass}
                    onChange={(e) => setConfirmPass(e.target.value)}
                  />
                </Field>
              </DialogBody>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="ghost">取消</Button>
                </DialogClose>
                <Button
                  type="submit"
                  variant="primary"
                  loading={busy === 'export'}
                  disabled={!passphrase || passphrase !== confirmPass}
                >
                  {busy !== 'export' && <Download />}
                  导出 .vpscoop
                </Button>
              </DialogFooter>
            </form>
          </TabsContent>

          {/* ---------- Import ---------- */}
          <TabsContent value="import" asChild>
            <form onSubmit={handleImport} className="flex min-h-0 flex-1 flex-col">
              <DialogBody className="grid gap-4">
                {error && <Callout tone="danger">{error}</Callout>}
                <Field label="备份文件" required>
                  <label className="flex h-16 cursor-pointer items-center gap-3 rounded-md border border-dashed border-border-strong bg-field px-3 transition-colors hover:border-fg-subtle hover:bg-hover">
                    <FileLock2 className="size-4 shrink-0 text-fg-subtle" />
                    <div className="min-w-0 text-[13px]">
                      {fileName ? (
                        <div className="truncate font-mono text-fg">{fileName}</div>
                      ) : (
                        <>
                          <div className="text-fg">选择 .vpscoop 文件</div>
                          <div className="text-xs text-fg-subtle">内容在本地解密，不会上传</div>
                        </>
                      )}
                    </div>
                    <input
                      type="file"
                      accept=".vpscoop,.json"
                      className="sr-only"
                      onChange={(e) => handleFilePick(e.target.files?.[0])}
                    />
                  </label>
                </Field>
                <Field label="解密密钥" required>
                  <Input
                    type="password"
                    icon={<Lock />}
                    required
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="导出时设置的密钥"
                  />
                </Field>
                {importSummary && (
                  <Callout tone="success" title="恢复完成">
                    {summaryText(importSummary)}
                  </Callout>
                )}
              </DialogBody>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="ghost">{importSummary ? '完成' : '取消'}</Button>
                </DialogClose>
                <Button type="submit" variant="primary" loading={busy === 'import'} disabled={!fileContent || !passphrase}>
                  {busy !== 'import' && <Upload />}
                  解密并恢复
                </Button>
              </DialogFooter>
            </form>
          </TabsContent>

          {/* ---------- WebDAV ---------- */}
          <TabsContent value="webdav" className="flex min-h-0 flex-1 flex-col">
            <DialogBody className="grid gap-4">
              {error && <Callout tone="danger">{error}</Callout>}
              <Field label="目录地址" required hint="坚果云、Nextcloud、AList、群晖等标准 WebDAV 均可。上传前在本地端到端加密。">
                <Input
                  className="font-mono"
                  value={davUrl}
                  onChange={(e) => setDavUrl(e.target.value)}
                  placeholder="https://dav.jianguoyun.com/dav/VPSCoop/"
                />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="用户名">
                  <Input value={davUser} onChange={(e) => setDavUser(e.target.value)} placeholder="邮箱或账号" />
                </Field>
                <Field label="应用密码" hint={hasDavPass ? '已保存，留空则不修改' : undefined}>
                  <Input
                    type="password"
                    value={davPass}
                    onChange={(e) => setDavPass(e.target.value)}
                    placeholder={hasDavPass ? '••••••••' : ''}
                  />
                </Field>
              </div>
              <Field
                label="端到端加密密钥"
                required={!hasDavE2E}
                hint={hasDavE2E ? '已保存，留空则不修改。多台设备需一致。' : '多台设备需使用同一个密钥。'}
              >
                <Input
                  type="password"
                  icon={<Lock />}
                  value={davE2E}
                  onChange={(e) => setDavE2E(e.target.value)}
                  placeholder={hasDavE2E ? '••••••••' : ''}
                />
              </Field>

              <div className="grid gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-fg-secondary">云端快照</span>
                  <Button size="sm" variant="ghost" onClick={handleTestAndListWebDAV} disabled={!!busy}>
                    <RefreshCw className={busy === 'test' ? 'animate-spin' : ''} />
                    连接并刷新
                  </Button>
                </div>
                <div className="overflow-hidden rounded-md border border-border">
                  {davFiles.length === 0 ? (
                    <div className="px-3 py-6 text-center text-xs text-fg-subtle">
                      尚未加载。填好配置后点「连接并刷新」。
                    </div>
                  ) : (
                    <table className="w-full text-xs">
                      <tbody className="divide-y divide-border">
                        {davFiles.map((f) => (
                          <tr key={f.name} className="group hover:bg-hover">
                            <td className="max-w-0 py-1.5 pl-3">
                              <div className="truncate font-mono text-fg" title={f.name}>{f.name}</div>
                              <div className="tabular-nums text-fg-subtle">
                                {formatBytes(f.size)}
                                {f.lastModified ? ` · ${f.lastModified}` : ''}
                              </div>
                            </td>
                            <td className="w-16 py-1 pr-1.5 text-right">
                              <Button
                                size="sm"
                                variant="ghost"
                                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                                disabled={!!busy}
                                onClick={() => handlePullWebDAV(f.name)}
                              >
                                恢复
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </DialogBody>
            <DialogFooter className="justify-between">
              <Button variant="ghost" onClick={handleSaveWebDAV} loading={busy === 'save'} disabled={!!busy}>
                仅保存配置
              </Button>
              <div className="flex gap-2">
                <Button
                  onClick={() => handlePullWebDAV('vpscoop-latest.vpscoop')}
                  loading={busy === 'pull'}
                  disabled={!!busy}
                >
                  {busy !== 'pull' && <CloudDownload />}
                  拉取最新
                </Button>
                <Button variant="primary" onClick={handlePushWebDAV} loading={busy === 'push'} disabled={!!busy}>
                  {busy !== 'push' && <CloudUpload />}
                  加密上传
                </Button>
              </div>
            </DialogFooter>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
};
