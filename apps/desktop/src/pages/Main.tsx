import { useEffect, useMemo, useRef, useState } from "react";
import {
  House, Star, Clock, KeyRound,
  Tag, Trash2, Plus, ArrowUpDown, Lock, Cloud, Layers,
} from "lucide-react";
import { useVault } from "../stores/vault";
import { Titlebar } from "../components/Titlebar";
import { ItemListItem } from "../components/ItemListItem";
import { ItemDetail, ItemEditor } from "../components/ItemEditor";
import { CategoryTree } from "../components/CategoryTree";
import type { ItemSummary } from "../lib/tauri";
import { tagColor } from "../lib/tagColors";

type NavKey =
  | "all" | "favorites" | "recent" | "generator"
  | "tags" | "trash";

interface NavDef {
  key: NavKey;
  label: string;
  icon: React.ReactNode;
}

const PRIMARY_NAV: NavDef[] = [
  { key: "all", label: "所有条目", icon: <House /> },
  { key: "favorites", label: "收藏夹", icon: <Star /> },
  { key: "recent", label: "最近使用", icon: <Clock /> },
  { key: "generator", label: "密码生成器", icon: <KeyRound /> },
];

const BOTTOM_NAV: NavDef[] = [
  { key: "tags", label: "标签", icon: <Tag /> },
  { key: "trash", label: "回收站", icon: <Trash2 /> },
];

type FilterKey = "all" | "favorites" | "recent";

