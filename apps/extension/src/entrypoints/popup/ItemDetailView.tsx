import { useState } from "react";
import { useSession } from "../../lib/session";

export function ItemDetailView() {
  const {
    selectedMatch,
    setView,
    fillCurrentTab,
    copyText,
  } = useSession();

  const [showPassword, setShowPassword] = useState(false);

  if (!selectedMatch) {
    setView("list");
    return null;
  }

  const m = selectedMatch;

  return (
    <div className="popup-detail">
      <div className="popup-detail-header">
        <button className="popup-back-btn" onClick={() => setView("list")}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <div className="popup-detail-title">{m.title}</div>
      </div>

      <div className="popup-detail-section">
        {m.username && (
          <div className="popup-field">
            <div className="popup-field-label">用户名</div>
            <div className="popup-field-value">
              <span className="popup-field-text">{m.username}</span>
              <button
                className="pm-btn pm-btn-ghost popup-field-action"
                onClick={() => copyText(m.username!, "用户名已复制")}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
                复制
              </button>
            </div>
          </div>
        )}

        {m.password !== null && (
          <div className="popup-field">
            <div className="popup-field-label">密码</div>
            <div className="popup-field-value">
              <span className="popup-field-text pm-mono">
                {showPassword ? m.password : "•".repeat(Math.min(20, (m.password ?? "").length))}
              </span>
              <div className="popup-field-actions">
                <button
                  className="pm-btn pm-btn-ghost popup-field-action"
                  onClick={() => setShowPassword((s) => !s)}
                  title={showPassword ? "隐藏" : "显示"}
                >
                  {showPassword ? (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                      <path d="M1 1l22 22" />
                    </svg>
                  ) : (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  )}
                </button>
                <button
                  className="pm-btn pm-btn-ghost popup-field-action"
                  onClick={() => copyText(m.password!, "密码已复制")}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                  复制
                </button>
              </div>
            </div>
          </div>
        )}

        {m.totp_available && (
          <div className="popup-field">
            <div className="popup-field-label">TOTP</div>
            <div className="popup-field-value">
              <span className="popup-field-text pm-mono">123 456</span>
              <button className="pm-btn pm-btn-ghost popup-field-action">
                复制
              </button>
            </div>
          </div>
        )}

        {m.password === null && (
          <div className="popup-detail-hint">
            此条目未含明文密码。请在桌面端查看详情。
          </div>
        )}
      </div>

      <div className="popup-detail-actions">
        {m.password !== null && (
          <button
            className="pm-btn pm-btn-primary pm-btn-block"
            onClick={() => fillCurrentTab(m)}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12h14M12 5l7 7-7 7" />
            </svg>
            自动填充并提交
          </button>
        )}
        <button
          className="pm-btn pm-btn-secondary pm-btn-block"
          onClick={() => setView("list")}
        >
          返回列表
        </button>
      </div>
    </div>
  );
}
