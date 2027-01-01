import * as React from 'react';
import { cn } from '@/lib/cn';

interface InputProps extends React.ComponentProps<'input'> {
  /** Optional leading icon, rendered inside the field. */
  icon?: React.ReactNode;
}

function Input({ className, icon, ...props }: InputProps) {
  const input = (
    <input
      className={cn(
        'h-8 w-full min-w-0 rounded-md border border-border bg-field px-2.5 text-[13px] text-fg outline-none transition-colors',
        'placeholder:text-fg-subtle hover:border-border-strong focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20',
        'disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger aria-invalid:ring-danger/20',
        'file:border-0 file:bg-transparent file:text-[13px] file:text-fg',
        icon && 'pl-8',
        className,
      )}
      {...props}
    />
  );
  if (!icon) return input;
  return (
    <div className="relative">
      <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-subtle [&_svg]:size-3.5">
        {icon}
      </span>
      {input}
    </div>
  );
}

export { Input };
