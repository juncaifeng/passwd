// 表单提交捕获模块
//
// 监听登录表单的 submit 事件 + password 字段的 Enter 键
// 捕获用户名/密码后：
// 1. 与已存条目比对（通过 background）
//    - 完全一致 → 不提示
//    - 已有 username 但密码不同 → 显示"更新"气泡
//    - 全新条目 → 显示"保存"气泡
// 2. 用户确认后通过 background 保存
// 3. 用户点"永不" → 加入 neverSaveOrigins
//
// 去抖：同一表单 + 同一 username/password 组合 5 分钟内只提示一次

import { detectLoginForms } from "./detector";
import { showSavePrompt, removeAllBubbles } from "./inject-ui";
import type { PasswordMatch, SavePasswordData } from "../types/messages";
import type { AutofillSettings } from "../lib/messaging";

interface RecentlyPrompted {
  key: string;
  at: number;
}
const recentPrompts: RecentlyPrompted[] = [];
const PROMPT_COOLDOWN_MS = 5 * 60 * 1000;

function pruneOldPrompts() {
  const now = Date.now();
  for (let i = recentPrompts.length - 1; i >= 0; i--) {
    if (now - recentPrompts[i].at > PROMPT_COOLDOWN_MS) {
      recentPrompts.splice(i, 1);
    }
  }
}

function isRecentlyPrompted(key: string): boolean {
  pruneOldPrompts();
  return recentPrompts.some((p) => p.key === key);
}

function markPrompted(key: string) {
  pruneOldPrompts();
  recentPrompts.push({ key, at: Date.now() });
}

/**
 * 注册表单提交监听
 * @returns 清理函数（在 pagehide 时调用）
 */
export function attachSavePromptListeners(opts: {
  getSettings: () => Promise<AutofillSettings | null>;
  fetchMatches: (url: string) => Promise<PasswordMatch[] | null>;
  savePassword: (data: SavePasswordData) => Promise<string | null>;
  neverSaveOrigin: (origin: string) => Promise<void>;
  getCurrentUrl: () => string;
}): () => void {
  const cleanups: Array<() => void> = [];

  const handleSubmit = (form: HTMLFormElement) => {
    return async (e: Event) => {
      try {
        await processFormSubmit(form, opts);
      } catch (err) {
        console.warn("Passwd save-prompt failed:", err);
      }
    };
  };

  const onMutation = () => {
    const forms = detectLoginForms();
    for (const f of forms) {
      if (!f.form) continue;
      if ((f.form as any).__passwdSubmitBound) continue;
      (f.form as any).__passwdSubmitBound = true;
      const handler = handleSubmit(f.form);
      f.form.addEventListener("submit", handler, { capture: false });
      cleanups.push(() => {
        f.form?.removeEventListener("submit", handler);
        (f.form as any).__passwdSubmitBound = false;
      });
    }
  };

  // 初次扫描
  onMutation();
  // 后续 DOM 变化（SPA）
  const observer = new MutationObserver(() => onMutation());
  observer.observe(document.body, { childList: true, subtree: true });
  cleanups.push(() => observer.disconnect());

  return () => {
    cleanups.forEach((fn) => fn());
  };
}

async function processFormSubmit(
  form: HTMLFormElement,
  opts: {
    getSettings: () => Promise<AutofillSettings | null>;
    fetchMatches: (url: string) => Promise<PasswordMatch[] | null>;
    savePassword: (data: SavePasswordData) => Promise<string | null>;
    neverSaveOrigin: (origin: string) => Promise<void>;
    getCurrentUrl: () => string;
  },
) {
  const settings = await opts.getSettings();
  if (!settings || !settings.promptSaveOnSubmit) return;

  const url = opts.getCurrentUrl();
  if (!url) return;
  let origin = "";
  try {
    origin = new URL(url).origin;
  } catch {
    return;
  }
  if (settings.neverSaveOrigins.includes(origin)) return;

  // 找表单里的用户名和密码字段
  const detected = detectLoginForms().find((f) => f.form === form);
  if (!detected) return;

  const username = detected.usernameField?.value?.trim() || "";
  const password = detected.passwordField?.value || "";
  if (!password) return; // 没密码不提示

  // 去重 key：origin + username + 密码前 4 位（避免明文记录）
  const pwdPrefix = password.slice(0, 4);
  const dedupKey = `${origin}|${username}|${pwdPrefix}`;
  if (isRecentlyPrompted(dedupKey)) return;

  // 拉取已存匹配
  let matches: PasswordMatch[] = [];
  try {
    const r = await opts.fetchMatches(url);
    if (r) matches = r;
  } catch {
    // 拉取失败（可能未解锁）→ 跳过
    return;
  }

  // 比对：找 username 完全相同的条目
  const existing = matches.find(
    (m) => (m.username ?? "").toLowerCase() === username.toLowerCase(),
  );

  if (existing && existing.password === password) {
    // 完全一致，不提示
    return;
  }

  // 找一个锚点字段
  const anchor = detected.passwordField;
  if (!anchor.getClientRects().length) return;

  markPrompted(dedupKey);

  const saveData: SavePasswordData = {
    title: await deriveTitle(url),
    url,
    username: username || undefined,
    password,
  };

  showSavePrompt({
    anchor,
    title: existing ? "更新密码？" : "保存密码？",
    subtitle: existing
      ? "检测到此账号的密码已更改"
      : origin,
    username: username || null,
    isNew: !existing,
    onSave: async () => {
      try {
        await opts.savePassword(saveData);
        // 简单 toast
        showToast(existing ? "已更新" : "已保存", "success");
      } catch (e) {
        showToast("保存失败：" + (e as Error).message, "error");
      }
    },
    onNever: async () => {
      try {
        await opts.neverSaveOrigin(origin);
        showToast("已加入永不保存列表", "info");
      } catch {
        // 忽略
      }
    },
  });
}

async function deriveTitle(url: string): Promise<string> {
  try {
    const u = new URL(url);
    const host = u.hostname;
    // 取主域名前缀
    const parts = host.split(".");
    if (parts.length >= 2) {
      const main = parts[parts.length - 2];
      return main.charAt(0).toUpperCase() + main.slice(1);
    }
    return host;
  } catch {
    return document.title || "新条目";
  }
}

function showToast(text: string, tone: "info" | "success" | "error") {
  const toast = document.createElement("div");
  toast.className = "passwd-toast";
  toast.dataset.tone = tone;
  toast.textContent = text;
  toast.style.cssText = [
    "position:fixed",
    "top:16px",
    "right:16px",
    "z-index:2147483647",
    "background:#1f222b",
    "color:#fff",
    "padding:8px 12px",
    "border-radius:6px",
    "font:13px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif",
    "box-shadow:0 4px 16px rgba(0,0,0,0.2)",
    "max-width:280px",
    tone === "success" ? "background:#2f9e64" : "",
    tone === "error" ? "background:#d93434" : "",
  ].join(";");
  document.documentElement.appendChild(toast);
  setTimeout(() => {
    toast.style.transition = "opacity 200ms";
    toast.style.opacity = "0";
    setTimeout(() => toast.remove(), 200);
  }, 2000);
}

/** 清理（页面卸载时调用） */
export function cleanupSavePrompt() {
  recentPrompts.length = 0;
  removeAllBubbles();
}
