import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Plus, RefreshCw, Settings, Lock, Search, ArrowLeft, ShieldCheck, Clock } from "lucide-react";

interface Props {
  title?: string;
  variant?: "main" | "lock" | "settings" | "totp";
  onNew?: () => void;
  onSync?: () => void;
  onSettings?: () => void;
  onSecurity?: () => void;
  onTotp?: () => void;
  onLock?: () => void;
  onBack?: () => void;
  onScan?: () => void;
  searchValue?: string;
  onSearchChange?: (v: string) => void;
}

export function Titlebar({
  title = "Passwd",
  variant = "main",
  onNew,
  onSync,
  onSettings,
  onSecurity,
  onTotp,
  onLock,
  onBack,
  onScan,
  searchValue,
  onSearchChange,
}: Props) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    win.isMaximized().then(setMaximized).catch(() => {});
    win
      .onResized(() => {
        win.isMaximized().then(setMaximized).catch(() => {});
      })
      .then((u) => (unlisten = u));
    return () => unlisten?.();
  }, []);

  const close = () => getCurrentWindow().close();
  const minimize = () => getCurrentWindow().minimize();
  const toggleMax = () => getCurrentWindow().toggleMaximize();

  return (
    <div className="app-titlebar" data-tauri-drag-region>
      <div className="tb-traffic">
        <button
          className="traffic-light traffic-close"
          aria-label="关闭"
          title="关闭"
          onClick={close}
        >
          <svg className="traffic-icon" viewBox="0 0 8 8" aria-hidden="true">
            <path d="M1.5 1.5 L6.5 6.5 M6.5 1.5 L1.5 6.5" />
          </svg>
        </button>
        <button
          className="traffic-light traffic-min"
          aria-label="最小化"
          title="最小化"
          onClick={minimize}
        >
          <svg className="traffic-icon" viewBox="0 0 8 8" aria-hidden="true">
            <path d="M1.5 4 H6.5" />
          </svg>
        </button>
        <button
          className="traffic-light traffic-max"
          aria-label="最大化"
          title={maximized ? "还原" : "最大化"}
          onClick={toggleMax}
        >
          <svg className="traffic-icon" viewBox="0 0 8 8" aria-hidden="true">
            {maximized ? (
              <path d="M2 2 V6 H6 V2 Z M3 2 V1 H7 V5 H6 M1 3 H2 V7 H6 V6" />
            ) : (
              <path d="M2 2 V6 H6 V2 Z" />
            )}
          </svg>
        </button>
        {(variant === "settings" || variant === "totp") && (
          <button
            className="pm-icon-btn pm-icon-btn-sm"
            id="settings-back"
            aria-label="返回"
            onClick={onBack}
            style={{ marginLeft: 8 }}
          >
            <ArrowLeft />
          </button>
        )}
      </div>

      {variant === "main" && onSearchChange && (
        <div className="tb-search">
          <Search size={14} color="var(--pm-ink-3)" />
          <input
            type="text"
            placeholder="搜索"
            aria-label="搜索"
            value={searchValue ?? ""}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>
      )}

      <div className="tb-title" data-tauri-drag-region>{title}</div>

      <div className="tb-actions">
        {variant === "main" && (
          <>
            <button
              className="pm-icon-btn pm-icon-btn-sm"
              title="新建条目"
              aria-label="新建条目"
              onClick={onNew}
            >
              <Plus />
            </button>
            <button
              className="pm-icon-btn pm-icon-btn-sm"
              title="立即同步"
              aria-label="立即同步"
              onClick={onSync}
            >
              <RefreshCw />
            </button>
            <button
              className="pm-icon-btn pm-icon-btn-sm"
              id="nav-totp"
              title="验证码（TOTP）"
              aria-label="验证码"
              onClick={onTotp}
            >
              <Clock />
            </button>
            <button
              className="pm-icon-btn pm-icon-btn-sm"
              id="nav-security"
              title="安全审计"
              aria-label="安全审计"
              onClick={onSecurity}
            >
              <ShieldCheck />
            </button>
            <button
              className="pm-icon-btn pm-icon-btn-sm"
              id="nav-settings"
              title="设置"
              aria-label="设置"
              onClick={onSettings}
            >
              <Settings />
            </button>
            <button
              className="pm-icon-btn pm-icon-btn-sm"
              id="nav-lock"
              title="锁定密码库"
              aria-label="锁定"
              onClick={onLock}
            >
              <Lock />
            </button>
          </>
        )}
        {variant === "settings" && (
          <button
            className="pm-btn pm-btn-secondary"
            title="立即扫描"
            aria-label="立即扫描"
            onClick={onScan}
          >
            <ShieldCheck size={14} />
            <span>立即扫描</span>
          </button>
        )}
        {variant === "totp" && (
          <>
            <button
              className="pm-btn pm-btn-primary"
              title="添加验证码"
              aria-label="添加验证码"
              onClick={onNew}
              style={{ height: 24, padding: "0 10px", fontSize: "var(--pm-font-size-xs)" }}
            >
              <Plus size={14} />
              <span>添加</span>
            </button>
            <button
              className="pm-icon-btn pm-icon-btn-sm"
              title="同步"
              aria-label="同步"
              onClick={onSync}
            >
              <RefreshCw />
            </button>
          </>
        )}
        {variant === "lock" && (
          <button
            className="pm-icon-btn pm-icon-btn-sm"
            id="nav-lock"
            aria-label="已锁定"
            title="已锁定"
          >
            <Lock />
          </button>
        )}
      </div>
    </div>
  );
}
