import { useState } from "react";
import { useVault } from "../stores/vault";

export function Setup() {
  const createVault = useVault((s) => s.createVault);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [mnemonic, setMnemonic] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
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
    const m = await createVault(password);
    if (m) {
      setMnemonic(m);
    } else {
      setError("创建失败");
    }
  };

  if (mnemonic) {
    return (
      <div className="flex h-screen items-center justify-center p-8">
        <div className="w-full max-w-2xl space-y-6">
          <div>
            <h2 className="text-xl font-bold text-amber-400">保存恢复密钥</h2>
            <p className="mt-2 text-sm text-zinc-400">
              这是你的 24 词恢复密钥。忘记主密码时可用它解锁。请离线保存，不会再次显示。
            </p>
          </div>
          <div className="rounded-lg border border-zinc-700 bg-zinc-800 p-4">
            <p className="font-mono text-sm leading-relaxed">{mnemonic}</p>
          </div>
          <div className="flex gap-3">
            <button
              onClick={() => { navigator.clipboard.writeText(mnemonic); setCopied(true); }}
              className="rounded bg-zinc-700 px-4 py-2 text-sm hover:bg-zinc-600"
            >
              {copied ? "已复制" : "复制"}
            </button>
            <button
              onClick={() => { window.location.reload(); }}
              className="rounded bg-blue-600 px-4 py-2 text-sm hover:bg-blue-500"
            >
              我已保存，进入应用
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen items-center justify-center p-8">
      <form onSubmit={handleSubmit} className="w-full max-w-sm space-y-4">
        <h1 className="text-2xl font-bold">创建密码库</h1>
        <p className="text-sm text-zinc-400">设置主密码，用于加密你的所有密码。</p>
        <div>
          <label className="mb-1 block text-sm text-zinc-400">主密码</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 outline-none focus:border-blue-500"
            autoFocus
          />
        </div>
        <div>
          <label className="mb-1 block text-sm text-zinc-400">确认主密码</label>
          <input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 outline-none focus:border-blue-500"
          />
        </div>
        {error && <p className="text-sm text-red-400">{error}</p>}
        <button type="submit" className="w-full rounded bg-blue-600 px-4 py-2 font-medium hover:bg-blue-500">
          创建
        </button>
      </form>
    </div>
  );
}
