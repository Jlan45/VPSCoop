import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from '@/components/ui/toaster';
import type { Host, HostInput, SSHKey } from '../types';
import { HostForm, formToInput, hostToForm, validateHostForm, type HostFormValue } from './host-form/HostForm';

interface HostModalProps {
  open: boolean;
  host: Host | null;
  savedKeys: SSHKey[];
  onClose: () => void;
  onSave: (input: HostInput, existingId?: string) => Promise<void>;
}

/** Add-host dialog. Editing normally happens in the host view's settings tab, but `host` is still supported. */
export const HostModal: React.FC<HostModalProps> = ({ open, host, savedKeys, onClose, onSave }) => {
  const [value, setValue] = React.useState<HostFormValue>(() => hostToForm(host));
  const [errors, setErrors] = React.useState<ReturnType<typeof validateHostForm>>({});
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    if (!open) return;
    setValue(hostToForm(host));
    setErrors({});
    setError('');
  }, [open, host]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs = validateHostForm(value);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setError('');
    setSaving(true);
    try {
      await onSave(formToInput(value), host?.id);
      toast.success(host ? '已保存' : `已添加 ${value.name.trim()}`);
      onClose();
    } catch (err: any) {
      setError(err?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{host ? `编辑主机 · ${host.name}` : '添加主机'}</DialogTitle>
          <DialogDescription>凭证使用主密码加密保存在本地库中。保存后可在主机页的「设置」里继续调整、注入密钥或安装探针。</DialogDescription>
        </DialogHeader>
        <DialogBody className="border-t border-border">
          <form id="host-modal-form" onSubmit={submit} noValidate className="grid gap-5">
            {error && <Callout tone="danger" title="保存失败">{error}</Callout>}
            <HostForm value={value} onChange={setValue} host={host} keys={savedKeys} errors={errors} compact />
          </form>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>取消</Button>
          <Button variant="primary" type="submit" form="host-modal-form" loading={saving}>
            {host ? '保存修改' : '添加主机'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
