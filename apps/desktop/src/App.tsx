import { useEffect } from "react";
import { useVault } from "./stores/vault";
import { Setup } from "./pages/Setup";
import { Unlock } from "./pages/Unlock";
import { Main } from "./pages/Main";

function App() {
  const appState = useVault((s) => s.appState);
  const init = useVault((s) => s.init);

  useEffect(() => { init(); }, []);

  switch (appState.phase) {
    case "loading": return <div className="flex h-screen items-center justify-center text-zinc-500">加载中...</div>;
    case "setup": return <Setup />;
    case "unlock": return <Unlock />;
    case "unlocked": return <Main />;
  }
}

export default App;
