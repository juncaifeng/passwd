import { useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy, EyeOff, ShieldCheck } from "lucide-react";

/**
 * 备注的 Markdown 渲染：
 * - 标准 Markdown（标题/粗斜体/列表/表格/链接，remark-gfm）
 * - `||文字||` = 保护块：默认模糊隐藏，点击显现，可快速复制（防止旁人窥屏）
 * - 代码块：右上角常驻复制按钮；行内代码：点击即复制
 */

/** 保护块正则：非贪婪匹配 ||...|| */
const PROTECT_RE = /\|\|([\s\S]+?)\|\|/g;

/** 把文本拆成交替的 markdown / protected 片段 */
function splitProtected(text: string): { md: boolean; content: string }[] {
  const parts: { md: boolean; content: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(PROTECT_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) parts.push({ md: true, content: text.slice(last, idx) });
    parts.push({ md: false, content: m[1] });
    last = idx + m[0].length;
  }
  if (last < text.length) parts.push({ md: true, content: text.slice(last) });
  return parts;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** 复制按钮（含 1.5s 完成反馈） */
function CopyButton({ text, title }: { text: string; title: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      className="md-copy-btn"
      title={title}
      aria-label={title}
      onClick={async (e) => {
        e.stopPropagation();
        if (await copyText(text)) {
          setOk(true);
          setTimeout(() => setOk(false), 1500);
        }
      }}
    >
      {ok ? <Check size={12} /> : <Copy size={12} />}
    </button>
  );
}

/** 保护块：默认模糊，点击切换显隐，复制按钮直接复制明文 */
function ProtectedText({ content }: { content: string }) {
  const [revealed, setRevealed] = useState(false);
  return (
    <span
      className={`md-protected${revealed ? " is-revealed" : ""}`}
      onClick={(e) => {
        e.stopPropagation();
        setRevealed((v) => !v);
      }}
      title={revealed ? "点击隐藏" : "受保护内容，点击显示"}
    >
      <ShieldCheck size={11} className="md-protected-icon" />
      <span className="md-protected-text">{content}</span>
      <span
        className="md-protected-actions"
        onClick={(e) => e.stopPropagation()}
      >
        {revealed && (
          <button
            type="button"
            className="md-copy-btn"
            title="隐藏"
            aria-label="隐藏"
            onClick={() => setRevealed(false)}
          >
            <EyeOff size={12} />
          </button>
        )}
        <CopyButton text={content} title="复制受保护内容" />
      </span>
    </span>
  );
}

/** 从 react-markdown 子节点提取纯文本 */
function nodeToText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeToText).join("");
  if (typeof node === "object" && "props" in node) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return nodeToText((node as any).props?.children);
  }
  return "";
}

export function MarkdownNotes({ text }: { text: string }) {
  const parts = splitProtected(text);
  if (parts.length === 0) return <div className="notes-md" />;

  return (
    <div className="notes-md">
      {parts.map((p, i) =>
        p.md ? (
          <ReactMarkdown
            key={i}
            remarkPlugins={[remarkGfm]}
            components={{
              pre: ({ children }) => {
                const code = nodeToText(children);
                return (
                  <div className="md-codeblock">
                    <div className="md-codeblock-bar">
                      <CopyButton text={code} title="复制代码" />
                    </div>
                    <pre>{children}</pre>
                  </div>
                );
              },
              code: ({ children, className }) => {
                // 代码块内部的 code 交给 pre 处理（有 language- class 或含换行）
                const text = nodeToText(children);
                if (className?.includes("language-") || text.includes("\n")) {
                  return <code className={className}>{children}</code>;
                }
                // 行内代码：点击复制
                return (
                  <code
                    className="md-inline-code"
                    title="点击复制"
                    role="button"
                    onClick={async () => {
                      await copyText(text);
                    }}
                  >
                    {children}
                  </code>
                );
              },
              a: ({ href, children }) => (
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {children}
                </a>
              ),
            }}
          >
            {p.content}
          </ReactMarkdown>
        ) : (
          <ProtectedText key={i} content={p.content} />
        ),
      )}
    </div>
  );
}
