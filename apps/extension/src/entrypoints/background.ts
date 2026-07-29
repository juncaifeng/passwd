// Background Service Worker
//
// 职责：
// 1. 维护与桌面端的 Native Messaging 长连接
// 2. 管理会话令牌（chrome.storage.session，5 分钟 TTL）
// 3. 处理来自 popup/content 的消息
// 4. 注册右键菜单"填充密码"
// 5. 剪贴板自动清空

import { defineBackground } from "wxt/sandbox";
import { sendNative, disconnectNative } from "../lib/native";
import { copyWithAutoClear } from "../lib/clipboard";
import {
  type InternalRequest,
  type InternalResponse,
  type SessionStatus,
  type DesktopState,
  type AutofillSettings,
  DEFAULT_AUTOFILL_SETTINGS,
  ok,
  fail,
} from "../lib/messaging";
import type {
  HandshakeResponse,
  PasswordMatch,
  ItemSummary,
  SavePasswordData,
  GeneratePasswordData,
  GeneratePasswordResponse,
  StatusResponse,
  TotpResponse,
  HasMfaResponse,
  GetTotpData,
  HasMfaData,
} from "../types/messages";

// ====== 会话状态（内存） ======
const SESSION_TTL_MS = 5 * 60 * 1000; // 5 分钟
const STORAGE_KEY = "passwd_session";

interface SessionState {
  token: string | null;
  expiresAt: number; // epoch ms
  desktopState: DesktopState;
  desktopVersion: string;
  capabilities: string[];
}

let state: SessionState = {
  token: null,
  expiresAt: 0,
  desktopState: "unknown",
  desktopVersion: "",
  capabilities: [],
};

// TTL 定时器
let ttlTimer: ReturnType<typeof setInterval> | null = null;

async function persistState() {
  try {
    await chrome.storage.session.set({ [STORAGE_KEY]: state });
  } catch {
    // 忽略
  }
}

async function loadState() {
  try {
    const data = await chrome.storage.session.get(STORAGE_KEY);
    const saved = data[STORAGE_KEY] as SessionState | undefined;
    if (saved) {
      state = saved;
      // 检查是否过期
      if (state.token && Date.now() > state.expiresAt) {
        await clearSession();
      } else if (state.token) {
        startTtlTimer();
      }
    }
  } catch {
    // 忽略
  }
}

async function clearSession() {
  state = {
    token: null,
    expiresAt: 0,
    desktopState: state.desktopState === "running-unlocked" ? "running-locked" : state.desktopState,
    desktopVersion: state.desktopVersion,
    capabilities: state.capabilities,
  };
  if (ttlTimer) {
    clearInterval(ttlTimer);
    ttlTimer = null;
  }
  await persistState();
}

function startTtlTimer() {
  if (ttlTimer) clearInterval(ttlTimer);
  // 每秒检查一次是否过期
  ttlTimer = setInterval(async () => {
    if (state.token && Date.now() > state.expiresAt) {
      await clearSession();
    }
  }, 1000);
}

function refreshTtl() {
  if (state.token) {
    state.expiresAt = Date.now() + SESSION_TTL_MS;
    persistState();
  }
}

// ====== 自动化设置持久化（chrome.storage.local） ======
const AUTOFILL_SETTINGS_KEY = "passwd_autofill_settings";
let cachedSettings: AutofillSettings | null = null;

async function loadAutofillSettings(): Promise<AutofillSettings> {
  if (cachedSettings) return cachedSettings;
  try {
    const data = await chrome.storage.local.get(AUTOFILL_SETTINGS_KEY);
    const saved = data[AUTOFILL_SETTINGS_KEY] as AutofillSettings | undefined;
    cachedSettings = saved
      ? { ...DEFAULT_AUTOFILL_SETTINGS, ...saved }
      : { ...DEFAULT_AUTOFILL_SETTINGS };
  } catch {
    cachedSettings = { ...DEFAULT_AUTOFILL_SETTINGS };
  }
  return cachedSettings;
}

