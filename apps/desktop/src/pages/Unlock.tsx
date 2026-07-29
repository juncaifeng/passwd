import { useState, useEffect, useMemo } from "react";
import { Eye, EyeOff, ShieldCheck, Lock, AlertTriangle } from "lucide-react";
import { useVault } from "../stores/vault";
import { Titlebar } from "../components/Titlebar";

type Mode = "password" | "mnemonic";

export function Unlock() {
  const unlock = useVault((s) => s.unlock);
  const unlockWithMnemonic = useVault((s) => s.unlockWithMnemonic);
  const lockoutStatus = useVault((s) => s.lockoutStatus);
  const lastUnlockError = useVault((s) => s.lastUnlockError);
  const refreshLockout = useVault((s) => s.refreshLockout);
  const [mode, setMode] = useState<Mode>("password");
  const [password, setPassword] = useState("");
  const [mnemonic, setMnemonic] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);

  // 倒计时：每秒刷新一次锁定状态
  const [remainingSecs, setRemainingSecs] = useState(0);
  useEffect(() => {
    if (!lockoutStatus?.locked) {
      setRemainingSecs(0);
      return;
    }
    // 立即计算一次
    setRemainingSecs(Math.ceil(lockoutStatus.remaining_ms / 1000));
    const timer = setInterval(async () => {
      await refreshLockout();
      // 注意：refreshLockout 完成后，lockoutStatus 会通过订阅更新，但 setInterval 闭包内拿不到新值
      // 所以此处直接重新计算（基于当前时间）
      const cur = useVault.getState().lockoutStatus;
      if (!cur?.locked) {
        setRemainingSecs(0);
        clearInterval(timer);
        return;
      }
      setRemainingSecs(Math.ceil(cur.remaining_ms / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [lockoutStatus?.locked, refreshLockout]);

  const isLocked = !!lockoutStatus?.locked && remainingSecs > 0;
  const remainingAttempts = lockoutStatus
    ? Math.max(0, lockoutStatus.threshold - lockoutStatus.failed_attempts)
    : 5;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLocked) return;
    setBusy(true);
    const ok = mode === "password"
      ? await unlock(password)
      : await unlockWithMnemonic(mnemonic.trim());
    if (!ok) {
      setBusy(false);
      // 不再硬编码错误文案，由 lastUnlockError 提供
    }
  };

  const canSubmit = useMemo(() => {
    if (isLocked || busy) return false;
    return mode === "password" ? password.length > 0 : mnemonic.trim().length > 0;
  }, [isLocked, busy, mode, password, mnemonic]);

  return (
    <div className="app-window">
      <Titlebar
        title="解锁 Passwd"
        variant="lock"
      />

      <div className="unlock-window" role="dialog" aria-label="解锁 Passwd" aria-modal="true">
        <div className="unlock-content pm-scroll">
          <div className="unlock-logo">
            <ShieldCheck />
          </div>

          <h1 className="unlock-heading">输入主密码</h1>
          <p className="unlock-subtitle">
            解锁本地密码库 <span className="vault-filename">default.vault</span>
          </p>

          {/* ===== 锁定提示横幅 ===== */}
          {isLocked && (
            <div className="lockout-banner">
              <Lock size={18} />
              <div className="lockout-banner-text">
                <div className="lockout-banner-title">
                  密码库已临时锁定
                </div>
                <div className="lockout-banner-desc">
                  连续输入错误次数过多，请等待
                  <span className="lockout-countdown">{formatCountdown(remainingSecs)}</span>
                  后再试（第 {lockoutStatus?.lockout_level} 次锁定，下次将锁定 {lockoutStatus?.next_lockout_secs} 秒）
                </div>
              </div>
            </div>
          )}

          {/* ===== 未锁定但有失败记录：提示剩余次数 ===== */}
          {!isLocked && lockoutStatus && lockoutStatus.failed_attempts > 0 && lockoutStatus.protection_enabled && (
            <div className="lockout-warn-banner">
              <AlertTriangle size={14} />
              <span>
                已失败 {lockoutStatus.failed_attempts} 次，剩余 {remainingAttempts} 次尝试机会，
                超过将临时锁定 {lockoutStatus.next_lockout_secs} 秒
              </span>
            </div>
          )}

          <div className="unlock-mode-tabs">
            <button
              type="button"
              className={mode === "password" ? "is-active" : ""}
              onClick={() => { setMode("password"); }}
              disabled={isLocked}
            >
              主密码
            </button>
            <button
              type="button"
              className={mode === "mnemonic" ? "is-active" : ""}
              onClick={() => { setMode("mnemonic"); }}
              disabled={isLocked}
            >
              恢复密钥
            </button>
          </div>

          <form className="unlock-form" onSubmit={handleSubmit} autoComplete="off">
            {mode === "password" ? (
              <div className="password-field">
                <input
                  type={showPassword ? "text" : "password"}
                  className="password-input"
                  placeholder="主密码"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  spellCheck={false}
                  autoFocus
                  disabled={isLocked}
                />
                <button
                  type="button"
                  className="password-toggle"
                  aria-label={showPassword ? "隐藏密码" : "显示密码"}
                  onClick={() => setShowPassword((v) => !v)}
                  disabled={isLocked}
                >
                  {showPassword ? <EyeOff /> : <Eye />}
                </button>
              </div>
            ) : (
              <textarea
                className="pm-input editor-textarea"
                placeholder="输入 24 词恢复密钥，以空格分隔..."
                value={mnemonic}
                onChange={(e) => setMnemonic(e.target.value)}
                rows={4}
                spellCheck={false}
                autoFocus
                style={{ height: "auto", fontFamily: "var(--pm-font-mono)" }}
                disabled={isLocked}
              />
            )}

            {mode === "password" && (
              <label className="remember-row">
                <input
                  type="checkbox"
                  className="remember-checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  disabled={isLocked}
                />
                <span className="remember-label">记住主密码（仅在钥匙串中）</span>
              </label>
            )}

            <button
              type="submit"
              className="unlock-btn"
              disabled={!canSubmit}
            >
              {isLocked
                ? `已锁定 · ${formatCountdown(remainingSecs)}`
                : busy
                  ? "解锁中…"
                  : "解锁"}
            </button>
          </form>

          {lastUnlockError && !isLocked && (
            <p className="unlock-error">{lastUnlockError}</p>
          )}

          <p className="unlock-hint">
            忘记主密码将无法恢复密码库数据
          </p>
        </div>
      </div>
    </div>
  );
}

function formatCountdown(secs: number): string {
  if (secs <= 0) return "0 秒";
  if (secs < 60) return `${secs} 秒`;
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m} 分 ${s.toString().padStart(2, "0")} 秒`;
}
