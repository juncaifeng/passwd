// 内联气泡 UI
//
// 在密码字段附近注入两种气泡：
// 1. FillPromptBubble：检测到表单且有匹配密码时，显示"使用 Passwd 填充"
// 2. SavePromptBubble：表单提交时捕获凭据，询问"保存到 Passwd？"
//
// 设计参考 1Password / Bitwarden 的内联提示

export type BubbleKind = "fill" | "save";

export interface BubbleHandle {
  remove: () => void;
}

const BUBBLE_CLASS = "passwd-inline-bubble";
const BUBBLE_CLASS_FILL = "passwd-inline-bubble-fill";
const BUBBLE_CLASS_SAVE = "passwd-inline-bubble-save";

const BUBBLE_BASE_CSS = [
  "position:absolute",
  "z-index:2147483647",
  "background:#1f222b",
  "color:#fff",
  "border-radius:8px",
  "box-shadow:0 8px 24px rgba(0,0,0,0.18)",
  "font:13px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif",
  "padding:10px 12px",
  "min-width:240px",
  "max-width:320px",
  "pointer-events:auto",
  "opacity:0",
  "transform:translateY(-4px)",
  "transition:opacity 150ms,transform 150ms",
];

function show(el: HTMLElement) {
  requestAnimationFrame(() => {
    el.style.opacity = "1";
    el.style.transform = "translateY(0)";
  });
}

function ensureContainer(): HTMLDivElement {
  let c = document.getElementById(
    "passwd-bubble-container",
  ) as HTMLDivElement | null;
  if (!c) {
    c = document.createElement("div");
    c.id = "passwd-bubble-container";
    c.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
    document.documentElement.appendChild(c);
  }
  return c;
}

function positionNear(anchor: HTMLElement, bubble: HTMLElement) {
  const rect = anchor.getBoundingClientRect();
  const bubbleRect = bubble.getBoundingClientRect();
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;

  // 默认放在 anchor 下方
  let top = rect.bottom + window.scrollY + 6;
  let left = rect.left + window.scrollX;

  // 如果下方空间不足，放上方
  if (rect.bottom + bubbleRect.height + 12 > viewportH) {
    top = rect.top + window.scrollY - bubbleRect.height - 6;
  }
  // 横向越界调整
  if (left + bubbleRect.width > viewportW - 8) {
    left = viewportW - bubbleRect.width - 8;
  }
  if (left < 8) left = 8;

  bubble.style.top = `${top}px`;
  bubble.style.left = `${left}px`;
}

/** 创建按钮 */
function makeBtn(
  text: string,
  opts: { primary?: boolean; danger?: boolean } = {},
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = text;
  btn.style.cssText = [
    "border:none",
    "cursor:pointer",
    "padding:6px 12px",
    "border-radius:5px",
    "font:inherit",
    "font-weight:500",
    "transition:background 100ms",
  ].join(";");

  if (opts.primary) {
    btn.style.background = "#2550e4";
    btn.style.color = "#fff";
    btn.addEventListener("mouseenter", () => (btn.style.background = "#1d44c0"));
    btn.addEventListener("mouseleave", () => (btn.style.background = "#2550e4"));
  } else if (opts.danger) {
    btn.style.background = "transparent";
    btn.style.color = "#ff6b6b";
    btn.addEventListener("mouseenter", () => (btn.style.background = "rgba(255,107,107,0.12)"));
    btn.addEventListener("mouseleave", () => (btn.style.background = "transparent"));
  } else {
    btn.style.background = "rgba(255,255,255,0.08)";
    btn.style.color = "#fff";
    btn.addEventListener("mouseenter", () => (btn.style.background = "rgba(255,255,255,0.16)"));
    btn.addEventListener("mouseleave", () => (btn.style.background = "rgba(255,255,255,0.08)"));
  }
  return btn;
}

/** 关闭按钮（×） */
function makeCloseBtn(): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = "×";
  btn.style.cssText = [
    "position:absolute",
    "top:4px",
    "right:6px",
    "border:none",
    "background:transparent",
    "color:#9aa0aa",
    "font-size:16px",
    "cursor:pointer",
    "line-height:1",
    "padding:2px 4px",
  ].join(";");
  btn.addEventListener("mouseenter", () => (btn.style.color = "#fff"));
  btn.addEventListener("mouseleave", () => (btn.style.color = "#9aa0aa"));
  return btn;
}

