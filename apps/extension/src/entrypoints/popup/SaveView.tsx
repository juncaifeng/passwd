import { useState } from "react";
import { useSession } from "../../lib/session";
import { generatePassword, passwordStrength } from "../../lib/password-gen";

export function SaveView() {
  const { setView, savePassword, currentTabUrl, currentTabTitle } = useSession();
  const [title, setTitle] = useState(() => {
    if (currentTabTitle) return currentTabTitle;
    if (currentTabUrl) {
      try {
        return new URL(currentTabUrl).hostname;
      } catch {
        return "";
      }
    }
    return "";
  });
  const [url, setUrl] = useState(currentTabUrl ?? "");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [notes, setNotes] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);

  const onGenerate = () => {
    setPassword(generatePassword());
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title || !password || busy) return;
    setBusy(true);
    const id = await savePassword({
      title,
      url: url || undefined,
      username: username || undefined,
      password,
      notes: notes || undefined,
    });
    setBusy(false);
    if (id) {
      setView("list");
    }
  };

  const strength = passwordStrength(password);

  return (
    <form className="popup-save" onSubmit={onSubmit}>
      <div className="popup-detail-header">
        <button type="button" className="popup-back-btn" onClick={() => setView("list")}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <div className="popup-detail-title">新建条目</div>
      </div>

      <div className="popup-save-body">
        <div className="popup-form-row">
          <label className="popup-form-label">标题 *</label>
          <input
            type="text"
            className="pm-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如 GitHub"
            required
            autoFocus
          />
        </div>

        <div className="popup-form-row">
          <label className="popup-form-label">网址</label>
          <input
            type="text"
            className="pm-input"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://github.com"
          />
        </div>

        <div className="popup-form-row">
          <label className="popup-form-label">用户名</label>
          <input
            type="text"
            className="pm-input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="user@example.com"
          />
        </div>

        <div className="popup-form-row">
          <label className="popup-form-label">密码 *</label>
          <div className="pm-password-wrap">
            <input
              type={showPw ? "text" : "password"}
              className="pm-input pm-mono"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
              style={{ paddingRight: 56 }}
            />
            <button
              type="button"
              className="pm-eye-btn"
              onClick={() => setShowPw((s) => !s)}
              tabIndex={-1}
            >
              {showPw ? (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                  <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                  <path d="M1 1l22 22" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>
            <button
              type="button"
              className="pm-gen-btn"
              onClick={onGenerate}
              title="生成密码"
              tabIndex={-1}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="16 3 21 3 21 8" />
                <line x1="4" y1="20" x2="21" y2="3" />
                <polyline points="21 16 21 21 16 21" />
                <line x1="15" y1="15" x2="21" y2="21" />
                <line x1="4" y1="4" x2="9" y2="9" />
              </svg>
            </button>
          </div>
          {password && (
            <div className="popup-save-strength">
              <div
                className="popup-gen-strength-bar"
                style={{
                  width: `${(strength.score / 4) * 100}%`,
                  background: strength.color,
                  marginTop: 4,
                }}
              />
            </div>
          )}
        </div>

        <div className="popup-form-row">
          <label className="popup-form-label">备注</label>
          <textarea
            className="pm-input popup-textarea"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="可选"
            rows={3}
          />
        </div>
      </div>

      <div className="popup-save-actions">
        <button
          type="button"
          className="pm-btn pm-btn-ghost"
          onClick={() => setView("list")}
          disabled={busy}
        >
          取消
        </button>
        <button
          type="submit"
          className="pm-btn pm-btn-primary pm-btn-block"
          disabled={!title || !password || busy}
        >
          {busy ? "保存中…" : "保存"}
        </button>
      </div>
    </form>
  );
}
