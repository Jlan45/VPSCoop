import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { cn } from '@/lib/cn';

const calloutVariants = cva(
  'flex gap-2.5 rounded-md border px-3 py-2.5 text-xs leading-relaxed [&>svg]:mt-px [&>svg]:size-3.5 [&>svg]:shrink-0',
  {
    variants: {
      tone: {
        neutral: 'border-border bg-muted text-fg-muted [&>svg]:text-fg-subtle',
        info: 'border-info/25 bg-info/5 text-fg-secondary [&>svg]:text-info',
        success: 'border-success/25 bg-success/5 text-fg-secondary [&>svg]:text-success',
        warning: 'border-warning/25 bg-warning/5 text-fg-secondary [&>svg]:text-warning',
        danger: 'border-danger/25 bg-danger/5 text-fg-secondary [&>svg]:text-danger',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
);

const icons = { neutral: Info, info: Info, success: CheckCircle2, warning: AlertTriangle, danger: XCircle };

interface CalloutProps extends Omit<React.ComponentProps<'div'>, 'title'>, VariantProps<typeof calloutVariants> {
  title?: React.ReactNode;
}

/** Persistent inline message: explanations, form errors, results worth keeping on screen. For transient feedback use toast. */
function Callout({ tone, title, className, children, ...props }: CalloutProps) {
  const Icon = icons[tone ?? 'neutral'];
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cn(calloutVariants({ tone }), className)} {...props}>
      <Icon />
      <div className="min-w-0 flex-1">
        {title && <div className="mb-0.5 font-medium text-fg">{title}</div>}
        {children}
      </div>
    </div>
  );
}

export { Callout };
