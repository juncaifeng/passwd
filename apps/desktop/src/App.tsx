import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { ShieldCheck } from "lucide-react";
import { useVault } from "./stores/vault";
import { Setup } from "./pages/Setup";
import { RestoreFromCloud } from "./pages/RestoreFromCloud";
import { Unlock } from "./pages/Unlock";
import { Main } from "./pages/Main";
import { Settings } from "./pages/Settings";
import { SecurityAudit } from "./pages/SecurityAudit";
import { Totp } from "./pages/Totp";
import { TypeManager } from "./pages/TypeManager";
import { CloseConfirmDialog } from "./components/CloseConfirmDialog";

function App() {
  const appState = useVault((s) => s.appState);
  const view = useVault((s) => s.view);
  const init = useVault((s) => s.init);
  const startWatching = useVault((s) => s.startWatching);
  const stopWatching = useVault((s) => s.stopWatching);
  const lock = useVault((s) => s.lock);

  useEffect(() => { init(); }, [init]);

  // 解锁后启动 vault-changed 事件监听，锁定后停止
  useEffect(() => {
    if (appState.phase === "unlocked") {
      startWatching();
      return () => stopWatching();
    }
  }, [appState.phase, startWatching, stopWatching]);

  // 监听托盘菜单"锁定密码库"事件
  useEffect(() => {
    if (appState.phase !== "unlocked") return;
    const unlisten = listen("tray-lock-requested", () => {
      lock();
    });
    return () => {
      unlisten.then((u) => u());
    };
  }, [appState.phase, lock]);

  let page: React.ReactNode;
  switch (appState.phase) {
    case "loading":
      page = (
        <div className="app-window">
          <div className="detail-empty">
            <ShieldCheck />
            <div className="pm-text-sm">加载中…</div>
          </div>
        </div>
      );
      break;
    case "setup":
      page = <Setup />;
      break;
    case "restore":
      page = <RestoreFromCloud />;
      break;
    case "unlock":
      page = <Unlock />;
      break;
    case "unlocked":
      page = view === "settings" ? <Settings />
        : view === "security" ? <SecurityAudit />
        : view === "totp" ? <Totp />
        : view === "types" ? <TypeManager />
        : <Main />;
      break;
  }

  return (
    <>
      {page}
      {/* 关闭确认对话框（全局，由后端 show-close-dialog 事件触发） */}
      <CloseConfirmDialog />
    </>
  );
}

export default App;
