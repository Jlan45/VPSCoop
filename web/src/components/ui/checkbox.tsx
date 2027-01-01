import * as React from 'react';
import { cn } from '@/lib/cn';

export function Checkbox({ label, className, ...props }: Omit<React.ComponentProps<'input'>, 'type'> & { label: React.ReactNode }) {
  return (
    <label className={cn('inline-flex cursor-pointer items-center gap-2 text-xs text-fg-secondary select-none', className)}>
      <input type="checkbox" className="size-3.5 rounded border-border accent-fg" {...props} />
      <span>{label}</span>
    </label>
  );
}
