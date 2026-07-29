// Passwd 图标注入
//
// 在密码字段右侧注入 Passwd 图标，点击后触发 popup 或内联提示
// 参考 1Password 的 UI：图标悬浮在输入框右侧

const ICON_CLASS = "passwd-field-icon";
const WRAPPER_CLASS = "passwd-field-wrapper";

const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`;

export interface IconOptions {
  onClick: () => void;
}

/** 在单个密码字段旁注入图标 */
export function injectIcon(field: HTMLInputElement, opts: IconOptions): () => void {
  if (field.dataset.passwdInjected === "1") {
    return () => {};
  }
  field.dataset.passwdInjected = "1";

  // 确保父元素是相对定位
  const parent = field.parentElement;
  if (!parent) return () => {};

  const wrapper = document.createElement("div");
  wrapper.className = WRAPPER_CLASS;
  wrapper.style.cssText = [
    "position:absolute",
    "right:8px",
    "top:50%",
    "transform:translateY(-50%)",
    "width:20px",
    "height:20px",
    "cursor:pointer",
    "z-index:2147483647",
    "pointer-events:auto",
    "display:flex",
    "align-items:center",
    "justify-content:center",
    "background:#2550e4",
    "color:#ffffff",
    "border-radius:4px",
    "opacity:0.85",
    "transition:opacity 100ms",
  ].join(";");

  wrapper.innerHTML = ICON_SVG;
  wrapper.querySelector("svg")?.setAttribute("style", "width:12px;height:12px");

  wrapper.addEventListener("mouseenter", () => {
    wrapper.style.opacity = "1";
  });
  wrapper.addEventListener("mouseleave", () => {
    wrapper.style.opacity = "0.85";
  });
  wrapper.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    opts.onClick();
  });

  // 父元素需要相对定位
  const computed = window.getComputedStyle(parent);
  if (computed.position === "static") {
    parent.style.position = "relative";
  }
  parent.appendChild(wrapper);

  return () => {
    wrapper.remove();
    delete field.dataset.passwdInjected;
  };
}

/** 注入图标到所有密码字段 */
export function injectIconsToAllFields(
  fields: HTMLInputElement[],
  opts: IconOptions,
): Array<() => void> {
  return fields.map((f) => injectIcon(f, opts));
}

/** 移除所有已注入的图标 */
export function removeAllIcons() {
  document.querySelectorAll(`.${WRAPPER_CLASS}`).forEach((el) => el.remove());
  document
    .querySelectorAll(`input[data-passwd-injected="1"]`)
    .forEach((el) => delete (el as HTMLInputElement).dataset.passwdInjected);
}
