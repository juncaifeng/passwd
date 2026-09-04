import { type ItemSummary, isApiToken } from "../lib/tauri";
import { Star, Bot } from "lucide-react";
import { Favicon } from "./Favicon";

interface Props {
  item: ItemSummary;
  selected: boolean;
  onClick: () => void;
  onContextMenu?: (e: React.MouseEvent, item: ItemSummary) => void;
  onDragStart?: (e: React.DragEvent, item: ItemSummary) => void;
}

export function ItemListItem({ item, selected, onClick, onContextMenu, onDragStart }: Props) {
  const isToken = isApiToken(item.category_id);
  // 副标题：API Token 显示服务商名，否则显示用户名/域名
  const sub = isToken
    ? "API Token"
    : (item.username || (item.url ? safeHostname(item.url) : ""));

  return (
    <button
      type="button"
      className={`pm-list-row${selected ? " is-selected" : ""}`}
      onClick={onClick}
      onContextMenu={onContextMenu ? (e) => onContextMenu(e, item) : undefined}
      draggable={!!onDragStart}
      onDragStart={onDragStart ? (e) => onDragStart(e, item) : undefined}
    >
      {isToken ? (
        <div className="pm-favicon favicon-token-sm" aria-hidden="true">
          <Bot size={14} />
        </div>
      ) : (
        <Favicon title={item.title} url={item.url} />
      )}
      <div className="row-text">
        <div className="row-name">{item.title}</div>
        {sub && <div className="row-sub">{sub}</div>}
        {(item.tags?.length ?? 0) > 0 && (
          <div className="row-tags">
            {item.tags!.slice(0, 2).map((t) => (
              <span key={t} className="row-tag">#{t}</span>
            ))}
            {item.tags!.length > 2 && (
              <span className="row-tag row-tag-more">+{item.tags!.length - 2}</span>
            )}
          </div>
        )}
      </div>
      <span className={`row-star${item.favorite ? " is-filled" : ""}`}>
        <Star
          fill={item.favorite ? "currentColor" : "none"}
          stroke="currentColor"
          strokeWidth={2}
        />
      </span>
    </button>
  );
}

function safeHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}
