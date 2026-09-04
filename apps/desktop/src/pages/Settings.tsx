import { useEffect, useState, useCallback } from "react";
import {
  Settings2, ShieldCheck, RefreshCw, Globe, Info,
  Eye, EyeOff, CircleCheck, CircleAlert, CircleDashed,
  Trash2, Save, Plug, Clock, Activity, KeyRound, AlertTriangle,
} from "lucide-react";
import { useVault } from "../stores/vault";
import { Titlebar } from "../components/Titlebar";
import {
  api,
  type SyncConfigInput, type SyncStatus,
  type NativeMessagingHostInfo, type DiagnosticsInfo,
  type CloseBehavior, type CloseMode,
} from "../lib/tauri";

type Section = "general" | "security" | "sync" | "extension" | "about";
type SyncProvider = "jianguo" | "gitee";

interface NavDef {
  key: Section;
  label: string;
  icon: React.ReactNode;
}

const NAV: NavDef[] = [
  { key: "general", label: "通用", icon: <Settings2 /> },
  { key: "security", label: "安全", icon: <ShieldCheck /> },
  { key: "sync", label: "同步", icon: <RefreshCw /> },
  { key: "extension", label: "浏览器扩展", icon: <Globe /> },
  { key: "about", label: "关于", icon: <Info /> },
];

interface BannerMsg {
  type: "success" | "error" | "info";
  text: string;
}

function formatTime(ms: number | null): string {
  if (!ms || ms <= 0) return "从未同步";
  const date = new Date(ms);
  const now = Date.now();
  const diff = now - ms;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return date.toLocaleString("zh-CN", { hour12: false });
}

export function Settings() {
  const setView = useVault((s) => s.setView);
  const [section, setSection] = useState<Section>("sync");

  const handleBack = () => setView("main");

  return (
    <div className="app-window">
      <Titlebar title="设置" variant="settings" onBack={handleBack} />

      <div className="app-body">
        <nav className="settings-nav">
          {NAV.map((n) => (
            <button
              key={n.key}
              type="button"
              className={`pm-nav-item${section === n.key ? " is-active" : ""}`}
              onClick={() => setSection(n.key)}
            >
              {n.icon}
              <span>{n.label}</span>
            </button>
          ))}
        </nav>

        <main className="settings-content pm-scroll">
          <div className="settings-content-inner">
            {section === "sync" && <SyncSection />}
            {section === "general" && <GeneralSection />}
            {section === "security" && <SecuritySection />}
            {section === "extension" && <ExtensionSection />}
            {section === "about" && <AboutSection />}
          </div>
        </main>
      </div>
    </div>
  );
}

// ===== 同步 Section =====

