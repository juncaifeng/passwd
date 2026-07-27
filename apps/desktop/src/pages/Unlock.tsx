import { useState } from "react";
import { useVault } from "../stores/vault";

export function Unlock() {
  const unlock = useVault((s) => s.unlock);
  const unlockWithMnemonic = useVault((s) => s.unlockWithMnemonic);
  const [mode, setMode] = useState<"password" | "mnemonic">("password");
  const [password, setPassword] = useState("");
  const [mnemonic, setMnemonic] = useState("");
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const ok = mode === "password"
      ? await unlock(password)
      : await unlockWithMnemonic(mnemonic);
    if (!ok) setError(mode === "password" ? "主密码错误" : "恢复密钥无效");
  };

  return (
    <div className="flex h-screen items-center justify-center p-8">
      <form onSubmit={handleSubmit} className="w-full max-w-sm space-y-4">
        <h1 className="text-2xl font-bold">解锁密码库</h1>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setMode("password")}
            className={`flex-1 rounded px-3 py-1.5 text-sm ${mode === "password" ? "bg-zinc-700" : "bg-zinc-800 text-zinc-400"}`}
          >
            主密码
          </button>
          <button
            type="button"
            onClick={() => setMode("mnemonic")}
            className={`flex-1 rounded px-3 py-1.5 text-sm ${mode === "mnemonic" ? "bg-zinc-700" : "bg-zinc-800 text-zinc-400"}`}
          >
            恢复密钥
          </button>
        </div>
        {mode === "password" ? (
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="主密码"
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 outline-none focus:border-blue-500"
            autoFocus
          />
        ) : (
          <textarea
            value={mnemonic}
            onChange={(e) => setMnemonic(e.target.value)}
            placeholder="输入 24 词恢复密钥..."
            rows={4}
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 font-mono text-sm outline-none focus:border-blue-500"
            autoFocus
          />
        )}
        {error && <p className="text-sm text-red-400">{error}</p>}
        <button type="submit" className="w-full rounded bg-blue-600 px-4 py-2 font-medium hover:bg-blue-500">
          解锁
        </button>
      </form>
    </div>
  );
}
