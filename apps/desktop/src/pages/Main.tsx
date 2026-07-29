import { useState } from "react";
import {
  House, Star, Clock, KeyRound, LogIn, CreditCard,
  UserRound, FileText, Paperclip, Tag, Trash2,
  Plus, ArrowUpDown, Lock, Cloud, Bot,
} from "lucide-react";
import { useVault } from "../stores/vault";
import { Titlebar } from "../components/Titlebar";
import { ItemListItem } from "../components/ItemListItem";
import { ItemDetail, ItemEditor } from "../components/ItemEditor";

type NavKey =
  | "all" | "favorites" | "recent" | "generator"
  | "login" | "card" | "identity" | "note" | "attachment"
  | "api_token"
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

const CATEGORY_NAV: NavDef[] = [
  { key: "login", label: "登录", icon: <LogIn /> },
  { key: "api_token", label: "API Token", icon: <Bot /> },
  { key: "card", label: "信用卡", icon: <CreditCard /> },
  { key: "identity", label: "身份信息", icon: <UserRound /> },
  { key: "note", label: "安全笔记", icon: <FileText /> },
  { key: "attachment", label: "附件", icon: <Paperclip /> },
];

const BOTTOM_NAV: NavDef[] = [
  { key: "tags", label: "标签", icon: <Tag /> },
  { key: "trash", label: "回收站", icon: <Trash2 /> },
];

type FilterKey = "all" | "favorites" | "recent";

export function Main() {
  const items = useVault((s) => s.items);
  const searchQuery = useVault((s) => s.searchQuery);
  const search = useVault((s) => s.search);
  const selectedId = useVault((s) => s.selectedId);
  const editing = useVault((s) => s.editing);
  const select = useVault((s) => s.select);
  const startEdit = useVault((s) => s.startEdit);
  const lock = useVault((s) => s.lock);
  const setView = useVault((s) => s.setView);

  const [nav, setNav] = useState<NavKey>("all");
  const [filter, setFilter] = useState<FilterKey>("all");

  const visibleItems = items.filter((it) => {
    if (nav === "favorites" || filter === "favorites") {
      if (!it.favorite) return false;
    }
    // 分类过滤：login 显示非 api_token，api_token 仅显示 api_token
    if (nav === "login") {
      if (it.category_id === "api_token") return false;
    }
    if (nav === "api_token") {
      if (it.category_id !== "api_token") return false;
    }
    return true;
  });

  const handleNew = () => {
    startEdit(null);
  };

  const handleSync = () => {
    // TODO: trigger sync engine (Phase 2)
  };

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
                  onClick={() => setNav(n.key)}
                />
              ))}
            </nav>

            <div className="pm-hairline" style={{ margin: "6px 8px" }} />

            <nav className="sidebar-nav-section">
              {CATEGORY_NAV.map((n) => (
                <NavButton
                  key={n.key}
                  def={n}
                  active={nav === n.key}
                  onClick={() => setNav(n.key)}
                />
              ))}
            </nav>

            <div className="pm-hairline" style={{ margin: "6px 8px" }} />

            <nav className="sidebar-nav-section">
              {BOTTOM_NAV.map((n) => (
                <NavButton
                  key={n.key}
                  def={n}
                  active={nav === n.key}
                  onClick={() => setNav(n.key)}
                />
              ))}
            </nav>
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
              <span className="list-title">{labelForNav(nav)}</span>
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

          <div className="list-items pm-scroll">
            {visibleItems.map((item) => (
              <ItemListItem
                key={item.id}
                item={item}
                selected={item.id === selectedId}
                onClick={() => select(item.id)}
              />
            ))}
            {visibleItems.length === 0 && (
              <div className="list-empty">
                {searchQuery ? "未找到匹配的条目" : "暂无密码条目"}
              </div>
            )}
          </div>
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

function labelForNav(key: NavKey): string {
  const all = [...PRIMARY_NAV, ...CATEGORY_NAV, ...BOTTOM_NAV];
  return all.find((n) => n.key === key)?.label ?? "所有条目";
}