function SyncSection() {
  const [provider, setProvider] = useState<SyncProvider>("jianguo");
  const [showAppPwd, setShowAppPwd] = useState(false);
  const [showToken, setShowToken] = useState(false);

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

  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [banner, setBanner] = useState<BannerMsg | null>(null);
  const [busy, setBusy] = useState<"test" | "save" | "sync" | "clear" | null>(null);

  const buildConfig = useCallback((): SyncConfigInput | null => {
    if (provider === "jianguo") {
      if (!jianguo.username.trim() || !jianguo.password) {
        setBanner({ type: "error", text: "请填写坚果云账号和应用密码" });
        return null;
      }
      return { provider: "jianguo", ...jianguo };
    } else {
      if (!gitee.access_token || !gitee.owner.trim() || !gitee.repo.trim()) {
        setBanner({ type: "error", text: "请填写 Gitee 令牌、所有者和仓库名" });
        return null;
      }
      return { provider: "gitee", ...gitee };
    }
  }, [provider, jianguo, gitee]);

  const refreshStatus = useCallback(async () => {
    try {
      const s = await api.getSyncStatus();
      setStatus(s);
    } catch (e) {
      console.warn("getSyncStatus failed:", e);
    }
  }, []);

  // 加载已保存配置
  useEffect(() => {
    (async () => {
      try {
        const stored = await api.getSyncConfig();
        if (stored && stored.config) {
          const c = stored.config;
          if (c.provider === "jianguo") {
            setProvider("jianguo");
            setJianguo({
              username: c.username ?? "",
              password: c.password ?? "",
              base_dir: c.base_dir ?? "passwd-sync",
            });
          } else if (c.provider === "gitee") {
            setProvider("gitee");
            setGitee({
              access_token: c.access_token ?? "",
              owner: c.owner ?? "",
              repo: c.repo ?? "",
              branch: c.branch ?? "main",
              sub_dir: c.sub_dir ?? "passwd-sync",
            });
          }
        }
      } catch (e) {
        // 非 Tauri 环境（如预览）invoke 会失败，静默忽略
        console.warn("getSyncConfig failed:", e);
      }
      refreshStatus();
    })();
  }, [refreshStatus]);

  const handleTest = async () => {
    const config = buildConfig();
    if (!config) return;
    setBanner(null);
    setBusy("test");
    try {
      const r = await api.testSyncConnection(config);
      if (r.success) {
        setBanner({ type: "success", text: "连接测试成功，凭据有效" });
      } else {
        setBanner({ type: "error", text: r.error ?? "连接测试失败" });
      }
    } catch (e: any) {
      setBanner({ type: "error", text: `连接测试异常：${e?.message ?? e}` });
    } finally {
      setBusy(null);
    }
  };

  const handleSave = async () => {
    const config = buildConfig();
    if (!config) return;
    setBanner(null);
    setBusy("save");
    try {
      const r = await api.configureSyncProvider(config);
      if (r.success) {
        setBanner({ type: "success", text: "同步配置已保存" });
        await refreshStatus();
      } else {
        setBanner({ type: "error", text: r.error ?? "保存失败" });
      }
    } catch (e: any) {
      setBanner({ type: "error", text: `保存异常：${e?.message ?? e}` });
    } finally {
      setBusy(null);
    }
  };

  const handleSync = async () => {
    setBanner(null);
    setBusy("sync");
    try {
      const r = await api.runSyncNow();
      if (r.success && r.stats) {
        const s = r.stats;
        const keySlotsInfo = s.key_slots_synced
          ? ""
          : ` · 密钥槽同步失败: ${s.key_slots_error ?? "未知错误"}`;
        setBanner({
          type: s.key_slots_synced ? "success" : "error",
          text: `同步完成 · 下载 ${s.downloaded} · 上传 ${s.uploaded} · 应用 ${s.applied} · 跳过 ${s.skipped}${s.errors ? ` · 错误 ${s.errors}` : ""}${keySlotsInfo}`,
        });
      } else {
        setBanner({ type: "error", text: r.error ?? "同步失败" });
      }
      await refreshStatus();
    } catch (e: any) {
      setBanner({ type: "error", text: `同步异常：${e?.message ?? e}` });
    } finally {
      setBusy(null);
    }
  };

  const handleClear = async () => {
    if (!confirm("确定要清除已保存的同步配置吗？此操作不会删除云端数据。")) return;
    setBanner(null);
    setBusy("clear");
    try {
      await api.clearSyncConfig();
      setJianguo({ username: "", password: "", base_dir: "passwd-sync" });
      setGitee({ access_token: "", owner: "", repo: "", branch: "main", sub_dir: "passwd-sync" });
      setBanner({ type: "info", text: "同步配置已清除" });
      await refreshStatus();
    } catch (e: any) {
      setBanner({ type: "error", text: `清除失败：${e?.message ?? e}` });
    } finally {
      setBusy(null);
    }
  };

  const configured = !!status?.configured;
  const isBusy = busy !== null;

  return (
    <>
      <h1 className="pm-text-xl pm-font-semibold pm-text-ink" style={{ marginBottom: 4 }}>
        同步
      </h1>
      <p className="pm-text-sm pm-text-ink-2" style={{ marginBottom: 20, maxWidth: 600, lineHeight: "var(--pm-line-height-normal)" }}>
        通过坚果云 WebDAV 或 Gitee Git 仓库在多设备间同步密码库文件。密码库在同步前已本地加密，云端只保存密文。
      </p>

      {banner && <Banner msg={banner} onDismiss={() => setBanner(null)} />}

      {/* 同步状态卡 */}
      <SyncStatusCard status={status} onRefresh={refreshStatus} />

      <div className="pm-segmented" style={{ marginBottom: 16 }}>
        <button
          type="button"
          className={provider === "jianguo" ? "is-active" : ""}
          onClick={() => setProvider("jianguo")}
          disabled={isBusy}
        >
          坚果云 WebDAV
        </button>
        <button
          type="button"
          className={provider === "gitee" ? "is-active" : ""}
          onClick={() => setProvider("gitee")}
          disabled={isBusy}
        >
          Gitee Git
        </button>
      </div>

      <div className="sync-panel">
        <div className="info-tip">
          <Info className="tip-icon" size={14} />
          <div className="tip-body">
            {provider === "jianguo"
              ? "坚果云应用密码：登录坚果云 → 账户设置 → 安全选项 → 第三方应用管理 → 添加应用，生成的应用密码填入下方。"
              : "Gitee 私有仓库：创建一个 Private 仓库，再生成私人令牌（账户设置 → 私人令牌）填入下方。仓库需先初始化。"}
            <div className="tip-hint">
              请勿使用账号登录密码，需使用专门的应用密码 / 私人令牌以保障账户安全。
            </div>
          </div>
        </div>

        {provider === "jianguo" ? (
          <>
            <FormRow label="账号">
              <input
                type="email"
                className="pm-input"
                placeholder="your-email@example.com"
                value={jianguo.username}
                onChange={(e) => setJianguo({ ...jianguo, username: e.target.value })}
                spellCheck={false}
                disabled={isBusy}
              />
            </FormRow>
            <FormRow label="应用密码">
              <div className="pm-input-password-wrap">
                <input
                  type={showAppPwd ? "text" : "password"}
                  className="pm-input"
                  placeholder="应用专用密码（非登录密码）"
                  value={jianguo.password}
                  onChange={(e) => setJianguo({ ...jianguo, password: e.target.value })}
                  spellCheck={false}
                  disabled={isBusy}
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
            </FormRow>
            <FormRow label="远程目录">
              <input
                type="text"
                className="pm-input pm-text-mono"
                value={jianguo.base_dir}
                onChange={(e) => setJianguo({ ...jianguo, base_dir: e.target.value })}
                spellCheck={false}
                disabled={isBusy}
              />
            </FormRow>
          </>
        ) : (
          <>
            <FormRow label="所有者">
              <input
                type="text"
                className="pm-input"
                placeholder="Gitee 用户名 / 组织名"
                value={gitee.owner}
                onChange={(e) => setGitee({ ...gitee, owner: e.target.value })}
                spellCheck={false}
                disabled={isBusy}
              />
            </FormRow>
            <FormRow label="仓库名">
              <input
                type="text"
                className="pm-input pm-text-mono"
                placeholder="passwd-sync"
                value={gitee.repo}
                onChange={(e) => setGitee({ ...gitee, repo: e.target.value })}
                spellCheck={false}
                disabled={isBusy}
              />
            </FormRow>
            <FormRow label="私人令牌">
              <div className="pm-input-password-wrap">
                <input
                  type={showToken ? "text" : "password"}
                  className="pm-input"
                  placeholder="Gitee 私人令牌"
                  value={gitee.access_token}
                  onChange={(e) => setGitee({ ...gitee, access_token: e.target.value })}
                  spellCheck={false}
                  disabled={isBusy}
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
            </FormRow>
            <FormRow label="分支">
              <input
                type="text"
                className="pm-input pm-text-mono"
                value={gitee.branch}
                onChange={(e) => setGitee({ ...gitee, branch: e.target.value })}
                spellCheck={false}
                disabled={isBusy}
              />
            </FormRow>
            <FormRow label="子目录">
              <input
                type="text"
                className="pm-input pm-text-mono"
                value={gitee.sub_dir}
                onChange={(e) => setGitee({ ...gitee, sub_dir: e.target.value })}
                spellCheck={false}
                disabled={isBusy}
              />
            </FormRow>
          </>
        )}

        <div className="form-actions">
          {configured && (
            <button
              type="button"
              className="pm-btn pm-btn-secondary"
              onClick={handleClear}
              disabled={isBusy}
              title="清除已保存的同步配置"
            >
              <Trash2 />
              <span>清除</span>
            </button>
          )}
          <button
            type="button"
            className="pm-btn pm-btn-secondary"
            onClick={handleTest}
            disabled={isBusy}
          >
            <Plug />
            <span>{busy === "test" ? "测试中..." : "测试连接"}</span>
          </button>
          <button
            type="button"
            className="pm-btn pm-btn-secondary"
            onClick={handleSave}
            disabled={isBusy}
          >
            <Save />
            <span>{busy === "save" ? "保存中..." : "保存配置"}</span>
          </button>
          <button
            type="button"
            className="pm-btn pm-btn-primary"
            onClick={handleSync}
            disabled={isBusy}
          >
            <RefreshCw />
            <span>{busy === "sync" ? "同步中..." : "立即同步"}</span>
          </button>
        </div>
      </div>
    </>
  );
}

