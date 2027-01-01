import * as React from 'react';
import { Slot } from 'radix-ui';
import { cva, type VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/cn';

const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        /** One per view: the action the user came here for. */
        primary: 'bg-primary text-primary-fg hover:bg-primary/90',
        /** Everything else that is a real action. */
        secondary: 'border border-border bg-muted text-fg hover:bg-hover hover:border-border-strong',
        /** Toolbars, row actions, close buttons. */
        ghost: 'text-fg-muted hover:bg-hover hover:text-fg',
        /** Irreversible actions, used mainly inside confirm dialogs. */
        danger: 'bg-danger-solid text-white hover:bg-danger-solid/90',
        /** Secondary action that is destructive: quiet until hovered. */
        'danger-ghost': 'text-fg-muted hover:bg-danger/10 hover:text-danger',
      },
      size: {
        sm: 'h-7 px-2.5 text-xs',
        md: 'h-8 px-3 text-[13px]',
        icon: 'size-7',
        'icon-sm': 'size-6 [&_svg]:size-3',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
);

export interface ButtonProps
  extends React.ComponentProps<'button'>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

function Button({ className, variant, size, asChild, loading, disabled, children, ...props }: ButtonProps) {
  if (asChild) {
    // Slot needs exactly one child element.
    return (
      <Slot.Root className={cn(buttonVariants({ variant, size }), className)} {...props}>
        {children}
      </Slot.Root>
    );
  }
  return (
    <button
      {...props}
      type={props.type ?? 'button'}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || loading}
    >
      {loading && <Loader2 className="animate-spin" />}
      {children}
    </button>
  );
}

export { Button, buttonVariants };
