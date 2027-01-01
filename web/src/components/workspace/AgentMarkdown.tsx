import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

const components: Components = {
  h1: ({ children }) => <h1 className="mt-3 mb-1.5 text-sm font-semibold text-fg">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-3 mb-1 text-[13px] font-semibold text-fg">{children}</h2>,
  h3: ({ children }) => <h3 className="mt-2 mb-1 text-[13px] font-medium text-fg">{children}</h3>,
  p: ({ children }) => <p className="my-1.5 leading-relaxed">{children}</p>,
  ul: ({ children }) => <ul className="my-1.5 list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-1.5 list-decimal space-y-1 pl-5">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  strong: ({ children }) => <strong className="font-medium text-fg">{children}</strong>,
  blockquote: ({ children }) => <blockquote className="my-1.5 border-l-2 border-border-strong pl-3 text-fg-muted">{children}</blockquote>,
  hr: () => <hr className="my-3 border-border" />,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer" className="text-fg underline decoration-fg-subtle underline-offset-2 hover:decoration-fg">
      {children}
    </a>
  ),
  code: ({ className, children, ...props }) =>
    className?.includes('language-') ? (
      <code className="font-mono text-xs text-fg-secondary" {...props}>{children}</code>
    ) : (
      <code className="rounded bg-active px-1 py-px font-mono text-xs text-fg" {...props}>{children}</code>
    ),
  pre: ({ children }) => (
    <pre className="my-2 overflow-x-auto rounded-md border border-border bg-app p-2.5 font-mono text-xs leading-snug">{children}</pre>
  ),
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-md border border-border">
      <table className="w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-muted text-fg-muted">{children}</thead>,
  th: ({ children }) => <th className="border-b border-border px-2.5 py-1.5 text-[11px] font-medium">{children}</th>,
  td: ({ children }) => <td className="border-t border-border px-2.5 py-1.5 tabular-nums">{children}</td>,
};

/** Assistant reply body. GFM for tables/task lists, which the model uses for host summaries. */
export function AgentMarkdown({ text }: { text: string }) {
  return (
    <div className="break-words text-[13px] leading-relaxed text-fg-secondary">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
