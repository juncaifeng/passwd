import { useState } from "react";
import { useVault } from "../stores/vault";
import { api } from "../lib/tauri";
import { ItemListItem } from "../components/ItemListItem";
import { ItemEditor } from "../components/ItemEditor";

export function Main() {
  const items = useVault((s) => s.items);
  const refreshItems = useVault((s) => s.refreshItems);
  const lock = useVault((s) => s.lock);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const handleSearch = async (q: string) => {
    setQuery(q);
    if (q) {
      const results = await api.searchItems(q);
      useVault.setState({ items: results });
    } else {
      await refreshItems();
    }
  };

  return (
    <div className="flex h-screen">
      {/* 侧边栏 */}
      <div className="flex w-80 flex-col border-r border-zinc-800">
        <div className="space-y-2 border-b border-zinc-800 p-3">
          <input
            value={query}
            onChange={(e) => handleSearch(e.target.value)}
            placeholder="搜索..."
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-sm outline-none focus:border-blue-500"
          />
          <button
            onClick={() => { setSelectedId(null); setEditing(true); }}
            className="w-full rounded bg-blue-600 px-3 py-1.5 text-sm font-medium hover:bg-blue-500"
          >
            + 新建密码
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {items.map((item) => (
            <ItemListItem key={item.id} item={item} onClick={() => { setSelectedId(item.id); setEditing(true); }} />
          ))}
          {items.length === 0 && (
            <p className="p-4 text-center text-sm text-zinc-600">暂无密码条目</p>
          )}
        </div>
        <div className="border-t border-zinc-800 p-3">
          <button onClick={lock} className="w-full rounded bg-zinc-800 px-3 py-1.5 text-sm hover:bg-zinc-700">
            锁定
          </button>
        </div>
      </div>
      {/* 编辑器区 */}
      <div className="flex-1">
        {editing ? (
          <ItemEditor itemId={selectedId} onClose={() => setEditing(false)} />
        ) : (
          <div className="flex h-full items-center justify-center text-zinc-600">
            选择或新建密码条目
          </div>
        )}
      </div>
    </div>
  );
}
