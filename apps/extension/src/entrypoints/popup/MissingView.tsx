import { useSession } from "../../lib/session";

export function MissingView() {
  const { lastError, setView } = useSession();
  return (
    <div className="popup-missing">
      <div className="popup-missing-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
      </div>
      <div className="popup-missing-title">桌面端未运行</div>
      <div className="popup-missing-desc">
        请启动 Passwd 桌面端应用以启用浏览器插件功能。
        插件需要通过 Native Messaging 与桌面端通信。
        {lastError && (
          <div style={{ marginTop: 8, color: "var(--pm-state-error)" }}>
            {lastError}
          </div>
        )}
      </div>
      <button
        className="pm-btn pm-btn-secondary pm-btn-block"
        onClick={() => window.location.reload()}
      >
        重试连接
      </button>
      <button
        className="pm-btn pm-btn-ghost pm-btn-block"
        onClick={() => setView("generator")}
        style={{ marginTop: 8 }}
      >
        使用本地密码生成器
      </button>
    </div>
  );
}
