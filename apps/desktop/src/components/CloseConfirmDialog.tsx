import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { X, Minimize2, Power } from "lucide-react";
import { api, type CloseMode } from "../lib/tauri";

/**
 * 关闭确认对话框
 *
 * 后端在用户点击窗口关闭按钮且 close_behavior.mode === "ask" 时，
 * 通过 emit("show-close-dialog", ()) 触发本组件显示。
 *
 * 用户可选择：
 *   - 最小化到托盘（隐藏窗口）
 *   - 直接退出（调用 quit_app）
 * 勾选"记住选择"后将持久化到 close_behavior.json，下次不再询问。
 */
export function CloseConfirmDialog() {
  const [visible, setVisible] = useState(false);
  const [remember, setRemember] = useState(false);

  useEffect(() => {
    const unlisten = listen("show-close-dialog", () => {
      setVisible(true);
    });
    return () => {
      unlisten.then((u) => u());
    };
  }, []);

  if (!visible) return null;

  const applyChoice = async (mode: CloseMode) => {
    try {
      if (remember) {
        // 持久化用户选择，下次不再询问
        await api.setCloseBehavior({ mode, remember: true });
      } else {
        // 临时设置（不记住），但需要确保后端不会再次询问
        // 这里直接保存为 ask + remember:false，让本次操作执行
        await api.setCloseBehavior({ mode: "ask", remember: false });
      }

      if (mode === "tray") {
        await getCurrentWindow().hide();
      } else if (mode === "exit") {
        await api.quitApp();
      }
    } catch (e) {
      console.error("close dialog action failed:", e);
    } finally {
      setVisible(false);
      setRemember(false);
    }
  };

  return (
    <div
      className="close-dialog-mask"
      role="dialog"
      aria-modal="true"
      aria-labelledby="close-dialog-title"
    >
      <div className="close-dialog">
        <div className="close-dialog-header">
          <h2 id="close-dialog-title" className="close-dialog-title">
            关闭窗口
          </h2>
          <button
            className="pm-icon-btn pm-icon-btn-sm"
            aria-label="取消"
            onClick={() => setVisible(false)}
          >
            <X />
          </button>
        </div>

        <p className="close-dialog-desc">
          选择关闭窗口后的行为。应用可以保持后台运行（托盘），或完全退出。
        </p>

        <div className="close-dialog-actions">
          <button
            className="close-dialog-card"
            onClick={() => applyChoice("tray")}
          >
            <div className="close-dialog-card-icon">
              <Minimize2 />
            </div>
            <div className="close-dialog-card-text">
              <div className="close-dialog-card-title">最小化到托盘</div>
              <div className="close-dialog-card-desc">
                后台运行，可从托盘菜单恢复窗口
              </div>
            </div>
          </button>

          <button
            className="close-dialog-card"
            onClick={() => applyChoice("exit")}
          >
            <div className="close-dialog-card-icon close-dialog-card-icon-danger">
              <Power />
            </div>
            <div className="close-dialog-card-text">
              <div className="close-dialog-card-title">直接退出</div>
              <div className="close-dialog-card-desc">
                完全退出应用，下次需要重新启动
              </div>
            </div>
          </button>
        </div>

        <label className="close-dialog-remember">
          <input
            type="checkbox"
            className="pm-checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          <span>记住选择（以后不再询问）</span>
        </label>
      </div>
    </div>
  );
}