async function saveAutofillSettings(settings: AutofillSettings): Promise<void> {
  cachedSettings = settings;
  await chrome.storage.local.set({ [AUTOFILL_SETTINGS_KEY]: settings });
}

// ====== 桌面端握手 =====
async function doHandshake(): Promise<HandshakeResponse> {
  const resp = await sendNative<HandshakeResponse>("handshake", {
    origin: "extension",
  });
  if (resp.status !== "ok" || !resp.data) {
    throw new Error(resp.error ?? "handshake failed");
  }
  return resp.data;
}

async function ensureHandshake(): Promise<void> {
  // 如果状态未知，先握手
  if (state.desktopState === "unknown") {
    try {
      const info = await doHandshake();
      state.desktopState = info.unlocked ? "running-unlocked" : "running-locked";
      state.desktopVersion = info.desktop_version;
      state.capabilities = info.capabilities ?? [];
      await persistState();
    } catch (e) {
      state.desktopState = "missing";
      state.desktopVersion = "";
      await persistState();
      throw e;
    }
  }
}

// ====== 消息处理 ======
async function handleRequest(req: InternalRequest): Promise<InternalResponse> {
  try {
    switch (req.type) {
      case "handshake": {
        // 强制重新握手
        state.desktopState = "unknown";
        try {
          await ensureHandshake();
        } catch {
          // 已经设为 missing
        }
        return ok<SessionStatus>({
          desktopState: state.desktopState,
          desktopVersion: state.desktopVersion,
          unlocked: !!state.token,
          capabilities: state.capabilities,
        });
      }

      // ====== 自动化设置 ======
      case "get-autofill-settings": {
        const settings = await loadAutofillSettings();
        return ok(settings);
      }

      case "set-autofill-settings": {
        await saveAutofillSettings(req.settings);
        return ok({ saved: true });
      }

      case "never-save-origin": {
        const settings = await loadAutofillSettings();
        if (!settings.neverSaveOrigins.includes(req.origin)) {
          settings.neverSaveOrigins.push(req.origin);
          await saveAutofillSettings(settings);
        }
        return ok({ added: true });
      }

      // ====== 自动填充查询（content script 调用） ======
      case "request-autofill": {
        // 未解锁 → 返回 null（让 content 不显示气泡）
        if (!state.token) {
          const settings = await loadAutofillSettings();
          // 未解锁也返回设置，让 content 决定是否提示用户解锁
          return ok({ matches: [], settings });
        }
        refreshTtl();
        const resp = await sendNative<{ matches: PasswordMatch[] }>(
          "get_password",
          { url: req.url },
          state.token,
        );
        const settings = await loadAutofillSettings();
        if (resp.status === "ok" && resp.data) {
          return ok({ matches: resp.data.matches ?? [], settings });
        }
        return ok({ matches: [], settings });
      }

      // ====== 表单提交捕获保存 ======
      case "capture-save": {
        // 直接复用 save-password 逻辑（带 token 检查）
        if (!state.token) {
          return fail("未解锁");
        }
        refreshTtl();
        const resp = await sendNative<{ id: string }>(
          "save_password",
          req.data,
          state.token,
        );
        if (resp.status === "ok" && resp.data) {
          return ok(resp.data.id);
        }
        return fail(resp.error ?? "保存失败");
      }

      case "get-status": {
        try {
          await ensureHandshake();
        } catch {
          // missing
        }
        // 检查 token 过期
        if (state.token && Date.now() > state.expiresAt) {
          await clearSession();
        }
        return ok<SessionStatus>({
          desktopState: state.desktopState,
          desktopVersion: state.desktopVersion,
          unlocked: !!state.token,
          capabilities: state.capabilities,
        });
      }

      case "unlock": {
        await ensureHandshake();
        if (state.desktopState === "missing") {
          return fail("桌面端未运行");
        }
        const resp = await sendNative<{ unlocked: boolean }>(
          "unlock",
          { password: req.password },
        );
        if (resp.status === "ok" && resp.session_token) {
          state.token = resp.session_token;
          state.desktopState = "running-unlocked";
          state.expiresAt = Date.now() + SESSION_TTL_MS;
          await persistState();
          startTtlTimer();
          return ok({ unlocked: true });
        }
        return fail(resp.error ?? "解锁失败");
      }

      case "lock": {
        if (state.token) {
          try {
            await sendNative("lock", {}, state.token);
          } catch {
            // 忽略
          }
        }
        await clearSession();
        return ok({ locked: true });
      }

      case "get-passwords": {
        if (!state.token) {
          return fail("未解锁");
        }
        refreshTtl();
        const resp = await sendNative<{ matches: PasswordMatch[] }>(
          "get_password",
          { url: req.url },
          state.token,
        );
        if (resp.status === "ok" && resp.data) {
          return ok(resp.data.matches ?? []);
        }
        return fail(resp.error ?? "查询失败");
      }

      case "list-passwords": {
        if (!state.token) {
          return fail("未解锁");
        }
        refreshTtl();
        const data = req.url ? { url: req.url } : {};
        const resp = await sendNative<{ matches: ItemSummary[] }>(
          "list_passwords",
          data,
          state.token,
        );
        if (resp.status === "ok" && resp.data) {
          return ok(resp.data.matches ?? []);
        }
        return fail(resp.error ?? "查询失败");
      }

      case "save-password": {
        if (!state.token) {
          return fail("未解锁");
        }
        refreshTtl();
        const resp = await sendNative<{ id: string }>(
          "save_password",
          req.data,
          state.token,
        );
        if (resp.status === "ok" && resp.data) {
          return ok(resp.data.id);
        }
        return fail(resp.error ?? "保存失败");
      }

      case "generate-password": {
        if (!state.token) {
          return fail("未解锁");
        }
        refreshTtl();
        const resp = await sendNative<GeneratePasswordResponse>(
          "generate_password",
          req.opts ?? {},
          state.token,
        );
        if (resp.status === "ok" && resp.data) {
          return ok(resp.data);
        }
        return fail(resp.error ?? "生成失败");
      }

      case "fill-current-tab": {
        // 查找当前激活的 tab，发送 fill-form 给 content script
        const [tab] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        if (!tab?.id) {
          return fail("找不到当前标签页");
        }
        try {
          await chrome.tabs.sendMessage(tab.id, {
            type: "fill-form",
            match: req.match,
          });
          return ok({ filled: true });
        } catch (e) {
          return fail(
            "无法填充此页面（可能未注入 content script）: " +
              (e as Error).message,
          );
        }
      }

      case "copy-text": {
        await copyWithAutoClear(req.text);
        return ok({ copied: true });
      }

      case "open-desktop": {
        // 通过 native messaging 通知桌面端启动，或显示桌面端窗口
        // 实际上桌面端通常由用户手动启动，这里给出提示
        return fail("请手动启动桌面端 Passwd 应用");
      }

      // ====== MFA / TOTP hooks ======
      case "get-totp": {
        if (!state.token) {
          return fail("未解锁");
        }
        refreshTtl();
        // 透传给桌面端 native messaging
        const resp = await sendNative<TotpResponse>(
          "get_totp",
          req.data,
          state.token,
        );
        if (resp.status === "ok" && resp.data) {
          return ok(resp.data);
        }
        return fail(resp.error ?? "获取 TOTP 失败");
      }

      case "has-mfa": {
        if (!state.token) {
          // 未解锁时返回 has_mfa=false，不阻塞页面
          return ok<HasMfaResponse>({ has_mfa: false, count: 0, items: [] });
        }
        refreshTtl();
        const resp = await sendNative<HasMfaResponse>(
          "has_mfa",
          req.data,
          state.token,
        );
        if (resp.status === "ok" && resp.data) {
          return ok(resp.data);
        }
        return fail(resp.error ?? "查询 MFA 失败");
      }

      case "get-current-tab": {
        const [tab] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        return ok({
          url: tab?.url ?? null,
          title: tab?.title ?? null,
        });
      }

      default: {
        return fail("unknown request type");
      }
    }
  } catch (e) {
    return fail((e as Error).message);
  }
}

