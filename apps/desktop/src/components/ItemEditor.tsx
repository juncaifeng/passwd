import { useState, useEffect } from "react";
import { api, type Item } from "../lib/tauri";
import { useVault } from "../stores/vault";

interface Props {
  itemId: string | null;
  onClose: () => void;
}

export function ItemEditor({ itemId, onClose }: Props) {
  const refreshItems = useVault((s) => s.refreshItems);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [notes, setNotes] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (itemId) {
      api.getItem(itemId).then((item) => {
        if (item) {
          setTitle(item.title);
          setUrl(item.url || "");
          setUsername(item.username || "");
          setPassword(item.password || "");
          setNotes(item.notes || "");
        }
      });
    } else {
      setTitle(""); setUrl(""); setUsername(""); setPassword(""); setNotes("");
    }
  }, [itemId]);

  const handleSave = async () => {
    setLoading(true);
    if (itemId) {
      await api.updateItem({
        id: itemId, title, url: url || null, username: username || null,
        password: password || null, notes: notes || null, totp_secret: null,
        custom_fields: null, category_id: null, icon: null, favorite: false,
        created_at: 0, updated_at: 0,
      });
    } else {
      await api.addItem({ title, url: url || undefined, username: username || undefined, password: password || undefined, notes: notes || undefined });
    }
    await refreshItems();
    setLoading(false);
    onClose();
  };

  const handleDelete = async () => {
    if (itemId && confirm("确认删除？")) {
      await api.deleteItem(itemId);
      await refreshItems();
      onClose();
    }
  };

  const generatePassword = () => {
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*";
    let p = "";
    for (let i = 0; i < 20; i++) p += chars[Math.floor(Math.random() * chars.length)];
    setPassword(p);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-zinc-800 p-4">
        <h2 className="text-lg font-medium">{itemId ? "编辑" : "新建"}</h2>
        <button onClick={onClose} className="text-zinc-500 hover:text-zinc-300">✕</button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <div>
          <label className="mb-1 block text-sm text-zinc-400">标题</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 outline-none focus:border-blue-500" />
        </div>
        <div>
          <label className="mb-1 block text-sm text-zinc-400">网址</label>
          <input value={url} onChange={(e) => setUrl(e.target.value)}
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 outline-none focus:border-blue-500" />
        </div>
        <div>
          <label className="mb-1 block text-sm text-zinc-400">用户名</label>
          <input value={username} onChange={(e) => setUsername(e.target.value)}
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 outline-none focus:border-blue-500" />
        </div>
        <div>
          <label className="mb-1 block text-sm text-zinc-400">密码</label>
          <div className="flex gap-2">
            <input
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="flex-1 rounded border border-zinc-700 bg-zinc-800 px-3 py-2 outline-none focus:border-blue-500"
            />
            <button onClick={() => setShowPassword(!showPassword)}
              className="rounded bg-zinc-700 px-3 py-2 text-sm hover:bg-zinc-600">
              {showPassword ? "隐藏" : "显示"}
            </button>
            <button onClick={generatePassword}
              className="rounded bg-zinc-700 px-3 py-2 text-sm hover:bg-zinc-600">
              生成
            </button>
          </div>
        </div>
        <div>
          <label className="mb-1 block text-sm text-zinc-400">备注</label>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4}
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 outline-none focus:border-blue-500" />
        </div>
      </div>
      <div className="flex justify-between border-t border-zinc-800 p-4">
        {itemId ? (
          <button onClick={handleDelete} className="rounded bg-red-900 px-4 py-2 text-sm text-red-300 hover:bg-red-800">
            删除
          </button>
        ) : <div />}
        <button onClick={handleSave} disabled={loading || !title}
          className="rounded bg-blue-600 px-6 py-2 font-medium hover:bg-blue-500 disabled:opacity-50">
          保存
        </button>
      </div>
    </div>
  );
}
