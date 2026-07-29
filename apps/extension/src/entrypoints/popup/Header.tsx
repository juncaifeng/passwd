import { useSession } from "../../lib/session";

export function Header() {
  const {
    desktopState,
    desktopVersion,
    unlocked,
    setView,
    lock,
    currentTabUrl,
  } = useSession();

  let statusClass = "";
  let statusText = "";
  if (desktopState === "missing") {
    statusClass = "is-missing";
    statusText = "未连接";
  } else if (unlocked) {
    statusClass = "";
    statusText = "已解锁";
  } else {
    statusClass = "is-locked";
    statusText = "已锁定";
  }

  // 显示当前 tab 的 host
  let host = "";
  if (currentTabUrl) {
    try {
      host = new URL(currentTabUrl).hostname;
    } catch {
      host = "";
    }
  }

  return (
    <div className="popup-header">
      <div className="popup-header-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="11" width="18" height="11" rx="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
      </div>
      <div>
        <div className="popup-header-title">Passwd</div>
        {host ? (
          <div className="popup-header-subtitle">{host}</div>
        ) : (
          <div className="popup-header-subtitle">
            {desktopVersion ? `v${desktopVersion}` : "本地密码管理器"}
          </div>
        )}
      </div>
      <div className={`popup-header-status ${statusClass}`}>
        <span className="status-dot" />
        {statusText}
      </div>
      {unlocked && (
        <button
          className="popup-header-btn"
          title="锁定"
          onClick={lock}
          style={{
            marginLeft: 4,
            width: 26,
            height: 26,
            border: "none",
            background: "transparent",
            color: "var(--pm-ink-3)",
            cursor: "default",
            borderRadius: "var(--pm-r-xs)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
          onMouseEnter={(e) => (e.currentTarget.style.background = "var(--pm-surface-2)")}
          onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="11" width="18" height="11" rx="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
        </button>
      )}
    </div>
  );
}