// ====== 右键菜单 ======
function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "passwd-fill-current",
      title: "Passwd · 在此填充密码",
      contexts: ["editable"],
    });
    chrome.contextMenus.create({
      id: "passwd-fill-page",
      title: "Passwd · 填充当前页面",
      contexts: ["page"],
    });
    chrome.contextMenus.create({
      id: "passwd-copy-password",
      title: "Passwd · 复制密码",
      contexts: ["page"],
    });
    chrome.contextMenus.create({
      id: "passwd-copy-username",
      title: "Passwd · 复制用户名",
      contexts: ["page"],
    });
  });
}

function setupContextMenuHandler() {
  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    if (!tab?.id) return;
    if (!state.token) {
      // 未解锁，打开 popup
      try {
        await chrome.action.openPopup?.();
      } catch {
        // 旧版本不支持
      }
      return;
    }

    // 获取当前 URL 匹配的密码
    const url = tab.url;
    if (!url) return;
    try {
      const resp = await sendNative<{ matches: PasswordMatch[] }>(
        "get_password",
        { url },
        state.token,
      );
      const matches = resp.data?.matches ?? [];
      if (matches.length === 0) {
        chrome.tabs.sendMessage(tab.id, {
          type: "show-toast",
          text: "未找到匹配的密码",
          tone: "error",
        });
        return;
      }
      const first = matches[0];
      switch (info.menuItemId) {
        case "passwd-fill-current":
        case "passwd-fill-page":
          await chrome.tabs.sendMessage(tab.id, {
            type: "fill-form",
            match: first,
          });
          break;
        case "passwd-copy-password":
          if (first.password) await copyWithAutoClear(first.password);
          break;
        case "passwd-copy-username":
          if (first.username) await copyWithAutoClear(first.username);
          break;
      }
      refreshTtl();
    } catch (e) {
      chrome.tabs.sendMessage(tab.id, {
        type: "show-toast",
        text: (e as Error).message,
        tone: "error",
      });
    }
  });
}

