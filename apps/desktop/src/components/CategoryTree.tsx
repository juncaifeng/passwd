import { useMemo, useState } from "react";
import {
  Folder, LogIn, Bot, CreditCard, UserRound, FileText, Paperclip, Tag,
} from "lucide-react";
import { useVault } from "../stores/vault";
import { tagColor } from "../lib/tagColors";

interface CategoryTreeProps {
  /** 当前选中的系统分类 ID */
  activeCategory: string | null;
  onSelect: (id: string | null) => void;
  /** 当前选中的标签集合（多选） */
  activeTags: string[];
  onToggleTag: (tag: string) => void;
}

/** 系统分类图标映射（无匹配时用 Folder） */
const SYSTEM_ICONS: Record<string, React.ReactNode> = {
  login: <LogIn size={15} />,
  api_token: <Bot size={15} />,
  card: <CreditCard size={15} />,
  identity: <UserRound size={15} />,
  note: <FileText size={15} />,
  attachment: <Paperclip size={15} />,
};

/**
 * 侧边栏分类导航：
 * - 系统分类（登录/API Token 等，固定展示）
 * - 标签列表（从条目 tags 聚合，带条目计数）
 *   · 标签多选：点击加入/移出筛选集合，无 checkbox，用色点 + 高亮指示选中态
 *   · 拖拽条目到标签=打标签
 */
export function CategoryTree({ activeCategory, onSelect, activeTags, onToggleTag }: CategoryTreeProps) {
  const categories = useVault((s) => s.categories);
  const items = useVault((s) => s.items);
  const [tagFilter, setTagFilter] = useState("");

  const systemCats = useMemo(() => categories.filter((c) => c.is_system), [categories]);

  // 标签聚合：tag → 条目数
  const tagCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of items) {
      for (const t of it.tags ?? []) {
        map.set(t, (map.get(t) ?? 0) + 1);
      }
    }
    return Array.from(map.entries())
      .filter(([t]) => (tagFilter ? t.toLowerCase().includes(tagFilter.toLowerCase()) : true))
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [items, tagFilter]);

  /** 拖拽条目到标签：追加该标签（已存在则不重复） */
  const handleDrop = (e: React.DragEvent, tag: string) => {
    e.preventDefault();
    e.stopPropagation();
    const itemId = e.dataTransfer.getData("text/plain");
    if (!itemId) return;
    const item = useVault.getState().items.find((it) => it.id === itemId);
    if (!item) return;
    const tags = item.tags ?? [];
    if (!tags.includes(tag)) {
      useVault.getState().setItemTags(itemId, [...tags, tag]);
    }
  };

  return (
    <nav className="sidebar-nav-section">
      {/* 系统分类：固定展示，不可管理 */}
      {systemCats.map((cat) => (
        <button
          key={cat.id}
          type="button"
          className={`pm-nav-item${activeCategory === cat.id ? " is-active" : ""}`}
          onClick={() => onSelect(cat.id)}
        >
          {SYSTEM_ICONS[cat.id] ?? <Folder size={15} />}
          <span>{cat.name}</span>
        </button>
      ))}

      {/* 标签列表 */}
      <div
        className="sidebar-nav-section-header"
        style={{
          display: "flex", alignItems: "center", gap: 6,
          padding: "8px 12px 4px", color: "var(--pm-ink-3)",
          fontSize: "var(--pm-font-size-xs)", fontWeight: 600, letterSpacing: 0.4,
        }}
      >
        <Tag size={12} />
        <span style={{ flex: 1 }}>标签</span>
        {activeTags.length > 0 && (
          <span className="pm-text-xs pm-text-ink-3">已选 {activeTags.length}</span>
        )}
      </div>

      {/* 标签过滤输入框（条目多时快速定位标签） */}
      {tagCounts.length > 0 && (
        <div style={{ padding: "2px 12px 6px" }}>
          <input
            className="pm-input"
            style={{ width: "100%", fontSize: "var(--pm-font-size-xs)", padding: "4px 8px" }}
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            placeholder="筛选标签…"
            spellCheck={false}
          />
        </div>
      )}

      {tagCounts.map(([tag, count]) => {
        const selected = activeTags.includes(tag);
        const c = tagColor(tag);
        return (
          <div
            key={tag}
            className={`pm-nav-item${selected ? " is-active" : ""}`}
            style={{ cursor: "pointer", paddingLeft: 12 }}
            onClick={() => onToggleTag(tag)}
            onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
            onDrop={(e) => handleDrop(e, tag)}
            title="点击筛选（可多选）· 拖拽条目到此处打标签"
          >
            <span className="tag-dot" style={{ background: c.fg }} aria-hidden="true" />
            <span
              style={{
                flex: 1, minWidth: 0, overflow: "hidden",
                textOverflow: "ellipsis", whiteSpace: "nowrap",
                color: selected ? c.fg : undefined,
                fontWeight: selected ? 600 : undefined,
              }}
            >
              {tag}
            </span>
            <span className="pm-text-xs pm-text-ink-3" style={{ flexShrink: 0 }}>{count}</span>
          </div>
        );
      })}

      {tagCounts.length === 0 && (
        <div
          style={{
            padding: "4px 12px", color: "var(--pm-ink-3)",
            fontSize: "var(--pm-font-size-xs)",
          }}
        >
          暂无标签，编辑条目时输入即可创建
        </div>
      )}
    </nav>
  );
}