function SyncStatusCard({ status, onRefresh }: { status: SyncStatus | null; onRefresh: () => void }) {
  const configured = !!status?.configured;
  const provider = status?.provider ?? null;
  const unsynced = status?.unsynced_count ?? null;
  const lastAt = status?.last_synced_at ?? null;
  const lastOp = status?.last_synced_op ?? null;

  return (
    <div className="sync-status-card" style={{
      background: "var(--pm-surface-2)",
      borderRadius: "var(--pm-r-lg)",
      padding: "14px 16px",
      marginBottom: 16,
      display: "flex",
      alignItems: "center",
      gap: 16,
      flexWrap: "wrap",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {configured ? (
          <CircleCheck size={16} style={{ color: "var(--pm-state-success)" }} />
        ) : (
          <CircleDashed size={16} style={{ color: "var(--pm-ink-3)" }} />
        )}
        <span className="pm-text-sm pm-font-medium pm-text-ink">
          {configured ? (provider === "gitee" ? "Gitee Git" : "坚果云 WebDAV") : "未配置"}
        </span>
      </div>

      <StatusItem icon={<Clock size={14} />} label="上次同步" value={formatTime(lastAt)} />
      <StatusItem icon={<Activity size={14} />} label="最后 op" value={lastOp != null ? `#${lastOp}` : "—"} />
      <StatusItem
        icon={<RefreshCw size={14} />}
        label="待同步"
        value={unsynced != null ? `${unsynced} 条` : "—"}
        highlight={unsynced != null && unsynced > 0}
      />

      <button
        type="button"
        className="pm-btn pm-btn-secondary"
        onClick={onRefresh}
        style={{ marginLeft: "auto", padding: "4px 10px" }}
        title="刷新状态"
      >
        <RefreshCw size={12} />
      </button>
    </div>
  );
}

function StatusItem({
  icon, label, value, highlight,
}: { icon: React.ReactNode; label: string; value: string; highlight?: boolean }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <span style={{ color: "var(--pm-ink-3)", display: "inline-flex" }}>{icon}</span>
      <span className="pm-text-sm pm-text-ink-2">{label}：</span>
      <span
        className={`pm-text-sm pm-font-medium ${highlight ? "pm-text-primary" : "pm-text-ink"}`}
        style={highlight ? { color: "var(--pm-state-warning)" } : undefined}
      >
        {value}
      </span>
    </div>
  );
}

function Banner({ msg, onDismiss }: { msg: BannerMsg; onDismiss: () => void }) {
  const color =
    msg.type === "success" ? "var(--pm-state-success)" :
    msg.type === "error" ? "var(--pm-state-error)" :
    "var(--pm-primary)";
  const bg =
    msg.type === "success" ? "var(--pm-state-success-bg)" :
    "var(--pm-state-info-bg)";
  const Icon = msg.type === "success" ? CircleCheck : msg.type === "error" ? CircleAlert : Info;
  return (
    <div style={{
      display: "flex", alignItems: "flex-start", gap: 8,
      background: bg, color, borderLeft: `3px solid ${color}`,
      padding: "8px 12px", borderRadius: "var(--pm-r-sm)",
      marginBottom: 16, fontSize: "var(--pm-font-size-sm)",
    }}>
      <Icon size={14} style={{ flexShrink: 0, marginTop: 2 }} />
      <span style={{ flex: 1, lineHeight: "var(--pm-line-height-tight)" }}>{msg.text}</span>
      <button
        type="button"
        onClick={onDismiss}
        style={{
          background: "transparent", border: "none", cursor: "default",
          color: "inherit", opacity: 0.6, padding: 0, fontSize: 14, lineHeight: 1,
        }}
        aria-label="关闭"
      >
        ×
      </button>
    </div>
  );
}

// ===== 通用 / 安全 / 扩展 / 关于 占位 =====

function GeneralSection() {
  return (
    <>
      <h1 className="pm-text-xl pm-font-semibold pm-text-ink" style={{ marginBottom: 4 }}>通用</h1>
      <p className="pm-text-sm pm-text-ink-2" style={{ marginBottom: 20 }}>
        应用基础设置（数据目录、关闭行为、自动锁定时长等）。
      </p>

      <CloseBehaviorCard />

      <div className="sync-panel">
        <FormRow label="数据目录">
          <div className="pm-form-control">
            <span className="pm-text-sm pm-text-ink-2 pm-text-mono">
              通过环境变量 PASSWD_DATA_DIR 自定义
            </span>
          </div>
        </FormRow>
        <FormRow label="自动锁定">
          <select className="pm-select" defaultValue="15" disabled>
            <option value="5">5 分钟无操作</option>
            <option value="15">15 分钟无操作</option>
            <option value="60">1 小时无操作</option>
            <option value="0">仅手动锁定</option>
          </select>
        </FormRow>
        <FormRow label="启动时">
          <label className="pm-checkbox-row" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" disabled defaultChecked />
            <span className="pm-text-sm pm-text-ink">启动后自动锁定</span>
          </label>
        </FormRow>
      </div>
    </>
  );
}

/** 关闭行为卡片：选择点击窗口关闭按钮时的行为 */
function CloseBehaviorCard() {
  const [behavior, setBehavior] = useState<CloseBehavior | null>(null);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<BannerMsg | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const b = await api.getCloseBehavior();
        setBehavior(b);
      } catch (e) {
        console.warn("getCloseBehavior failed:", e);
      }
    })();
  }, []);

  const updateMode = async (mode: CloseMode) => {
    if (!behavior) return;
    const next: CloseBehavior = { ...behavior, mode };
    setBehavior(next);
    setSaving(true);
    try {
      await api.setCloseBehavior(next);
      setBanner({ type: "success", text: "关闭行为已更新" });
    } catch (e: any) {
      setBanner({ type: "error", text: `保存失败：${e?.message ?? e}` });
    } finally {
      setSaving(false);
    }
  };

  const toggleRemember = async (remember: boolean) => {
    if (!behavior) return;
    const next: CloseBehavior = { ...behavior, remember };
    setBehavior(next);
    setSaving(true);
    try {
      await api.setCloseBehavior(next);
    } catch (e: any) {
      setBanner({ type: "error", text: `保存失败：${e?.message ?? e}` });
    } finally {
      setSaving(false);
    }
  };

  const mode = behavior?.mode ?? "ask";
  const remember = behavior?.remember ?? false;

  return (
    <div className="sync-panel">
      <div style={{
        display: "flex", alignItems: "center", gap: 8,
        marginBottom: 12, fontSize: "var(--pm-font-size-sm)",
        fontWeight: 600, color: "var(--pm-ink)",
      }}>
        <Settings2 size={14} />
        <span>关闭窗口行为</span>
      </div>
      <p className="pm-text-xs pm-text-ink-3" style={{ marginBottom: 12, lineHeight: "var(--pm-line-height-normal)" }}>
        点击窗口关闭按钮时的行为。最小化到托盘后，可通过托盘图标恢复窗口。
      </p>

      {banner && <Banner msg={banner} onDismiss={() => setBanner(null)} />}

      <FormRow label="关闭时">
        <div className="pm-form-control">
          <div className="pm-segmented">
            <button
              type="button"
              className={mode === "ask" ? "is-active" : ""}
              onClick={() => updateMode("ask")}
              disabled={saving}
            >
              每次询问
            </button>
            <button
              type="button"
              className={mode === "tray" ? "is-active" : ""}
              onClick={() => updateMode("tray")}
              disabled={saving}
            >
              最小化到托盘
            </button>
            <button
              type="button"
              className={mode === "exit" ? "is-active" : ""}
              onClick={() => updateMode("exit")}
              disabled={saving}
            >
              直接退出
            </button>
          </div>
        </div>
      </FormRow>

      {mode === "tray" && (
        <FormRow label="托盘图标">
          <div className="pm-form-control">
            <span className="pm-text-sm pm-text-ink-2">
              点击托盘图标可显示/隐藏窗口；右键托盘图标可显示菜单（显示主窗口 / 锁定密码库 / 退出 Passwd）
            </span>
          </div>
        </FormRow>
      )}

      {mode !== "ask" && (
        <FormRow label="恢复询问">
          <div className="pm-form-control">
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => toggleRemember(e.target.checked)}
                disabled={saving}
              />
              <span className="pm-text-sm pm-text-ink-2">
                已记住选择（取消勾选可恢复每次询问）
              </span>
            </label>
          </div>
        </FormRow>
      )}
    </div>
  );
}

