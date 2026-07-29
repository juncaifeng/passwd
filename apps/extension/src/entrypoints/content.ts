// Content Script 入口
//
// 职责：
// 1. 检测页面上的登录表单
// 2. 在密码字段旁注入 Passwd 图标
// 3. 响应 background 的填充指令
// 4. 通知 background 当前页面的表单状态
// 5. 自动填充：检测到表单后向 background 请求匹配密码，显示填充气泡或自动填充
// 6. 自动保存：表单提交时捕获凭据，显示"保存到 Passwd"气泡

import { defineContentScript } from "wxt/sandbox";
import { detectLoginForms, findPasswordFieldsForIcon } from "../content/detector";
import { fillAllForms, type FillPayload } from "../content/filler";
import { injectIconsToAllFields, removeAllIcons } from "../content/icon";
import { tryAutofill, invalidateCache, cleanupAutofill } from "../content/autofill";
import {
  attachSavePromptListeners,
  cleanupSavePrompt,
} from "../content/save-prompt";
import { removeAllBubbles } from "../content/inject-ui";
import {
  initTotpAutofill,
  tryTotpAutofill,
  invalidateTotpCache,
  cleanupTotpAutofill,
} from "../content/mfa-autofill";
import type {
  BackgroundToContentMessage,
  ContentToBackgroundMessage,
} from "../lib/messaging";
import type {
  PasswordMatch,
  SavePasswordData,
  TotpResponse,
  HasMfaResponse,
  GetTotpData,
} from "../types/messages";

function sendToBackground(msg: ContentToBackgroundMessage) {
  try {
    chrome.runtime.sendMessage(msg);
  } catch {
    // 忽略
  }
}

/** 异步向 background 请求并等待响应 */
function sendToBackgroundAsync<T>(msg: ContentToBackgroundMessage): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(msg, (resp: { ok: boolean; data?: T; error?: string }) => {
        const err = chrome.runtime.lastError;
        if (err) {
          reject(new Error(err.message));
          return;
        }
        if (!resp) {
          reject(new Error("background 未响应"));
          return;
        }
        if (!resp.ok) {
          reject(new Error(resp.error ?? "未知错误"));
          return;
        }
        resolve(resp.data as T);
      });
    } catch (e) {
      reject(e as Error);
    }
  });
}

function getCurrentUrl(): string {
  return location.href;
}

/** content → background 请求匹配密码 + 自动化设置 */
async function fetchAutofillData(): Promise<{
  matches: PasswordMatch[];
  settings: import("../lib/messaging").AutofillSettings;
} | null> {
  try {
    const url = getCurrentUrl();
    const r = await sendToBackgroundAsync<{
      matches: PasswordMatch[];
      settings: import("../lib/messaging").AutofillSettings;
    }>({ type: "request-autofill", url });
    return r;
  } catch {
    return null;
  }
}

/** content → background 请求匹配密码（复用 get-passwords 内部消息） */
async function fetchMatches(url: string): Promise<PasswordMatch[] | null> {
  try {
    const r = await sendToBackgroundAsync<{ matches: PasswordMatch[] }>({
      type: "get-passwords",
      url,
    } as any);
    return r?.matches ?? [];
  } catch {
    return null;
  }
}

/** content → background 查询当前 URL 是否有 MFA 配置 */
async function fetchHasMfa(url: string): Promise<HasMfaResponse | null> {
  try {
    const r = await sendToBackgroundAsync<HasMfaResponse>({
      type: "has-mfa",
      data: { url },
    });
    return r;
  } catch {
    return null;
  }
}

/** content → background 获取 TOTP 验证码 */
async function fetchTotp(data: GetTotpData): Promise<TotpResponse | null> {
  try {
    const r = await sendToBackgroundAsync<TotpResponse>({
      type: "get-totp",
      data,
    });
    return r;
  } catch {
    return null;
  }
}

/** content → background 获取自动化设置 */
async function fetchAutofillSettings(): Promise<import("../lib/messaging").AutofillSettings | null> {
  try {
    const r = await sendToBackgroundAsync<import("../lib/messaging").AutofillSettings>({
      type: "get-autofill-settings",
    });
    return r;
  } catch {
    return null;
  }
}