// ====== 来自 popup/content 的消息处理 ======
function setupRuntimeListener() {
  chrome.runtime.onMessage.addListener(
    (msg: { type: string; [k: string]: unknown }, sender, sendResponse) => {
      // 区分内部 content 消息
      if (msg.type === "icon-clicked") {
        // 用户点击了页面上的 Passwd 图标
        // 由于 SW 无法直接打开 popup，我们通过 openPopup() 尝试（Chrome 127+）
        chrome.action.openPopup?.().catch(() => {
          // 失败时通知 content 显示提示
          if (sender.tab?.id) {
            chrome.tabs.sendMessage(sender.tab.id, {
              type: "show-toast",
              text: "请点击工具栏 Passwd 图标",
              tone: "info",
            });
          }
        });
        sendResponse({ handled: true });
        return true;
      }

      if (msg.type === "forms-detected") {
        // 可以在这里更新扩展图标状态
        sendResponse({ handled: true });
        return true;
      }

      if (msg.type === "save-detected") {
        // 用户在页面提交了登录表单，提示保存
        // 转发到 popup（如果打开）
        chrome.runtime.sendMessage({
          type: "save-suggestion",
          data: msg.data,
        }).catch(() => {});
        sendResponse({ handled: true });
        return true;
      }

      // 其他消息走 InternalRequest 处理
      if (typeof msg === "object" && msg && "type" in msg) {
        handleRequest(msg as InternalRequest)
          .then((resp) => sendResponse(resp))
          .catch((e) => sendResponse(fail((e as Error).message)));
        return true; // 异步响应
      }

      return false;
    },
  );
}

// ====== SW 启动 ======
export default defineBackground(() => {
  loadState().then(() => {
    setupContextMenus();
    setupContextMenuHandler();
    setupRuntimeListener();
    // 启动时尝试握手（非阻塞）
    ensureHandshake().catch(() => {
      // 桌面端可能未运行
    });
  });

  // SW 即将销毁时清理
  // 注意：无法监听 SW 销毁事件，状态由 chrome.storage.session 持久化
});
