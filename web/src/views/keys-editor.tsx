import * as React from 'react';
import { Copy, Eye, EyeOff, Sparkles } from 'lucide-react';
import { api } from '../api';
import type { SSHKey } from '../types';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/cn';
import { copyText } from '@/lib/clipboard';

export const controlCls =
  'w-full min-w-0 rounded-md border border-border bg-field px-2.5 text-[13px] text-fg outline-none transition-colors placeholder:text-fg-subtle hover:border-border-strong focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:opacity-50';

const ALGORITHMS = [
  ['ed25519', 'Ed25519（推荐）'],
  ['ecdsa-p256', 'ECDSA P-256'],
  ['ecdsa-p384', 'ECDSA P-384'],
  ['ecdsa-p521', 'ECDSA P-521'],
  ['rsa-2048', 'RSA 2048'],
  ['rsa-3072', 'RSA 3072'],
  ['rsa-4096', 'RSA 4096'],
] as const;

export type EditorState = { mode: 'create'; generate?: boolean } | { mode: 'edit'; key: SSHKey } | null;

async function copy(text: string, what: string) {
  if (await copyText(text)) toast.success(`已复制${what}`);
  else toast.error('复制失败', { description: '浏览器拒绝访问剪贴板，请手动选择复制' });
}

/** Create (import or generate) or edit a vault key, including its private key and passphrase. */
export function KeyEditorDialog({ state, onClose, onSaved }: { state: EditorState; onClose: () => void; onSaved: (k?: SSHKey) => Promise<void> }) {
  const editing = state?.mode === 'edit' ? state.key : null;
  const [name, setName] = React.useState('');
  const [algorithm, setAlgorithm] = React.useState('ed25519');
  const [publicKey, setPublicKey] = React.useState('');
  const [privateKey, setPrivateKey] = React.useState('');
  const [passphrase, setPassphrase] = React.useState('');
  const [comment, setComment] = React.useState('vpscoop');
  const [showPrivate, setShowPrivate] = React.useState(false);
  const [showPass, setShowPass] = React.useState(false);
  const [generating, setGenerating] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [loadingSecret, setLoadingSecret] = React.useState(false);
  const [error, setError] = React.useState('');

  const generate = React.useCallback(async (algo: string, cmt: string, pass: string, currentName: string) => {
    setError('');
    setGenerating(true);
    try {
      const res = await api.generateKey({ algorithm: algo, comment: cmt || 'vpscoop', passphrase: pass, dryRun: true });
      setPublicKey(res.publicKey);
      setPrivateKey(res.privateKey);
      setShowPrivate(true);
      if (!currentName.trim()) setName(`${algo.toUpperCase()} Key`);
    } catch (err: any) {
      setError(err?.message || '生成密钥对失败');
    } finally {
      setGenerating(false);
    }
  }, []);

  // Reset the form whenever a new editor session opens.
  React.useEffect(() => {
    if (!state) return;
    setError('');
    setShowPass(false);
    if (state.mode === 'create') {
      setName('');
      setAlgorithm('ed25519');
      setPublicKey('');
      setPrivateKey('');
      setPassphrase('');
      setComment('vpscoop');
      setShowPrivate(true);
      if (state.generate) generate('ed25519', 'vpscoop', '', '');
      return;
    }
    const k = state.key;
    setName(k.name);
    setAlgorithm(k.algorithm || 'ed25519');
    setPublicKey(k.publicKey);
    setPrivateKey('');
    setPassphrase('');
    setComment(k.comment || '');
    setShowPrivate(false);
    let cancelled = false;
    setLoadingSecret(true);
    api
      .getKeySecret(k.id)
      .then((full) => {
        if (cancelled) return;
        setPrivateKey(full.privateKey || '');
        setPassphrase(full.passphrase || '');
        setPublicKey(full.publicKey || k.publicKey);
      })
      .catch((err: any) => !cancelled && setError(err?.message || '读取私钥详情失败'))
      .finally(() => !cancelled && setLoadingSecret(false));
    return () => {
      cancelled = true;
    };
  }, [state, generate]);

  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError('');
    if (!name.trim()) return setError('请输入密钥名称');
    if (!privateKey.trim()) return setError('请粘贴私钥或点击「生成密钥对」');
    setSaving(true);
    try {
      const saved = editing
        ? await api.updateKey(editing.id, { name, algorithm, publicKey, privateKey, passphrase, comment })
        : await api.importKey({ name, privateKey, passphrase, comment });
      toast.success(editing ? '密钥已更新' : '已保存到密钥库', { description: name });
      await onSaved(saved);
      onClose();
    } catch (err: any) {
      setError(err?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{editing ? `编辑密钥 · ${editing.name}` : '添加或生成 SSH 密钥'}</DialogTitle>
          <DialogDescription>粘贴已有私钥导入，或选择类型后生成新的密钥对。私钥使用主密钥加密存储。</DialogDescription>
        </DialogHeader>
        <form id="key-editor" onSubmit={save} className="contents">
          <DialogBody className="grid gap-4">
            {error && <Callout tone="danger">{error}</Callout>}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="名称" required>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：Production Key" autoFocus />
              </Field>
              <Field label="密钥类型" hint={editing ? undefined : '导入时按私钥内容自动识别'}>
                <div className="flex gap-2">
                  <select value={algorithm} onChange={(e) => setAlgorithm(e.target.value)} className={cn(controlCls, 'h-8')}>
                    {ALGORITHMS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                  <Button loading={generating} onClick={() => generate(algorithm, comment, passphrase, name)} title="自动生成新的公钥与私钥">
                    {!generating && <Sparkles />} 生成密钥对
                  </Button>
                </div>
              </Field>
            </div>

            <div className="grid gap-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-fg-secondary" htmlFor="ke-pub">公钥</label>
                {publicKey && (
                  <Button size="sm" variant="ghost" className="h-6" onClick={() => copy(publicKey, '公钥')}><Copy /> 复制公钥</Button>
                )}
              </div>
              <textarea
                id="ke-pub"
                rows={2}
                value={publicKey}
                onChange={(e) => setPublicKey(e.target.value)}
                placeholder="ssh-ed25519 AAAA…（生成或保存私钥时自动提取）"
                className={cn(controlCls, 'py-2 font-mono text-xs')}
              />
            </div>

            <div className="grid gap-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-fg-secondary" htmlFor="ke-priv">
                  私钥<span className="ml-0.5 text-fg-subtle">*</span>
                  {loadingSecret && <span className="ml-2 font-normal text-fg-subtle">加载中…</span>}
                </label>
                <div className="flex items-center gap-1">
                  {privateKey && (
                    <Button size="sm" variant="ghost" className="h-6" onClick={() => copy(privateKey, '私钥')}><Copy /> 复制私钥</Button>
                  )}
                  <Button size="sm" variant="ghost" className="h-6" onClick={() => setShowPrivate((v) => !v)}>
                    {showPrivate ? <><EyeOff /> 隐藏私钥</> : <><Eye /> 显示私钥</>}
                  </Button>
                </div>
              </div>
              {showPrivate ? (
                <textarea
                  id="ke-priv"
                  rows={7}
                  value={privateKey}
                  onChange={(e) => setPrivateKey(e.target.value)}
                  placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                  className={cn(controlCls, 'py-2 font-mono text-xs')}
                />
              ) : (
                <button
                  type="button"
                  id="ke-priv"
                  onClick={() => setShowPrivate(true)}
                  className="flex h-24 items-center justify-center rounded-md border border-border bg-field font-mono text-xs text-fg-subtle transition-colors hover:border-border-strong hover:text-fg-muted"
                >
                  {loadingSecret ? '加载中…' : '••••••••••••••••••••（点击显示或编辑私钥）'}
                </button>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="私钥口令（可选）">
                <div className="relative">
                  <Input
                    type={showPass ? 'text' : 'password'}
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="私钥有加密时填写"
                    className="pr-9"
                    autoComplete="new-password"
                  />
                  <Button size="icon-sm" variant="ghost" className="absolute top-1 right-1" title={showPass ? '隐藏' : '显示'} onClick={() => setShowPass((v) => !v)}>
                    {showPass ? <EyeOff /> : <Eye />}
                  </Button>
                </div>
              </Field>
              <Field label="注释（可选）">
                <Input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="vpscoop" className="font-mono" />
              </Field>
            </div>
          </DialogBody>
        </form>
        <DialogFooter>
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" type="submit" form="key-editor" loading={saving}>{editing ? '保存修改' : '保存到密钥库'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