async function handleMessageFromBackground(
  msg: BackgroundToContentMessage,
  _sender: chrome.runtime.MessageSender,
): Promise<boolean> {
  switch (msg.type) {
    case "fill-form": {
      const forms = detectLoginForms();
      const payload: FillPayload = {
        username: msg.match.username,
        password: msg.match.password,
      };
      fillAllForms(forms, payload);
      return true;
    }
    case "show-toast": {
      showToast(msg.text, msg.tone ?? "info");
      return true;
    }
    case "query-current-url": {
      return true;
    }
    case "autofill-result": {
      // background 主动推送匹配结果（例如用户解锁后）
      invalidateCache(getCurrentUrl());
      invalidateTotpCache(getCurrentUrl());
      tryAutofill(getCurrentUrl(), async () => ({
        matches: msg.matches,
        settings: msg.settings,
      }));
      // 用户刚解锁，重新尝试 TOTP 自动填充
      tryTotpAutofill().catch(() => {});
      return true;
    }
  }
  return false;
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

// ===== 自动填充调度 =====
let autofillScheduled = false;
function scheduleAutofill() {
  if (autofillScheduled) return;
  autofillScheduled = true;
  // 延迟 300ms，避免 DOM 频繁变化时反复触发
  setTimeout(() => {
    autofillScheduled = false;
    const url = getCurrentUrl();
    if (!url) return;
    // 触发登录表单填充
    tryAutofill(url, fetchAutofillData).catch(() => {});
    // 触发 MFA / TOTP 填充（与登录填充并行，互不依赖）
    tryTotpAutofill().catch(() => {});
  }, 300);
}

function scanAndInject() {
  const fields = findPasswordFieldsForIcon();
  if (fields.length === 0) {
    // 没有密码字段：可能是 MFA 页面，仍触发 TOTP 检测
    scheduleAutofill();
    return;
  }

  // 注入图标
  injectIconsToAllFields(fields, {
    onClick: () => {
      sendToBackground({ type: "icon-clicked", origin: "icon" });
    },
  });

  // 通知 background 当前页面检测到表单
  sendToBackground({ type: "forms-detected", count: fields.length });

  // 触发自动填充检查
  scheduleAutofill();
}

// ===== 保存提示 =====
let detachSavePrompt: (() => void) | null = null;

function setupSavePrompt() {
  if (detachSavePrompt) return; // 已安装
  detachSavePrompt = attachSavePromptListeners({
    getSettings: async () => {
      try {
        const r = await sendToBackgroundAsync<
          import("../lib/messaging").AutofillSettings
        >({ type: "get-autofill-settings" });
        return r;
      } catch {
        return null;
      }
    },
    fetchMatches,
    savePassword: async (data: SavePasswordData) => {
      const r = await sendToBackgroundAsync<string>({
        type: "capture-save",
        data,
      });
      return r;
    },
    neverSaveOrigin: async (origin: string) => {
      try {
        await sendToBackgroundAsync({ type: "never-save-origin", origin });
      } catch {
        // 忽略
      }
    },
    getCurrentUrl,
  });
}

export default defineContentScript({
  matches: ["<all_urls>"],
  runAt: "document_idle",
  allFrames: false,
  main() {
    // 初始化 MFA / TOTP 自动填充模块
    initTotpAutofill({
      getCurrentUrl,
      getSettings: fetchAutofillSettings,
      hasMfa: fetchHasMfa,
      getTotp: fetchTotp,
    });

    // 初始扫描
    scanAndInject();

    // 监听 DOM 变化，处理 SPA 路由切换
    const observer = new MutationObserver(() => {
      scanAndInject();
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    // 监听 background 消息
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      const promise = handleMessageFromBackground(
        msg as BackgroundToContentMessage,
        sender,
      );
      promise.then((handled) => sendResponse({ handled }));
      return true; // 异步响应
    });

    // 监听 URL 变化（SPA 路由切换）— 重新触发自动填充
    let lastUrl = getCurrentUrl();
    const urlObserver = new MutationObserver(() => {
      const cur = getCurrentUrl();
      if (cur !== lastUrl) {
        lastUrl = cur;
        invalidateCache();
        invalidateTotpCache();
        scheduleAutofill();
      }
    });
    urlObserver.observe(document, { subtree: true, childList: true });

    // 安装保存提示监听
    setupSavePrompt();

    // 页面卸载时清理
    window.addEventListener("pagehide", () => {
      observer.disconnect();
      urlObserver.disconnect();
      removeAllIcons();
      removeAllBubbles();
      cleanupAutofill();
      cleanupTotpAutofill();
      cleanupSavePrompt();
      detachSavePrompt?.();
      detachSavePrompt = null;
    });
  },
});
