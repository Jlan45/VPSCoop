import * as React from 'react';
import { cn } from '@/lib/cn';
import { fieldControlCls } from './field-styles';

export function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return <textarea className={cn(fieldControlCls, 'px-2.5 py-1.5 leading-relaxed', className)} {...props} />;
}
