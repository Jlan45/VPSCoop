import * as React from 'react';

export function SectionHead({ title, desc }: { title: string; desc?: React.ReactNode }) {
  return (
    <div className="border-b border-border pb-4">
      <h2 className="text-base font-semibold">{title}</h2>
      {desc && <p className="mt-1 text-xs text-fg-muted">{desc}</p>}
    </div>
  );
}

export function Row({ title, desc, children }: { title: React.ReactNode; desc?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6">
      <div className="min-w-0">
        <div className="text-[13px] font-medium">{title}</div>
        {desc && <div className="mt-0.5 text-xs break-words text-fg-muted">{desc}</div>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  );
}
