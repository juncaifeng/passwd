import { useState } from "react";
import { useSession } from "../../lib/session";

export function UnlockView() {
  const { unlock, busy, lastError, desktopVersion } = useSession();
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || busy) return;
    const ok = await unlock(password);
    if (!ok) {
      setPassword("");
    }
  };

  return (
    <form className="popup-unlock" onSubmit={onSubmit}>
      <div className="popup-unlock-title">解锁 Passwd</div>
      <div className="popup-unlock-hint">
        请输入主密码以解锁密码库
        {desktopVersion && (
          <div style={{ marginTop: 4 }}>桌面端 v{desktopVersion}</div>
        )}
      </div>

      <div className="pm-password-wrap">
        <input
          type={show ? "text" : "password"}
          className="pm-input"
          placeholder="主密码"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoFocus
          disabled={busy}
          style={{ paddingRight: 32 }}
        />
        <button
          type="button"
          className="pm-eye-btn"
          onClick={() => setShow((s) => !s)}
          tabIndex={-1}
        >
          {show ? (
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
      </div>

      {lastError && <div className="popup-error">{lastError}</div>}

      <button
        type="submit"
        className="pm-btn pm-btn-primary pm-btn-block"
        disabled={!password || busy}
      >
        {busy ? "解锁中…" : "解锁"}
      </button>

      <div className="popup-unlock-hint">
        忘记主密码？请在桌面端使用恢复密钥解锁
      </div>
    </form>
  );
}
