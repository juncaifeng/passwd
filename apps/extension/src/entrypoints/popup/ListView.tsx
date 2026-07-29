import { useState, useMemo } from "react";
import { useSession } from "../../lib/session";
import type { PasswordMatch, ItemSummary } from "../../lib/messaging";

export function ListView() {
  const {
    summaries,
    matches,
    currentTabUrl,
    selectMatch,
    setView,
    refreshMatches,
    copyText,
  } = useSession();
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    if (!query) return summaries;
    const q = query.toLowerCase();
    return summaries.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        (s.url ?? "").toLowerCase().includes(q) ||
        (s.username ?? "").toLowerCase().includes(q),
    );
  }, [summaries, query]);

  // 按当前 tab URL 找出最匹配的密码（用于"自动填充"按钮）
  const bestMatch = useMemo(() => {
    if (matches.length === 0) return null;
    return matches[0];
  }, [matches]);

  return (
    <>
      <div className="popup-search">
        <svg className="popup-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
        <input
          type="text"
          className="pm-input popup-search-input"
          placeholder="搜索条目…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus
        />
        {query && (
          <button
            className="popup-search-clear"
            onClick={() => setQuery("")}
            title="清除"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        )}
      </div>

      {bestMatch && !query && (
        <div className="popup-current-site">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 12l2 2 4-4" />
            <circle cx="12" cy="12" r="10" />
          </svg>
          为当前网站找到 {matches.length} 个匹配
        </div>
      )}

      {bestMatch && !query && (
        <div className="popup-quick-fill">
          <div className="popup-quick-fill-info">
            <div className="popup-quick-fill-title">{bestMatch.title}</div>
            <div className="popup-quick-fill-sub">{bestMatch.username}</div>
          </div>
          <button
            className="pm-btn pm-btn-primary"
            onClick={() => selectMatch(bestMatch)}
            style={{ height: 28, padding: "0 10px", fontSize: 11 }}
          >
            自动填充
          </button>
        </div>
      )}

      <div className="popup-list">
        {filtered.length === 0 ? (
          <div className="popup-empty">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="11" width="18" height="11" rx="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
            <div>{query ? "没有匹配的条目" : "密码库为空"}</div>
            {!query && (
              <button
                className="pm-btn pm-btn-secondary"
                style={{ marginTop: 8 }}
                onClick={() => setView("save")}
              >
                添加第一个密码
              </button>
            )}
          </div>
        ) : (
          filtered.map((item) => (
            <ItemRow
              key={item.id}
              summary={item}
              onClick={() => {
                // 从 matches 中找对应明文，否则只显示摘要
                const match = matches.find((m) => m.id === item.id);
                if (match) {
                  selectMatch(match);
                } else {
                  // 没有明文密码的条目，构造一个只读的 PasswordMatch
                  selectMatch({
                    id: item.id,
                    title: item.title,
                    username: item.username,
                    password: null,
                    totp_available: false,
                  });
                }
              }}
              onCopyUser={(e) => {
                e.stopPropagation();
                if (item.username) copyText(item.username, "用户名已复制");
              }}
            />
          ))
        )}
      </div>

      <div className="popup-list-actions">
        <button className="pm-btn pm-btn-ghost" onClick={() => setView("save")}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          新建
        </button>
        <button className="pm-btn pm-btn-ghost" onClick={() => setView("generator")}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="16 3 21 3 21 8" />
            <line x1="4" y1="20" x2="21" y2="3" />
            <polyline points="21 16 21 21 16 21" />
            <line x1="15" y1="15" x2="21" y2="21" />
            <line x1="4" y1="4" x2="9" y2="9" />
          </svg>
          生成密码
        </button>
        <button className="pm-btn pm-btn-ghost" onClick={() => refreshMatches()}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="23 4 23 10 17 10" />
            <polyline points="1 20 1 14 7 14" />
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
          </svg>
          刷新
        </button>
        <button
          className="pm-btn pm-btn-ghost"
          onClick={() => setView("settings")}
          style={{ marginLeft: "auto" }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          设置
        </button>
      </div>
    </>
  );
}

function ItemRow({
  summary,
  onClick,
  onCopyUser,
}: {
  summary: ItemSummary;
  onClick: () => void;
  onCopyUser: (e: React.MouseEvent) => void;
}) {
  const initial = (summary.title || "?").charAt(0).toUpperCase();
  return (
    <div className="popup-item" onClick={onClick}>
      <div className="popup-item-icon">{initial}</div>
      <div className="popup-item-text">
        <div className="popup-item-title">{summary.title}</div>
        <div className="popup-item-sub">
          {summary.username || "（无用户名）"}
        </div>
      </div>
      <div className="popup-item-actions">
        {summary.username && (
          <button
            className="popup-item-action"
            title="复制用户名"
            onClick={onCopyUser}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
          </button>
        )}
        <button className="popup-item-action" title="查看详情">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </div>
    </div>
  );
}
