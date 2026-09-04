import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bold, Italic, Heading2, Heading3, Code, SquareCode, ShieldCheck, List,
} from "lucide-react";

/**
 * 备注编辑器：Markdown 快捷工具栏 + 选中文本悬浮工具条。
 * 悬浮工具条用 mirror-div 技术计算 textarea 内选区起点的像素位置。
 */

interface Props {
  value: string;
  onChange: (v: string) => void;
  /** textarea 行数（默认 6） */
  rows?: number;
  placeholder?: string;
  /** 透传键盘事件（用于快速备注的 Enter 提交等） */
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  disabled?: boolean;
}

/** 用 mirror div 计算 textarea 内指定位置的 caret 像素坐标（相对 textarea 视口） */
function getCaretRect(ta: HTMLTextAreaElement, pos: number): { top: number; left: number } | null {
  const div = document.createElement("div");
  const style = window.getComputedStyle(ta);
  const props = [
    "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing",
    "wordSpacing", "paddingTop", "paddingLeft", "paddingRight", "paddingBottom",
    "borderWidth", "boxSizing", "width",
  ];
  for (const p of props) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (div.style as any)[p] = style[p as never];
  }
  div.style.position = "absolute";
  div.style.visibility = "hidden";
  div.style.whiteSpace = "pre-wrap";
  div.style.wordWrap = "break-word";
  div.style.height = "auto";
  div.textContent = ta.value.slice(0, pos);
  const marker = document.createElement("span");
  marker.textContent = "\u200b";
  div.appendChild(marker);
  document.body.appendChild(div);
  const top = marker.offsetTop - ta.scrollTop;
  const left = marker.offsetLeft - ta.scrollLeft;
  document.body.removeChild(div);
  return { top, left };
}

interface SelState {
  start: number;
  end: number;
  /** 悬浮条相对 textarea 容器的坐标 */
  x: number;
  y: number;
}

