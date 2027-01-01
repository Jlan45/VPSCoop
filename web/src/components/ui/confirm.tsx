import * as React from 'react';
import { AlertDialog } from 'radix-ui';
import { buttonVariants } from './button';
import { overlayCls } from './dialog';
import { cn } from '@/lib/cn';

export interface ConfirmOptions {
  title: React.ReactNode;
  description?: React.ReactNode;
  confirmText?: string;
  cancelText?: string;
  /** Red confirm button. Use for anything that deletes, kills or cannot be undone. */
  destructive?: boolean;
}

type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };

let show: ((p: Pending) => void) | null = null;

/**
 * Drop-in for window.confirm: `if (!(await confirm({ title: '…', destructive: true }))) return;`
 * Needs <ConfirmHost /> mounted once at the app root.
 */
export function confirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (!show) {
      // Host not mounted (should not happen): fall back rather than silently proceeding.
      resolve(window.confirm(typeof options.title === 'string' ? options.title : '确定继续？'));
      return;
    }
    show({ ...options, resolve });
  });
}

export function ConfirmHost() {
  const [pending, setPending] = React.useState<Pending | null>(null);
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    show = (p) => {
      setPending(p);
      setOpen(true);
    };
    return () => {
      show = null;
    };
  }, []);

  const settle = (ok: boolean) => {
    pending?.resolve(ok);
    setOpen(false);
  };

  return (
    <AlertDialog.Root open={open} onOpenChange={(o) => !o && settle(false)}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={overlayCls} />
        <AlertDialog.Content
          className="fixed top-1/2 left-1/2 z-50 grid w-[calc(100vw-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border border-border bg-elevated p-5 text-fg shadow-xl outline-none"
          onCloseAutoFocus={() => setPending(null)}
        >
          <div className="grid gap-1.5">
            <AlertDialog.Title className="text-sm font-semibold">{pending?.title}</AlertDialog.Title>
            {pending?.description ? (
              <AlertDialog.Description className="text-xs leading-relaxed text-fg-muted">
                {pending.description}
              </AlertDialog.Description>
            ) : (
              <AlertDialog.Description className="sr-only">确认操作</AlertDialog.Description>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <AlertDialog.Cancel className={buttonVariants({ variant: 'secondary', size: 'md' })}>
              {pending?.cancelText ?? '取消'}
            </AlertDialog.Cancel>
            <AlertDialog.Action
              className={cn(buttonVariants({ variant: pending?.destructive ? 'danger' : 'primary', size: 'md' }))}
              onClick={(e) => {
                e.preventDefault();
                settle(true);
              }}
            >
              {pending?.confirmText ?? (pending?.destructive ? '删除' : '确定')}
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
