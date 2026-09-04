import { useState } from "react";
import { ShieldCheck, Eye, EyeOff, CloudDownload, ArrowLeft, Info, CheckCircle2 } from "lucide-react";
import { useVault } from "../stores/vault";
import { Titlebar } from "../components/Titlebar";
import { api, type SyncConfigInput } from "../lib/tauri";

type Provider = "jianguo" | "gitee";

export function RestoreFromCloud() {
  const gotoSetup = useVault((s) => s.gotoSetup);
  const restoreFromCloud = useVault((s) => s.restoreFromCloud);

  const [provider, setProvider] = useState<Provider>("jianguo");
  const [showAppPwd, setShowAppPwd] = useState(false);
  const [showMasterPwd, setShowMasterPwd] = useState(false);
  const [showToken, setShowToken] = useState(false);

  // 主密码（与云端一致）
  const [masterPassword, setMasterPassword] = useState("");

  // 坚果云配置
  const [jianguo, setJianguo] = useState({
    username: "",
    password: "",
    base_dir: "passwd-sync",
  });

  // Gitee 配置
  const [gitee, setGitee] = useState({
    access_token: "",
    owner: "",
    repo: "",
    branch: "main",
    sub_dir: "passwd-sync",
  });

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState<{ itemsRestored: number } | null>(null);

  const buildConfig = (): SyncConfigInput | null => {
    if (provider === "jianguo") {
      if (!jianguo.username.trim() || !jianguo.password) {
        setError("请填写坚果云账号和应用密码");
        return null;
      }
      return { provider: "jianguo", ...jianguo };
    } else {
      if (!gitee.access_token || !gitee.owner.trim() || !gitee.repo.trim()) {
        setError("请填写 Gitee 令牌、所有者和仓库名");
        return null;
      }
      return { provider: "gitee", ...gitee };
    }
  };

  const handleTest = async () => {
    setError("");
    const config = buildConfig();
    if (!config) return;
    setBusy(true);
    try {
      const r = await api.testSyncConnection(config);
      if (r.success) {
        setError("");
        // 用一个临时变量提示测试成功
        setSuccess({ itemsRestored: -1 }); // -1 表示测试成功（特殊标记）
        setTimeout(() => setSuccess(null), 2000);
      } else {
        setError(r.error || "连接失败");
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (masterPassword.length < 8) {
      setError("主密码至少 8 位");
      return;
    }
    const config = buildConfig();
    if (!config) return;
    setBusy(true);
    try {
      const r = await restoreFromCloud(masterPassword, config);
      if (r.success) {
        setSuccess({ itemsRestored: r.itemsRestored ?? 0 });
        // 恢复成功后 store 已切换到 unlocked phase，页面会自动跳转
      } else {
        setError(r.error || "恢复失败");
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  // 恢复成功提示（短暂展示后 store phase 变化会切走）
  if (success && success.itemsRestored >= 0) {
    return (
      <div className="app-window">
        <Titlebar title="恢复完成" variant="lock" />
        <div className="unlock-window" role="dialog" aria-modal="true">
          <div className="unlock-content" style={{ textAlign: "center", paddingTop: 48 }}>
            <CheckCircle2 size={48} color="var(--pm-success, #16a34a)" />
            <h2 className="setup-heading" style={{ marginTop: 16 }}>恢复成功</h2>
            <p className="setup-text">
              已从云端恢复 {success.itemsRestored} 条密码记录，正在进入应用…
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-window">
      <Titlebar title="从云端恢复" variant="lock" />
      <div className="unlock-window" role="dialog" aria-modal="true">
        <div className="unlock-content pm-scroll">
          <div className="unlock-logo">
            <CloudDownload />
          </div>

          <h1 className="unlock-heading">从云端恢复密码库</h1>
          <p className="unlock-subtitle">
            输入与云端一致的主密码，从坚果云/Gitee 拉取已加密的密码库
          </p>

          <div className="info-tip" style={{ marginBottom: 16 }}>
            <Info className="tip-icon" size={14} />
            <div className="tip-body">
              主密码必须与设置密码库时的一致，用于解密云端数据。
              若忘记主密码，可使用 24 词恢复助记词在原设备解锁后重新同步。
            </div>
          </div>

          <form className="unlock-form" onSubmit={handleRestore} autoComplete="off">
            {/* 主密码 */}
            <div className="form-row" style={{ marginBottom: 12 }}>
              <label className="form-label">主密码</label>
              <div className="pm-input-password-wrap">
                <input
                  type={showMasterPwd ? "text" : "password"}
                  className="pm-input"
                  placeholder="与云端一致的主密码"
                  value={masterPassword}
                  onChange={(e) => setMasterPassword(e.target.value)}
                  autoComplete="current-password"
                  spellCheck={false}
                  autoFocus
                  disabled={busy}
                />
                <button
                  type="button"
                  className="pm-eye-btn"
                  aria-label={showMasterPwd ? "隐藏密码" : "显示密码"}
                  onClick={() => setShowMasterPwd((v) => !v)}
                >
                  {showMasterPwd ? <EyeOff /> : <Eye />}
                </button>
              </div>
            </div>

            {/* 云端提供商选择 */}
            <div className="pm-segmented" style={{ marginBottom: 12 }}>
              <button
                type="button"
                className={provider === "jianguo" ? "is-active" : ""}
                onClick={() => setProvider("jianguo")}
                disabled={busy}
              >
                坚果云 WebDAV
              </button>
              <button
                type="button"
                className={provider === "gitee" ? "is-active" : ""}
                onClick={() => setProvider("gitee")}
                disabled={busy}
              >
                Gitee Git
              </button>
            </div>

            {/* 坚果云表单 */}
            {provider === "jianguo" ? (
              <>
                <div className="form-row" style={{ marginBottom: 12 }}>
                  <label className="form-label">坚果云账号</label>
                  <input
                    type="email"
                    className="pm-input"
                    placeholder="your-email@example.com"
                    value={jianguo.username}
                    onChange={(e) => setJianguo({ ...jianguo, username: e.target.value })}
                    spellCheck={false}
                    disabled={busy}
                  />
                </div>
                <div className="form-row" style={{ marginBottom: 12 }}>
                  <label className="form-label">应用密码</label>
                  <div className="pm-input-password-wrap">
                    <input
                      type={showAppPwd ? "text" : "password"}
                      className="pm-input"
                      placeholder="应用专用密码（非登录密码）"
                      value={jianguo.password}
                      onChange={(e) => setJianguo({ ...jianguo, password: e.target.value })}
                      spellCheck={false}
                      disabled={busy}
                    />
                    <button
                      type="button"
                      className="pm-eye-btn"
                      aria-label={showAppPwd ? "隐藏密码" : "显示密码"}
                      onClick={() => setShowAppPwd((v) => !v)}
                    >
                      {showAppPwd ? <EyeOff /> : <Eye />}
                    </button>
                  </div>
                </div>
                <div className="form-row" style={{ marginBottom: 12 }}>
                  <label className="form-label">远程目录</label>
                  <input
                    type="text"
                    className="pm-input pm-text-mono"
                    value={jianguo.base_dir}
                    onChange={(e) => setJianguo({ ...jianguo, base_dir: e.target.value })}
                    spellCheck={false}
                    disabled={busy}
                  />
                </div>
              </>
            ) : (
              <>
                <div className="form-row" style={{ marginBottom: 12 }}>
                  <label className="form-label">所有者</label>
                  <input
                    type="text"
                    className="pm-input"
                    placeholder="Gitee 用户名 / 组织名"
                    value={gitee.owner}
                    onChange={(e) => setGitee({ ...gitee, owner: e.target.value })}
                    spellCheck={false}
                    disabled={busy}
                  />
                </div>
                <div className="form-row" style={{ marginBottom: 12 }}>
                  <label className="form-label">仓库名</label>
                  <input
                    type="text"
                    className="pm-input pm-text-mono"
                    placeholder="passwd-sync"
                    value={gitee.repo}
                    onChange={(e) => setGitee({ ...gitee, repo: e.target.value })}
                    spellCheck={false}
                    disabled={busy}
                  />
                </div>
                <div className="form-row" style={{ marginBottom: 12 }}>
                  <label className="form-label">私人令牌</label>
                  <div className="pm-input-password-wrap">
                    <input
                      type={showToken ? "text" : "password"}
                      className="pm-input"
                      placeholder="Gitee 私人令牌"
                      value={gitee.access_token}
                      onChange={(e) => setGitee({ ...gitee, access_token: e.target.value })}
                      spellCheck={false}
                      disabled={busy}
                    />
                    <button
                      type="button"
                      className="pm-eye-btn"
                      aria-label={showToken ? "隐藏令牌" : "显示令牌"}
                      onClick={() => setShowToken((v) => !v)}
                    >
                      {showToken ? <EyeOff /> : <Eye />}
                    </button>
                  </div>
                </div>
              </>
            )}

            {error && <p className="unlock-error">{error}</p>}

            <div className="setup-actions" style={{ marginTop: 8 }}>
              <button
                type="button"
                className="pm-btn pm-btn-ghost"
                onClick={handleTest}
                disabled={busy}
              >
                {busy ? "测试中…" : "测试连接"}
              </button>
              <button
                type="submit"
                className="pm-btn pm-btn-primary"
                disabled={busy || masterPassword.length < 8}
              >
                {busy ? "恢复中…" : "开始恢复"}
              </button>
            </div>
          </form>

          <button
            type="button"
            className="pm-btn pm-btn-ghost setup-back-btn"
            onClick={gotoSetup}
            disabled={busy}
          >
            <ArrowLeft size={14} />
            <span>返回创建密码库</span>
          </button>
        </div>
      </div>
    </div>
  );
}
