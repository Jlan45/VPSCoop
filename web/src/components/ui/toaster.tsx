import { Toaster as Sonner, toast } from 'sonner';

/** Transient feedback (saved, copied, synced). Errors that need reading stay inline as <Callout tone="danger">. */
function Toaster({ theme }: { theme: 'light' | 'dark' }) {
  return (
    <Sonner
      theme={theme}
      position="bottom-right"
      gap={8}
      toastOptions={{
        classNames: {
          toast: '!rounded-md !border-border !bg-elevated !text-fg !shadow-lg !text-[13px] !py-3',
          description: '!text-fg-muted !text-xs',
          success: '[&_[data-icon]]:!text-success',
          error: '[&_[data-icon]]:!text-danger',
          warning: '[&_[data-icon]]:!text-warning',
          info: '[&_[data-icon]]:!text-info',
        },
      }}
    />
  );
}

export { Toaster, toast };