/** 标题 + 描述 + 头像 */
function makeHeader(title: string, subtitle?: string): HTMLDivElement {
  const wrap = document.createElement("div");
  wrap.style.cssText = "display:flex;align-items:center;gap:8px;padding-right:16px;";

  const iconWrap = document.createElement("div");
  iconWrap.style.cssText = [
    "width:24px",
    "height:24px",
    "border-radius:5px",
    "background:#2550e4",
    "color:#fff",
    "display:flex",
    "align-items:center",
    "justify-content:center",
    "flex-shrink:0",
  ].join(";");
  iconWrap.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`;
  wrap.appendChild(iconWrap);

  const textWrap = document.createElement("div");
  textWrap.style.cssText = "flex:1;min-width:0;";
  const titleEl = document.createElement("div");
  titleEl.textContent = title;
  titleEl.style.cssText = "font-weight:600;font-size:13px;color:#fff;";
  textWrap.appendChild(titleEl);
  if (subtitle) {
    const sub = document.createElement("div");
    sub.textContent = subtitle;
    sub.style.cssText = "font-size:12px;color:#9aa0aa;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";
    textWrap.appendChild(sub);
  }
  wrap.appendChild(textWrap);
  return wrap;
}

// ===== 填充提示气泡 =====

export interface FillPromptOptions {
  anchor: HTMLElement;
  title: string;
  subtitle?: string;
  onFill: () => void;
  onDismiss?: () => void;
}

export function showFillPrompt(opts: FillPromptOptions): BubbleHandle {
  const bubble = document.createElement("div");
  bubble.className = `${BUBBLE_CLASS} ${BUBBLE_CLASS_FILL}`;
  bubble.style.cssText = BUBBLE_BASE_CSS.join(";");

  bubble.appendChild(makeHeader(opts.title, opts.subtitle));

  const btnRow = document.createElement("div");
  btnRow.style.cssText = "display:flex;gap:6px;margin-top:10px;";
  const fillBtn = makeBtn("填充", { primary: true });
  fillBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    opts.onFill();
    remove();
  });
  const dismissBtn = makeBtn("不填充");
  dismissBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    opts.onDismiss?.();
    remove();
  });
  btnRow.appendChild(fillBtn);
  btnRow.appendChild(dismissBtn);
  bubble.appendChild(btnRow);

  const closeBtn = makeCloseBtn();
  closeBtn.addEventListener("click", () => {
    opts.onDismiss?.();
    remove();
  });
  bubble.appendChild(closeBtn);

  const container = ensureContainer();
  container.appendChild(bubble);
  // 先 display 后定位
  positionNear(opts.anchor, bubble);
  show(bubble);

  function remove() {
    bubble.style.opacity = "0";
    bubble.style.transform = "translateY(-4px)";
    setTimeout(() => bubble.remove(), 160);
  }

  // 点击气泡外区域不关闭（避免误触），仅手动关闭
  return { remove };
}

// ===== 保存提示气泡 =====

export interface SavePromptOptions {
  anchor: HTMLElement;
  title: string;
  subtitle?: string;
  username?: string | null;
  isNew: boolean; // true=新建条目，false=更新已有条目
  onSave: () => void;
  onNever?: () => void; // 永不保存此站点
  onDismiss?: () => void;
}

export function showSavePrompt(opts: SavePromptOptions): BubbleHandle {
  const bubble = document.createElement("div");
  bubble.className = `${BUBBLE_CLASS} ${BUBBLE_CLASS_SAVE}`;
  bubble.style.cssText = BUBBLE_BASE_CSS.join(";");

  bubble.appendChild(
    makeHeader(opts.isNew ? "保存到 Passwd？" : "更新 Passwd 条目？", opts.subtitle),
  );

  if (opts.username) {
    const userRow = document.createElement("div");
    userRow.style.cssText = "margin-top:8px;padding:6px 8px;background:rgba(255,255,255,0.05);border-radius:5px;font-size:12px;color:#cdd1d8;";
    userRow.innerHTML = `<span style="color:#9aa0aa;">账号：</span><span style="font-family:ui-monospace,monospace;"></span>`;
    const userSpan = userRow.querySelector("span:last-child")!;
    userSpan.textContent = opts.username;
    bubble.appendChild(userRow);
  }

  const btnRow = document.createElement("div");
  btnRow.style.cssText = "display:flex;gap:6px;margin-top:10px;";
  const saveBtn = makeBtn(opts.isNew ? "保存" : "更新", { primary: true });
  saveBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    opts.onSave();
    remove();
  });
  const neverBtn = makeBtn("永不", { danger: true });
  neverBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    opts.onNever?.();
    remove();
  });
  const noBtn = makeBtn("不保存");
  noBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    opts.onDismiss?.();
    remove();
  });
  btnRow.appendChild(saveBtn);
  btnRow.appendChild(neverBtn);
  btnRow.appendChild(noBtn);
  bubble.appendChild(btnRow);

  const closeBtn = makeCloseBtn();
  closeBtn.addEventListener("click", () => {
    opts.onDismiss?.();
    remove();
  });
  bubble.appendChild(closeBtn);

  const container = ensureContainer();
  container.appendChild(bubble);
  positionNear(opts.anchor, bubble);
  show(bubble);

  function remove() {
    bubble.style.opacity = "0";
    bubble.style.transform = "translateY(-4px)";
    setTimeout(() => bubble.remove(), 160);
  }

  return { remove };
}

/** 移除所有已注入的气泡 */
export function removeAllBubbles() {
  document.querySelectorAll(`.${BUBBLE_CLASS}`).forEach((el) => el.remove());
}
