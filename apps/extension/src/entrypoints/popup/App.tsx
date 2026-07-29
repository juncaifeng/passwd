import { useEffect } from "react";
import { useSession } from "../../lib/session";
import { UnlockView } from "./UnlockView";
import { ListView } from "./ListView";
import { MissingView } from "./MissingView";
import { ItemDetailView } from "./ItemDetailView";
import { SettingsView } from "./SettingsView";
import { GeneratorView } from "./GeneratorView";
import { SaveView } from "./SaveView";
import { Toast } from "./Toast";
import { Header } from "./Header";

export default function App() {
  const {
    desktopState,
    unlocked,
    view,
    init,
    toast,
  } = useSession();

  useEffect(() => {
    init();
  }, [init]);

  // 加载中
  if (desktopState === "unknown") {
    return (
      <div className="popup-loading">
        <div className="popup-loading-spinner" />
        <div className="popup-loading-text">正在连接桌面端…</div>
      </div>
    );
  }

  // 桌面端未运行
  if (desktopState === "missing") {
    return (
      <>
        <MissingView />
        {toast && <Toast {...toast} />}
      </>
    );
  }

  // 已运行但未解锁
  if (!unlocked) {
    return (
      <>
        <Header />
        <UnlockView />
        {toast && <Toast {...toast} />}
      </>
    );
  }

  // 已解锁，根据 view 显示
  return (
    <>
      <Header />
      <div className="popup-body">
        {view === "list" && <ListView />}
        {view === "detail" && <ItemDetailView />}
        {view === "settings" && <SettingsView />}
        {view === "generator" && <GeneratorView />}
        {view === "save" && <SaveView />}
      </div>
      {toast && <Toast {...toast} />}
    </>
  );
}