function SecuritySection() {
  return (
    <>
      <h1 className="pm-text-xl pm-font-semibold pm-text-ink" style={{ marginBottom: 4 }}>安全</h1>
      <p className="pm-text-sm pm-text-ink-2" style={{ marginBottom: 20 }}>
        主密码、恢复密钥与剪贴板等安全选项。
      </p>
      <div className="sync-panel">
        <FormRow label="主密码">
          <div className="pm-form-control">
            <button type="button" className="pm-btn pm-btn-secondary" disabled>
              <KeyRound />
              <span>修改主密码</span>
            </button>
          </div>
        </FormRow>
        <FormRow label="恢复密钥">
          <div className="pm-form-control">
            <span className="pm-text-sm pm-text-ink-2">24 词 BIP39 助记词，创建金库时已展示</span>
          </div>
        </FormRow>
        <FormRow label="剪贴板自动清空">
          <select className="pm-select" defaultValue="30" disabled>
            <option value="15">15 秒</option>
            <option value="30">30 秒</option>
            <option value="60">60 秒</option>
            <option value="0">不自动清空</option>
          </select>
        </FormRow>
      </div>
    </>
  );
}

function ExtensionSection() {
  const [info, setInfo] = useState<NativeMessagingHostInfo | null>(null);
  const [extIds, setExtIds] = useState("");
  const [chromeOn, setChromeOn] = useState(true);
  const [edgeOn, setEdgeOn] = useState(true);
  const [busy, setBusy] = useState<"register" | "unregister" | null>(null);
  const [banner, setBanner] = useState<BannerMsg | null>(null);

  const refresh = useCallback(async () => {
    try {
      const i = await api.getNativeMessagingHostInfo();
      setInfo(i);
      // 回显已注册的扩展 ID（从 allowed_origins 提取）
      if (i.allowed_origins.length > 0 && !extIds) {
        const ids = i.allowed_origins
          .map((o) => o.replace(/^chrome-extension:\/\//, "").replace(/\/$/, ""))
          .join("\n");
        setExtIds(ids);
      }
    } catch (e) {
      console.warn("getNativeMessagingHostInfo failed:", e);
    }
  }, [extIds]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleRegister = async () => {
    const ids = extIds
      .split(/[\s,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (ids.length === 0) {
      setBanner({ type: "error", text: "请填写至少一个扩展 ID" });
      return;
    }
    if (!chromeOn && !edgeOn) {
      setBanner({ type: "error", text: "请至少选择一个浏览器" });
      return;
    }
    setBanner(null);
    setBusy("register");
    try {
      const r = await api.registerNativeMessagingHost(ids, chromeOn, edgeOn);
      if (r.success) {
        setBanner({
          type: "success",
          text: `注册成功 · JSON 路径：${r.json_path ?? ""}`,
        });
      } else {
        setBanner({ type: "error", text: r.error ?? "注册失败" });
      }
      await refresh();
    } catch (e: any) {
      setBanner({ type: "error", text: `注册异常：${e?.message ?? e}` });
    } finally {
      setBusy(null);
    }
  };

  const handleUnregister = async () => {
    if (!confirm("确定要注销 Native Messaging Host 吗？浏览器扩展将无法与桌面端通信。")) return;
    setBanner(null);
    setBusy("unregister");
    try {
      const r = await api.unregisterNativeMessagingHost();
      if (r.success) {
        setBanner({ type: "info", text: "已注销 Native Messaging Host" });
        setExtIds("");
      } else {
        setBanner({ type: "error", text: r.error ?? "注销失败" });
      }
      await refresh();
    } catch (e: any) {
      setBanner({ type: "error", text: `注销异常：${e?.message ?? e}` });
    } finally {
      setBusy(null);
    }
  };

  const isBusy = busy !== null;
  const registered = !!(info?.chrome_registered || info?.edge_registered);

  return (
    <>
      <h1 className="pm-text-xl pm-font-semibold pm-text-ink" style={{ marginBottom: 4 }}>浏览器扩展</h1>
      <p className="pm-text-sm pm-text-ink-2" style={{ marginBottom: 20, maxWidth: 600, lineHeight: "var(--pm-line-height-normal)" }}>
        通过 Native Messaging 与 Chrome / Edge 浏览器扩展通信，所有解密仍由桌面端 Rust Core 完成，扩展不保存密码。
      </p>

      {banner && <Banner msg={banner} onDismiss={() => setBanner(null)} />}

      <div className="sync-panel">
        <FormRow label="Host 名称">
          <div className="pm-form-control">
            <span className="pm-text-sm pm-text-mono pm-text-ink">{info?.host_name ?? "com.passwd.app"}</span>
          </div>
        </FormRow>
        <FormRow label="桌面端 EXE">
          <div className="pm-form-control">
            <span className="pm-text-sm pm-text-mono pm-text-ink-2" style={{ wordBreak: "break-all" }}>
              {info?.exe_path ?? "—"}
            </span>
          </div>
        </FormRow>
        <FormRow label="JSON 配置">
          <div className="pm-form-control">
            <span className="pm-text-sm pm-text-mono pm-text-ink-2" style={{ wordBreak: "break-all" }}>
              {info?.json_path ?? "—"}
            </span>
          </div>
        </FormRow>
        <FormRow label="注册状态">
          <div className="pm-form-control">
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <RegTag on={!!info?.chrome_registered} label="Chrome" />
              <RegTag on={!!info?.edge_registered} label="Edge" />
            </div>
          </div>
        </FormRow>

        <div className="info-tip" style={{ marginTop: 12 }}>
          <Info className="tip-icon" size={14} />
          <div className="tip-body">
            <b>扩展 ID 获取方法</b>：打开 Chrome / Edge 的扩展管理页（<code>chrome://extensions</code> 或 <code>edge://extensions</code>），
            启用「开发者模式」，找到已加载的 Passwd 扩展，复制其 ID（32 位小写字母）。
            <div className="tip-hint">
              可同时填写多个 ID（每行一个，或用空格 / 逗号分隔）。会话令牌 5 分钟过期，剪贴板 30 秒自动清空。
            </div>
          </div>
        </div>

        <FormRow label="扩展 ID">
          <textarea
            className="pm-input"
            value={extIds}
            onChange={(e) => setExtIds(e.target.value)}
            placeholder={"每行一个扩展 ID，例如：\nabcdefghijklmnopabcdefghijklmnop"}
            rows={3}
            spellCheck={false}
            disabled={isBusy}
            style={{
              fontFamily: "var(--pm-font-mono, ui-monospace, monospace)",
              resize: "vertical",
              minHeight: 70,
              width: "100%",
              maxWidth: 400,
            }}
          />
        </FormRow>
        <FormRow label="注册到">
          <div className="pm-form-control" style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={chromeOn}
                onChange={(e) => setChromeOn(e.target.checked)}
                disabled={isBusy}
              />
              <span className="pm-text-sm pm-text-ink">Chrome</span>
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={edgeOn}
                onChange={(e) => setEdgeOn(e.target.checked)}
                disabled={isBusy}
              />
              <span className="pm-text-sm pm-text-ink">Edge</span>
            </label>
          </div>
        </FormRow>

        <div className="form-actions">
          {registered && (
            <button
              type="button"
              className="pm-btn pm-btn-secondary"
              onClick={handleUnregister}
              disabled={isBusy}
            >
              <Trash2 />
              <span>{busy === "unregister" ? "注销中..." : "注销"}</span>
            </button>
          )}
          <button
            type="button"
            className="pm-btn pm-btn-primary"
            onClick={handleRegister}
            disabled={isBusy}
          >
            <Plug />
            <span>{busy === "register" ? "注册中..." : registered ? "更新注册" : "注册 Host"}</span>
          </button>
        </div>

        <div className="info-tip" style={{ marginTop: 16 }}>
          <Info className="tip-icon" size={14} />
          <div className="tip-body">
            注册完成后，<b>需要重启浏览器</b>（或重新加载扩展）使 Native Messaging 配置生效。
            桌面端 EXE 会以 <code>--native-messaging</code> 参数被浏览器启动，运行 stdio 消息循环。
            <div className="tip-hint">
              桌面端主窗口不需要保持运行：浏览器会按需启动 NM Host 子进程。
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function RegTag({ on, label }: { on: boolean; label: string }) {
  return on ? (
    <span className="pm-tag pm-tag-success">
      <CircleCheck />
      {label} 已注册
    </span>
  ) : (
    <span className="pm-tag">
      <CircleDashed />
      {label} 未注册
    </span>
  );
}

function AboutSection() {
  const [diag, setDiag] = useState<DiagnosticsInfo | null>(null);
  const resetVault = useVault((s) => s.resetVault);
  const [resetting, setResetting] = useState(false);
  const [resetMsg, setResetMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const d = await api.getDiagnostics();
        setDiag(d);
      } catch (e) {
        console.warn("getDiagnostics failed:", e);
      }
    })();
  }, []);

  const handleReset = async () => {
    setResetMsg(null);
    const confirmed = window.confirm(
      "确定要重置密码库吗？\n\n" +
      "此操作将删除本地所有数据：\n" +
      "• vault.db（密码库及所有条目）\n" +
      "• 同步配置\n" +
      "• 锁定状态与防护设置\n\n" +
      "云端数据不受影响。\n" +
      "重置后需要重新设置主密码或从云端恢复。"
    );
    if (!confirmed) return;

    const secondConfirm = window.confirm(
      "再次确认：本地所有密码条目将被永久删除！\n" +
      "如果未同步到云端，将无法恢复。\n\n" +
      "点击「确定」继续重置，点击「取消」放弃。"
    );
    if (!secondConfirm) return;

    setResetting(true);
    try {
      const r = await resetVault();
      if (r.success) {
        setResetMsg({ type: "success", text: "密码库已重置，即将返回首次设置页面" });
      } else {
        setResetMsg({ type: "error", text: r.error ?? "重置失败" });
      }
    } catch (e: any) {
      setResetMsg({ type: "error", text: `重置异常：${e?.message ?? e}` });
    } finally {
      setResetting(false);
    }
  };

  return (
    <>
      <h1 className="pm-text-xl pm-font-semibold pm-text-ink" style={{ marginBottom: 4 }}>关于</h1>
      <p className="pm-text-sm pm-text-ink-2" style={{ marginBottom: 20 }}>
        Passwd · 本地优先的密码管理器
      </p>
      <div className="sync-panel">
        <FormRow label="版本">
          <div className="pm-form-control">
            <span className="pm-text-sm pm-text-mono pm-text-ink">0.1.0</span>
          </div>
        </FormRow>
        <FormRow label="技术栈">
          <div className="pm-form-control">
            <span className="pm-text-sm pm-text-ink-2">Tauri v2 · Rust · React · Argon2id · ChaCha20-Poly1305</span>
          </div>
        </FormRow>

        <div className="info-tip" style={{ marginTop: 12 }}>
          <Info className="tip-icon" size={14} />
          <div className="tip-body">
            <b>诊断信息</b>（用于排查浏览器扩展与桌面端 vault 路径不一致等问题）
          </div>
        </div>

        <FormRow label="vault.db 路径">
          <div className="pm-form-control">
            <span className="pm-text-sm pm-text-mono pm-text-ink" style={{ wordBreak: "break-all" }}>
              {diag?.vault_path ?? "—"}
            </span>
          </div>
        </FormRow>
        <FormRow label="文件状态">
          <div className="pm-form-control">
            {diag ? (
              <span className="pm-text-sm pm-text-ink-2">
                {diag.vault_exists ? `存在 · ${formatBytes(diag.vault_size)}` : "不存在"}
              </span>
            ) : "—"}
          </div>
        </FormRow>
        <FormRow label="解锁状态">
          <div className="pm-form-control">
            {diag?.unlocked ? (
              <span className="pm-tag pm-tag-success">
                <CircleCheck />
                已解锁 · {diag.item_count ?? 0} 条
              </span>
            ) : (
              <span className="pm-tag">
                <CircleDashed />
                已锁定
              </span>
            )}
          </div>
        </FormRow>
        <FormRow label="PASSWD_DATA_DIR">
          <div className="pm-form-control">
            <span className="pm-text-sm pm-text-mono pm-text-ink-2" style={{ wordBreak: "break-all" }}>
              {diag?.env_data_dir ?? "(未设置 · 使用默认路径)"}
            </span>
          </div>
        </FormRow>
        <FormRow label="EXE 路径">
          <div className="pm-form-control">
            <span className="pm-text-sm pm-text-mono pm-text-ink-2" style={{ wordBreak: "break-all" }}>
              {diag?.exe_path ?? "—"}
            </span>
          </div>
        </FormRow>
        <FormRow label="NM .bat 路径">
          <div className="pm-form-control">
            <span className="pm-text-sm pm-text-mono pm-text-ink-2" style={{ wordBreak: "break-all" }}>
              {diag?.nm_bat_path ?? "—"}
              {diag && !diag.nm_bat_exists && " (不存在)"}
            </span>
          </div>
        </FormRow>
        {diag?.nm_bat_content && (
          <FormRow label=".bat 内容">
            <div className="pm-form-control">
              <pre className="pm-text-sm pm-text-mono pm-text-ink-2" style={{
                background: "var(--pm-surface-2)",
                padding: "8px 10px",
                borderRadius: "var(--pm-r-sm)",
                whiteSpace: "pre-wrap",
                wordBreak: "break-all",
                margin: 0,
                maxWidth: 400,
              }}>
                {diag.nm_bat_content}
              </pre>
            </div>
          </FormRow>
        )}
        {diag?.unlocked && diag.recent_items.length > 0 && (
          <FormRow label={`最近 ${diag.recent_items.length} 条`}>
            <div className="pm-form-control">
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {diag.recent_items.map((it) => (
                  <div key={it.id} className="pm-text-sm pm-text-ink-2" style={{ display: "flex", gap: 8 }}>
                    <span className="pm-text-mono" style={{ opacity: 0.5 }}>{new Date(it.updated_at).toLocaleDateString("zh-CN")}</span>
                    <span className="pm-text-ink">{it.title}</span>
                    {it.username && <span style={{ opacity: 0.6 }}>· {it.username}</span>}
                  </div>
                ))}
              </div>
            </div>
          </FormRow>
        )}
      </div>

      {/* 危险操作区 */}
      <div className="sync-panel" style={{ marginTop: 16, borderColor: "var(--pm-state-error, #ef4444)" }}>
        <div className="info-tip" style={{ background: "rgba(239,68,68,0.08)" }}>
          <AlertTriangle className="tip-icon" size={14} style={{ color: "var(--pm-state-error)" }} />
          <div className="tip-body">
            <b style={{ color: "var(--pm-state-error)" }}>重置密码库</b>
            <div className="tip-hint">
              删除本地所有数据（vault.db、同步配置等），回到首次设置页面。适用于：
              <br />• 在此设备上错误地手动设置了主密码，想改为从云端恢复
              <br />• 卸载后残留数据未清理干净，需要重新初始化
              <br />• 云端数据不受影响，重置后可从云端恢复
            </div>
          </div>
        </div>

        {resetMsg && (
          <div style={{
            marginTop: 12,
            padding: "8px 12px",
            borderRadius: "var(--pm-r-sm)",
            fontSize: "var(--pm-text-sm)",
            background: resetMsg.type === "success" ? "rgba(34,197,94,0.1)" : "rgba(239,68,68,0.1)",
            color: resetMsg.type === "success" ? "var(--pm-state-success)" : "var(--pm-state-error)",
          }}>
            {resetMsg.text}
          </div>
        )}

        <div style={{ marginTop: 12 }}>
          <button
            type="button"
            className="pm-btn"
            onClick={handleReset}
            disabled={resetting}
            style={{
              color: "var(--pm-state-error)",
              borderColor: "var(--pm-state-error, #ef4444)",
            }}
          >
            <Trash2 size={16} />
            <span>{resetting ? "重置中…" : "重置密码库"}</span>
          </button>
        </div>
      </div>
    </>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function FormRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="pm-form-row">
      <label className="pm-form-label">{label}</label>
      <div className="pm-form-control">{children}</div>
    </div>
  );
}