export function Main() {
  const items = useVault((s) => s.items);
  const categories = useVault((s) => s.categories);
  const searchQuery = useVault((s) => s.searchQuery);
  const search = useVault((s) => s.search);
  const selectedId = useVault((s) => s.selectedId);
  const editing = useVault((s) => s.editing);
  const select = useVault((s) => s.select);
  const startEdit = useVault((s) => s.startEdit);
  const lock = useVault((s) => s.lock);
  const setView = useVault((s) => s.setView);

  // nav / selectedCategory / selectedTags 三态互斥：同一时刻只有一处高亮
  const [nav, setNav] = useState<NavKey | null>("all");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  // 标签多选：可同时勾选多个标签做交集过滤，再点已选标签即取消
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; item: ItemSummary } | null>(null);
  const setItemTags = useVault((s) => s.setItemTags);

  const selectNav = (key: NavKey) => {
    setNav(key);
    setSelectedCategory(null);
    setSelectedTags([]);
  };

  const selectCategory = (id: string | null) => {
    setSelectedCategory(id);
    setNav(null);
    setSelectedTags([]);
  };

  /** 标签多选切换：已选则移除，未选则加入；进入标签模式时清空分类/导航高亮 */
  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
    setNav(null);
    setSelectedCategory(null);
  };

  const visibleItems = useMemo(
    () =>
      items.filter((it) => {
        if (nav === "favorites" || filter === "favorites") {
          if (!it.favorite) return false;
        }
        // 系统分类按 category_id 匹配
        if (selectedCategory) {
          if (!itemInCategory(it, selectedCategory)) return false;
        }
        // 标签过滤（多选交集）：条目须同时包含全部所选标签
        if (selectedTags.length > 0) {
          const itTags = it.tags ?? [];
          if (!selectedTags.every((t) => itTags.includes(t))) return false;
        }
        return true;
      }),
    [items, nav, filter, selectedCategory, selectedTags],
  );

  // ===== 列表窗口化虚拟渲染 =====
  // 行高固定 56px（与 .pm-list-row 一致），只渲染可视区 ±OVERSCAN 条，
  // 万级条目下 DOM 节点数恒定，避免全量渲染导致卡顿与内存膨胀
  const ROW_HEIGHT = 56;
  const OVERSCAN = 10;
  const listRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(800);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const update = () => setViewportH(el.clientHeight);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 切换导航/分类/标签/搜索/过滤时回到列表顶部
  useEffect(() => {
    setScrollTop(0);
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [nav, selectedCategory, selectedTags, searchQuery, filter]);

  const total = visibleItems.length;
  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(total, Math.ceil((scrollTop + viewportH) / ROW_HEIGHT) + OVERSCAN);
  const windowItems = visibleItems.slice(start, end);

  const handleNew = () => {
    startEdit(null);
  };

  const handleSync = () => {
    // TODO: trigger sync engine (Phase 2)
  };

  const openContextMenu = (e: React.MouseEvent, item: ItemSummary) => {
    e.preventDefault();
    e.stopPropagation();
    setCtxMenu({ x: e.clientX, y: e.clientY, item });
  };

  /** 右键菜单：toggle 标签（有则移除，无则添加） */
  const handleToggleTag = async (tag: string) => {
    if (!ctxMenu) return;
    const current = ctxMenu.item.tags ?? [];
    const next = current.includes(tag)
      ? current.filter((t) => t !== tag)
      : [...current, tag];
    await setItemTags(ctxMenu.item.id, next);
    setCtxMenu(null);
  };

  const handleDragStart = (e: React.DragEvent, item: ItemSummary) => {
    e.dataTransfer.setData("text/plain", item.id);
    e.dataTransfer.effectAllowed = "copy";
  };

  // 所有已有标签（供右键菜单使用）
  const allTags = useMemo(
    () => Array.from(new Set(items.flatMap((it) => it.tags ?? []))).sort((a, b) => a.localeCompare(b)),
    [items],
  );

  return (
    <div className="app-window">
      <Titlebar
        variant="main"
        searchValue={searchQuery}
        onSearchChange={(v) => search(v)}
        onNew={handleNew}
        onSync={handleSync}
        onSettings={() => setView("settings")}
        onSecurity={() => setView("security")}
        onTotp={() => setView("totp")}
        onLock={lock}
      />

      <div className="app-body">
        {/* ===== Sidebar ===== */}
        <aside className="sidebar">
          <div className="sidebar-scroll pm-scroll">
            <button
              type="button"
              className="sidebar-new-btn"
              onClick={handleNew}
            >
              <Plus />
              <span>新建条目</span>
            </button>

            <nav className="sidebar-nav-section">
              {PRIMARY_NAV.map((n) => (
                <NavButton
                  key={n.key}
                  def={n}
                  active={nav === n.key}
                  onClick={() => selectNav(n.key)}
                />
              ))}
            </nav>

            <div className="pm-hairline" style={{ margin: "6px 8px" }} />

            {/* 分类导航：系统分类固定 + 标签列表 */}
            <CategoryTree
              activeCategory={selectedCategory}
              onSelect={selectCategory}
              activeTags={selectedTags}
              onToggleTag={toggleTag}
            />

            <div className="pm-hairline" style={{ margin: "6px 8px" }} />

            <nav className="sidebar-nav-section">
              {BOTTOM_NAV.map((n) => (
                <NavButton
                  key={n.key}
                  def={n}
                  active={nav === n.key}
                  onClick={() => selectNav(n.key)}
                />
              ))}
            </nav>

            {/* 自定义类型管理入口 */}
            <div className="pm-hairline" style={{ margin: "6px 8px" }} />
            <div className="sidebar-nav-section">
              <button
                type="button"
                className="pm-nav-item"
                onClick={() => setView("types")}
                title="管理自定义密码类型"
              >
                <Layers />
                <span>自定义类型</span>
              </button>
            </div>
          </div>

          <div className="sidebar-footer">
            <div className="vault-file-row">
              <Lock size={14} color="var(--pm-ink-3)" />
              <span className="pm-text-xs pm-text-mono pm-text-ink-2">default.vault</span>
            </div>
            <div className="vault-sync-row">
              <Cloud size={12} color="var(--pm-ink-3)" />
              <span className="sync-dot" />
              <span className="pm-text-xs pm-text-ink-3">未配置同步</span>
            </div>
          </div>
        </aside>

        {/* ===== List pane ===== */}
        <section className="list-pane">
          <div className="list-header-row">
            <div className="list-title-group">
              <span className="list-title">
                {selectedTags.length > 0
                  ? selectedTags.map((t) => `#${t}`).join(" · ")
                  : selectedCategory
                    ? (categories.find((c) => c.id === selectedCategory)?.name ?? "分类")
                    : labelForNav(nav)}
              </span>
            </div>
            <div className="list-header-right">
              <span className="list-count-badge">{visibleItems.length}</span>
              <button
                type="button"
                className="pm-icon-btn pm-icon-btn-sm"
                title="排序"
                aria-label="排序"
              >
                <ArrowUpDown />
              </button>
            </div>
          </div>

          <div className="list-filter-bar">
            <div className="pm-segmented">
              <button
                type="button"
                className={filter === "all" ? "is-active" : ""}
                onClick={() => setFilter("all")}
              >
                全部
              </button>
              <button
                type="button"
                className={filter === "favorites" ? "is-active" : ""}
                onClick={() => setFilter("favorites")}
              >
                收藏
              </button>
              <button
                type="button"
                className={filter === "recent" ? "is-active" : ""}
                onClick={() => setFilter("recent")}
              >
                最近
              </button>
            </div>
          </div>

          <div
            className="list-items pm-scroll"
            ref={listRef}
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          >
            {total > 0 ? (
              <div style={{ height: total * ROW_HEIGHT, position: "relative" }}>
                {windowItems.map((item, i) => (
                  <div
                    key={item.id}
                    style={{
                      position: "absolute",
                      top: (start + i) * ROW_HEIGHT,
                      left: 0,
                      right: 0,
                      height: ROW_HEIGHT,
                    }}
                  >
                    <ItemListItem
                      item={item}
                      selected={item.id === selectedId}
                      onClick={() => select(item.id)}
                      onContextMenu={openContextMenu}
                      onDragStart={handleDragStart}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div className="list-empty">
                {searchQuery ? "未找到匹配的条目" : "暂无密码条目"}
              </div>
            )}
          </div>

          {/* 右键菜单：toggle 标签 */}
          {ctxMenu && (
            <div
              className="pm-context-backdrop"
              onClick={() => setCtxMenu(null)}
              onContextMenu={(e) => { e.preventDefault(); setCtxMenu(null); }}
            >
              <div
                className="pm-context-menu"
                style={{ left: ctxMenu.x, top: ctxMenu.y }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="pm-context-title">{ctxMenu.item.title}</div>
                <div className="pm-context-section">标签（点击添加/移除）</div>
                {allTags.length === 0 && (
                  <div className="pm-context-empty">暂无标签，编辑条目时可创建</div>
                )}
                {allTags.map((tag) => {
                  const has = (ctxMenu.item.tags ?? []).includes(tag);
                  const c = tagColor(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      className={`pm-context-item${has ? " is-checked" : ""}`}
                      onClick={() => handleToggleTag(tag)}
                    >
                      <span className="pm-context-check">{has ? "✓" : ""}</span>
                      <span
                        className="tag-chip is-colored"
                        style={{ color: c.fg, background: c.bg, borderColor: c.border }}
                      >
                        {tag}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* ===== Detail pane ===== */}
        {editing ? (
          <ItemEditor itemId={selectedId} />
        ) : (
          <ItemDetail itemId={selectedId} />
        )}
      </div>
    </div>
  );
}

function NavButton({
  def, active, onClick,
}: {
  def: NavDef;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`pm-nav-item${active ? " is-active" : ""}`}
      onClick={onClick}
    >
      {def.icon}
      <span>{def.label}</span>
    </button>
  );
}

function labelForNav(key: NavKey | null): string {
  const all = [...PRIMARY_NAV, ...BOTTOM_NAV];
  return all.find((n) => n.key === key)?.label ?? "所有条目";
}

/** 条目是否属于某分类。兼容旧数据：登录分类匹配 category_id 为空或 "login" 的条目 */
function itemInCategory(
  it: { category_id: string | null },
  categoryId: string,
): boolean {
  if (categoryId === "login") {
    return it.category_id === null || it.category_id === "login";
  }
  return it.category_id === categoryId;
}
