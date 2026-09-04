import { useState } from "react";
import { ShieldCheck, Eye, EyeOff, Copy, Check, CloudDownload } from "lucide-react";
import { useVault } from "../stores/vault";
import { Titlebar } from "../components/Titlebar";

export function Setup() {
  const createVault = useVault((s) => s.createVault);
  const gotoRestore = useVault((s) => s.gotoRestore);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [mnemonic, setMnemonic] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("主密码至少 8 位");
      return;
    }
    if (password !== confirm) {
      setError("两次输入不一致");
      return;
    }
    setBusy(true);
    const m = await createVault(password);
    setBusy(false);
    if (m) {
      setMnemonic(m);
    } else {
      setError("创建失败");
    }
  };

  const handleCopy = () => {
    if (!mnemonic) return;
    navigator.clipboard?.writeText(mnemonic);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleDone = () => {
    // Re-init to flip into unlock phase; user will unlock with new password
    window.location.reload();
  };

  if (mnemonic) {
    const words = mnemonic.split(/\s+/).filter(Boolean);
    return (
      <div className="app-window">
        <Titlebar title="创建密码库" variant="lock" />
        <div className="setup-window" role="dialog" aria-modal="true">
          <div className="setup-content">
            <div className="unlock-logo" style={{ marginBottom: 0 }}>
              <ShieldCheck />
            </div>
            <h2 className="setup-heading">保存恢复密钥</h2>
            <p className="setup-text">
              这是你的 24 词恢复密钥。忘记主密码时可用它解锁。请离线保存，不会再次显示。
            </p>

            <div className="mnemonic-grid">
              {words.map((w, i) => (
                <div key={i} className="mnemonic-cell">
                  <span className="mnemonic-index">{String(i + 1).padStart(2, "0")}</span>
                  <span>{w}</span>
                </div>
              ))}
            </div>

            <div className="setup-actions">
              <button
                type="button"
                className="pm-btn pm-btn-secondary"
                onClick={handleCopy}
              >
                {copied ? <Check /> : <Copy />}
                <span>{copied ? "已复制" : "复制全部"}</span>
              </button>
              <button
                type="button"
                className="pm-btn pm-btn-primary"
                onClick={handleDone}
              >
                我已保存，进入应用
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const canSubmit = password.length >= 8 && password === confirm && !busy;

  return (
    <div className="app-window">
      <Titlebar title="创建密码库" variant="lock" />

      <div className="unlock-window" role="dialog" aria-modal="true">
        <div className="unlock-content pm-scroll">
          <div className="unlock-logo">
            <ShieldCheck />
          </div>

          <h1 className="unlock-heading">创建密码库</h1>
          <p className="unlock-subtitle">
            设置主密码，用于加密你的所有密码数据
          </p>

          <form className="unlock-form" onSubmit={handleCreate} autoComplete="off">
            <div className="password-field">
              <input
                type={showPassword ? "text" : "password"}
                className="password-input"
                placeholder="主密码（至少 8 位）"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                spellCheck={false}
                autoFocus
              />
              <button
                type="button"
                className="password-toggle"
                aria-label={showPassword ? "隐藏密码" : "显示密码"}
                onClick={() => setShowPassword((v) => !v)}
              >
                {showPassword ? <EyeOff /> : <Eye />}
              </button>
            </div>

            <div className="password-field" style={{ marginTop: 12 }}>
              <input
                type={showPassword ? "text" : "password"}
                className="password-input"
                placeholder="确认主密码"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
                spellCheck={false}
              />
            </div>

            {error && <p className="unlock-error">{error}</p>}

            <button
              type="submit"
              className="unlock-btn"
              disabled={!canSubmit}
            >
              {busy ? "创建中…" : "创建密码库"}
            </button>
          </form>

          <p className="unlock-hint">
            主密码无法找回，请同时妥善保管恢复密钥
          </p>

          <div className="setup-restore-entry">
            <div className="setup-restore-divider">
              <span>或</span>
            </div>
            <button
              type="button"
              className="pm-btn pm-btn-secondary setup-restore-btn"
              onClick={gotoRestore}
            >
              <CloudDownload size={16} />
              <span>从云端恢复密码库</span>
            </button>
            <p className="setup-restore-hint">
              已在其他设备设置过？用相同主密码从坚果云/Gitee 拉取已有数据
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
