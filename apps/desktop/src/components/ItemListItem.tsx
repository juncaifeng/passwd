import { type ItemSummary } from "../lib/tauri";

interface Props {
  item: ItemSummary;
  onClick: () => void;
}

export function ItemListItem({ item, onClick }: Props) {
  const domain = item.url ? (() => {
    try { return new URL(item.url).hostname; } catch { return item.url; }
  })() : "";

  return (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-zinc-800"
    >
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-zinc-700 text-sm font-medium uppercase">
        {item.title[0] || "?"}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-medium">{item.title}</span>
          {item.favorite && <span className="text-amber-400">★</span>}
        </div>
        <div className="truncate text-sm text-zinc-500">{item.username || domain}</div>
      </div>
    </button>
  );
}
