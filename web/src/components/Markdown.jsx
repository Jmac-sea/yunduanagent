/**
 * Markdown 渲染（聊天消息正文）
 *
 * 安全约定：只渲染 markdown 语法，不开启 HTML（react-markdown 默认不放行
 * 原始 HTML），因此无需额外的 sanitizer。
 */
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export default function Markdown({ children }) {
  return (
    <div className="markdown-body text-sm leading-relaxed text-slate-700">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ node, ...props }) => (
            <a {...props} target="_blank" rel="noreferrer" className="text-blue-600 underline" />
          ),
          code: ({ inline, className, children: codeChildren, ...props }) =>
            inline ? (
              <code className="rounded bg-slate-100 px-1 py-0.5 text-[0.85em]" {...props}>
                {codeChildren}
              </code>
            ) : (
              <pre className="my-2 overflow-x-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">
                <code className={className} {...props}>
                  {codeChildren}
                </code>
              </pre>
            ),
          table: ({ node, ...props }) => (
            <div className="my-2 overflow-x-auto">
              <table className="min-w-full border-collapse text-xs" {...props} />
            </div>
          ),
          th: ({ node, ...props }) => (
            <th className="border border-slate-200 bg-slate-50 px-2 py-1 text-left" {...props} />
          ),
          td: ({ node, ...props }) => <td className="border border-slate-200 px-2 py-1" {...props} />,
          h1: ({ node, ...props }) => <h1 className="mb-2 mt-3 text-lg font-semibold" {...props} />,
          h2: ({ node, ...props }) => <h2 className="mb-1.5 mt-3 text-base font-semibold" {...props} />,
          h3: ({ node, ...props }) => <h3 className="mb-1 mt-2 text-sm font-semibold" {...props} />,
          ul: ({ node, ...props }) => <ul className="my-1 list-disc space-y-0.5 pl-5" {...props} />,
          ol: ({ node, ...props }) => <ol className="my-1 list-decimal space-y-0.5 pl-5" {...props} />,
          p: ({ node, ...props }) => <p className="my-1.5 whitespace-pre-wrap break-words" {...props} />,
          blockquote: ({ node, ...props }) => (
            <blockquote className="my-2 border-l-2 border-slate-300 pl-3 text-slate-500" {...props} />
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