export function MarkdownNotesField({
  value, onChange, rows = 6, placeholder, onKeyDown, disabled,
}: Props) {
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [sel, setSel] = useState<SelState | null>(null);

  const updateSel = useCallback(() => {
    const ta = taRef.current;
    if (!ta) return;
    const { selectionStart: s, selectionEnd: e } = ta;
    if (s === e) {
      setSel(null);
      return;
    }
    const caret = getCaretRect(ta, s);
    if (!caret) return;
    setSel({ start: s, end: e, x: caret.left, y: caret.top });
  }, []);

  // 选区变化（鼠标选择/键盘 shift 选择）时更新悬浮条位置
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    const handler = () => updateSel();
    ta.addEventListener("select", handler);
    return () => ta.removeEventListener("select", handler);
  }, [updateSel]);

  /** 包裹选区（已包裹则取消包裹，toggle 语义） */
  const applyWrap = useCallback(
    (marker: string) => {
      const ta = taRef.current;
      if (!ta) return;
      const s = ta.selectionStart;
      const e = ta.selectionEnd;
      const selected = value.slice(s, e);
      const beforeText = value.slice(Math.max(0, s - marker.length), s);
      const afterText = value.slice(e, e + marker.length);
      let next: string;
      let ns: number;
      let ne: number;
      if (beforeText === marker && afterText === marker) {
        next = value.slice(0, s - marker.length) + selected + value.slice(e + marker.length);
        ns = s - marker.length;
        ne = e - marker.length;
      } else {
        next = value.slice(0, s) + marker + selected + marker + value.slice(e);
        ns = s + marker.length;
        ne = e + marker.length;
      }
      onChange(next);
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(ns, ne);
        updateSel();
      });
    },
    [value, onChange, updateSel],
  );

  /** 切换选区覆盖行的行首前缀（标题 / 代码块 / 列表） */
  const toggleLinePrefix = useCallback(
    (prefix: string) => {
      const ta = taRef.current;
      if (!ta) return;
      const s = ta.selectionStart;
      const e = ta.selectionEnd;
      const lineStart = value.lastIndexOf("\n", s - 1) + 1;
      let lineEnd = value.indexOf("\n", e);
      if (lineEnd === -1) lineEnd = value.length;
      const block = value.slice(lineStart, lineEnd);
      const lines = block.split("\n");
      const allPrefixed = lines.every((l) => l.startsWith(prefix));
      const finalBlock = lines
        .map((l) => (allPrefixed ? l.slice(prefix.length) : prefix + l))
        .join("\n");
      const nextValue = value.slice(0, lineStart) + finalBlock + value.slice(lineEnd);
      onChange(nextValue);
      const delta = finalBlock.length - block.length;
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(lineStart, e + delta);
        updateSel();
      });
    },
    [value, onChange, updateSel],
  );

  /** 代码块：选区行首尾加 ``` 围栏 */
  const toggleCodeBlock = useCallback(() => {
    const ta = taRef.current;
    if (!ta) return;
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    const lineStart = value.lastIndexOf("\n", s - 1) + 1;
    let lineEnd = value.indexOf("\n", e);
    if (lineEnd === -1) lineEnd = value.length;
    const block = value.slice(lineStart, lineEnd);
    // 已是代码块则取消
    if (block.startsWith("```") && block.endsWith("```") && block.length >= 6) {
      const inner = block.slice(3, -3).replace(/^\n/, "").replace(/\n$/, "");
      const nextValue = value.slice(0, lineStart) + inner + value.slice(lineEnd);
      onChange(nextValue);
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(lineStart, lineStart + inner.length);
        updateSel();
      });
      return;
    }
    const fenced = "```\n" + (block || "") + "\n```";
    const nextValue = value.slice(0, lineStart) + fenced + value.slice(lineEnd);
    onChange(nextValue);
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(lineStart + 4, lineStart + 4 + block.length);
      updateSel();
    });
  }, [value, onChange, updateSel]);

  const btn = (title: string, icon: React.ReactNode, onClick: () => void) => (
    <button type="button" className="md-tb-btn" title={title} aria-label={title} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
      {icon}
    </button>
  );

  return (
    <div className="md-field" ref={wrapRef}>
      {/* 常驻工具栏 */}
      <div className="md-toolbar">
        {btn("粗体 **", <Bold size={13} />, () => applyWrap("**"))}
        {btn("斜体 *", <Italic size={13} />, () => applyWrap("*"))}
        {btn("行内代码 `", <Code size={13} />, () => applyWrap("`"))}
        {btn("代码块 ```", <SquareCode size={13} />, toggleCodeBlock)}
        {btn("标题 H2", <Heading2 size={13} />, () => toggleLinePrefix("## "))}
        {btn("标题 H3", <Heading3 size={13} />, () => toggleLinePrefix("### "))}
        {btn("列表 -", <List size={13} />, () => toggleLinePrefix("- "))}
        {btn("保护 ||隐藏||", <ShieldCheck size={13} />, () => applyWrap("||"))}
      </div>

      <textarea
        ref={taRef}
        className="editor-textarea md-textarea"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
        placeholder={placeholder ?? "支持 Markdown：**粗体** `代码` ```代码块``` ## 标题 ||受保护内容||"}
        onKeyDown={onKeyDown}
        disabled={disabled}
        onBlur={() => setSel(null)}
      />

      {/* 悬浮选区工具条 */}
      {sel && sel.end > sel.start && (
        <div
          className="md-sel-toolbar"
          style={{ left: Math.max(0, sel.x - 40), top: sel.y - 34 }}
        >
          {btn("粗体", <Bold size={12} />, () => applyWrap("**"))}
          {btn("行内代码", <Code size={12} />, () => applyWrap("`"))}
          {btn("代码块", <SquareCode size={12} />, toggleCodeBlock)}
          {btn("标题", <Heading2 size={12} />, () => toggleLinePrefix("## "))}
          {btn("保护", <ShieldCheck size={12} />, () => applyWrap("||"))}
        </div>
      )}
    </div>
  );
}
