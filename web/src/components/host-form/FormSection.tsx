import * as React from 'react';

/** Titled block used by the host form, the settings tab and the add-host dialog. */
export function FormSection({
  title,
  desc,
  action,
  children,
}: {
  title: string;
  desc?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="grid gap-3">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold text-fg">{title}</h3>
          {desc && <p className="mt-0.5 text-xs text-fg-muted">{desc}</p>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {children}
    </section>
  );
}
