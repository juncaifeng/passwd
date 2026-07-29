import { useEffect, useState } from "react";
import { useSession } from "../../lib/session";
import { sendToBackground, type AutofillSettings, DEFAULT_AUTOFILL_SETTINGS } from "../../lib/messaging";

export function SettingsView() {
  const { setView, desktopVersion, desktopState, capabilities, lock } =
    useSession();
  const [settings, setSettings] = useState<AutofillSettings>(DEFAULT_AUTOFILL_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const s = await sendToBackground<AutofillSettings>({
          type: "get-autofill-settings",
        });
        setSettings(s);
      } catch {
        // 沿用默认
      }
      setSettingsLoaded(true);
    })();
  }, []);

  const updateSettings = async (patch: Partial<AutofillSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    try {
      await sendToBackground({
        type: "set-autofill-settings",
        settings: next,
      });
    } catch {
      // 忽略
    }
  };

  return (
    <div className="popup-settings">
      <div className="popup-detail-header">
        <button className="popup-back-btn" onClick={() => setView("list")}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <div className="popup-detail-title">设置</div>
      </div>

      <div className="popup-settings-section">
        <div className="popup-settings-row">
          <div className="popup-settings-label">桌面端版本</div>
          <div className="popup-settings-value">
            {desktopVersion || "未知"}
          </div>
        </div>
        <div className="popup-settings-row">
          <div className="popup-settings-label">连接状态</div>
          <div className="popup-settings-value">
            {desktopState === "running-unlocked"
              ? "已连接 · 已解锁"
              : desktopState === "running-locked"
                ? "已连接 · 已锁定"
                : desktopState === "missing"
                  ? "未连接"
                  : "未知"}
          </div>
        </div>
        {capabilities.length > 0 && (
          <div className="popup-settings-row">
            <div className="popup-settings-label">能力</div>
            <div className="popup-settings-value">
              {capabilities.join(", ")}
            </div>
          </div>
        )}
      </div>

      <div className="popup-settings-section">
        <div className="popup-settings-section-title">自动化</div>
        <ToggleRow
          label="自动填充"
          hint="检测到登录表单且有匹配密码时，直接自动填充（不自动提交）"
          checked={settings.autoFillOnLoad}
          disabled={!settingsLoaded}
          onChange={(v) => updateSettings({ autoFillOnLoad: v })}
        />
        <ToggleRow
          label="询问保存"
          hint="登录表单提交时，检测新凭据并询问是否保存"
          checked={settings.promptSaveOnSubmit}
          disabled={!settingsLoaded}
          onChange={(v) => updateSettings({ promptSaveOnSubmit: v })}
        />
        <ToggleRow
          label="仅解锁后自动填充"
          hint="未解锁时不显示填充提示气泡"
          checked={settings.requireUnlocked}
          disabled={!settingsLoaded}
          onChange={(v) => updateSettings({ requireUnlocked: v })}
        />
        <ToggleRow
          label="自动填充验证码 (MFA)"
          hint="检测到两步验证输入框时，自动填充 TOTP 验证码（需条目已配置 TOTP）"
          checked={settings.autoFillTotp}
          disabled={!settingsLoaded}
          onChange={(v) => updateSettings({ autoFillTotp: v })}
        />
        {settings.neverSaveOrigins.length > 0 && (
          <div className="popup-settings-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
            <div className="popup-settings-label">永不保存的站点</div>
            <div className="popup-settings-value" style={{ fontSize: 12 }}>
              {settings.neverSaveOrigins.join(", ")}
            </div>
          </div>
        )}
      </div>

      <div className="popup-settings-section">
        <div className="popup-settings-section-title">安全</div>
        <button className="pm-btn pm-btn-secondary pm-btn-block" onClick={lock}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="11" width="18" height="11" rx="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          立即锁定
        </button>
      </div>

      <div className="popup-settings-section">
        <div className="popup-settings-section-title">关于</div>
        <div className="popup-settings-about">
          <div>Passwd 浏览器插件 v0.1.0</div>
          <div className="popup-settings-hint">
            本地优先的密码管理器。所有密码存储在桌面端，
            通过 Native Messaging 与浏览器插件通信。
            插件不存储任何密码。
          </div>
          <div className="popup-settings-hint" style={{ marginTop: 8 }}>
            会话令牌 TTL: 5 分钟
            <br />
            复制的密码将在 30 秒后自动清空剪贴板
          </div>
        </div>
      </div>

      <div className="popup-settings-section">
        <div className="popup-settings-section-title">Native Messaging Host</div>
        <div className="popup-settings-hint">
          请确保桌面端 Passwd 已安装并注册 Native Messaging Host。
          注册表路径：
          <code className="popup-settings-code">
            HKCU\Software\Google\Chrome\NativeMessagingHosts\com.passwd.app
          </code>
          <br />
          Host 名称: <code className="popup-settings-code">com.passwd.app</code>
        </div>
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="popup-settings-row" style={{ alignItems: "flex-start" }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="popup-settings-label">{label}</div>
        {hint && (
          <div className="popup-settings-hint" style={{ marginTop: 2 }}>
            {hint}
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={() => !disabled && onChange(!checked)}
        disabled={disabled}
        style={{
          flexShrink: 0,
          width: 36,
          height: 20,
          borderRadius: 10,
          border: "none",
          background: checked ? "#2550e4" : "rgba(255,255,255,0.16)",
          position: "relative",
          cursor: disabled ? "not-allowed" : "pointer",
          transition: "background 150ms",
          padding: 0,
        }}
        aria-pressed={checked}
      >
        <span
          style={{
            position: "absolute",
            top: 2,
            left: checked ? 18 : 2,
            width: 16,
            height: 16,
            borderRadius: "50%",
            background: "#fff",
            transition: "left 150ms",
          }}
        />
      </button>
    </div>
  );
}
