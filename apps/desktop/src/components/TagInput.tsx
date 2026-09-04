import { useMemo, useRef, useState } from "react";
import { Tag, X, Plus } from "lucide-react";

interface Props {
  /** 已选标签 */
  value: string[];
  onChange: (tags: string[]) => void;
  /** 可选的已有标签（从条目聚合） */
  allTags: string[];
  placeholder?: string;
}

/**
 * 标签输入器：
 * - chips 展示已选标签，点击 × 移除
 * - 输入关键字过滤已有标签，Enter/点击快速选中
 * - 无匹配时 Enter 直接创建新标签
 * - Backspace 删除最后一个已选标签
 */
export function TagInput({ value, onChange, allTags, placeholder }: Props) {
  const [input, setInput] = useState("");
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const suggestions = useMemo(() => {
    const q = input.trim().toLowerCase();
    return allTags
      .filter((t) => !value.includes(t))
      .filter((t) => (q ? t.toLowerCase().includes(q) : true))
      .slice(0, 8);
  }, [input, allTags, value]);

  const addTag = (tag: string) => {
    const t = tag.trim();
    if (!t || value.includes(t)) return;
    onChange([...value, t]);
    setInput("");
    inputRef.current?.focus();
  };

  const removeTag = (tag: string) => {
    onChange(value.filter((t) => t !== tag));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (input.trim()) addTag(input);
    } else if (e.key === "Backspace" && !input && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  };

  const showDropdown = focused && (input.trim() ? true : suggestions.length > 0);

  return (
    <div className="tag-input">
      <div className="tag-input-box">
        <Tag size={13} className="tag-input-icon" />
        {value.map((t) => (
          <span key={t} className="tag-chip">
            {t}
            <button
              type="button"
              className="tag-chip-x"
              aria-label={`移除标签 ${t}`}
              onClick={() => removeTag(t)}
            >
              <X size={10} />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          className="tag-input-field"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          placeholder={value.length === 0 ? (placeholder ?? "输入标签，Enter 添加") : ""}
        />
      </div>

      {showDropdown && (
        <div className="tag-dropdown">
          {suggestions.map((t) => (
            <button
              key={t}
              type="button"
              className="tag-dropdown-item"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => addTag(t)}
            >
              <Tag size={11} />
              <span>{t}</span>
            </button>
          ))}
          {input.trim() && !allTags.includes(input.trim()) && (
            <button
              type="button"
              className="tag-dropdown-item tag-dropdown-create"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => addTag(input)}
            >
              <Plus size={11} />
              <span>创建「{input.trim()}」</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
