import * as React from 'react';
import { Label } from 'radix-ui';
import { cn } from '@/lib/cn';

interface FieldProps {
  label: React.ReactNode;
  /** Short helper text under the control. */
  hint?: React.ReactNode;
  /** Shown instead of the hint, in the danger colour. */
  error?: React.ReactNode;
  required?: boolean;
  htmlFor?: string;
  className?: string;
  children: React.ReactNode;
}

/** Label + control + hint/error. Every form row goes through this so spacing never drifts. */
function Field({ label, hint, error, required, htmlFor, className, children }: FieldProps) {
  const generated = React.useId();
  const id = htmlFor ?? generated;
  const control = React.isValidElement<{ id?: string }>(children)
    ? React.cloneElement(children, { id: children.props.id ?? id })
    : children;
  return (
    <div className={cn('grid content-start gap-1.5', className)}>
      <Label.Root htmlFor={id} className="text-xs font-medium text-fg-secondary">
        {label}
        {required && <span className="ml-0.5 text-fg-subtle">*</span>}
      </Label.Root>
      {control}
      {error ? (
        <p className="text-xs text-danger">{error}</p>
      ) : hint ? (
        <p className="text-xs text-fg-subtle">{hint}</p>
      ) : null}
    </div>
  );
}

export { Field };
