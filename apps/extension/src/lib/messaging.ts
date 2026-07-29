// 内部消息协议（popup ↔ background ↔ content script）
//
// 设计：popup 和 content script 都通过 chrome.runtime.sendMessage
// 与 background service worker 通信，background 统一管理：
// - Native Messaging Port
// - 会话令牌（chrome.storage.session）
// - 剪贴板自动清空
// - 右键菜单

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

// ====== 请求类型 ======
export type InternalRequest =
  | { type: "handshake" }
  | { type: "unlock"; password: string }
  | { type: "lock" }
  | { type: "get-status" }
  | { type: "get-passwords"; url: string }
  | { type: "list-passwords"; url?: string }
  | { type: "save-password"; data: SavePasswordData }
  | { type: "generate-password"; opts?: GeneratePasswordData }
  | { type: "fill-current-tab"; match: PasswordMatch }
  | { type: "copy-text"; text: string }
  | { type: "open-desktop" }
  | { type: "get-current-tab" }
  // 新增：自动化 hooks 相关
  | { type: "request-autofill"; url: string }
  | { type: "capture-save"; data: SavePasswordData }
  | { type: "get-autofill-settings" }
  | { type: "set-autofill-settings"; settings: AutofillSettings }
  | { type: "never-save-origin"; origin: string }
  // 新增：MFA / TOTP hooks
  | { type: "get-totp"; data: GetTotpData }
  | { type: "has-mfa"; data: HasMfaData };

// ====== 响应包装 ======
export interface InternalResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}

// ====== 业务数据类型 ======
export type {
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
};

// ====== 状态类型（popup 使用） ======
export type DesktopState =
  | "unknown"
  | "running-locked"
  | "running-unlocked"
  | "missing";

export interface SessionStatus {
  desktopState: DesktopState;
  desktopVersion: string;
  unlocked: boolean; // 插件会话是否有效
  capabilities: string[];
}

// ====== Background ↔ Content Script 消息 =====
export type BackgroundToContentMessage =
  | { type: "fill-form"; match: PasswordMatch }
  | { type: "query-current-url" }
  | { type: "show-toast"; text: string; tone?: "info" | "success" | "error" }
  | { type: "autofill-result"; matches: PasswordMatch[]; settings: AutofillSettings };

export type ContentToBackgroundMessage =
  | { type: "forms-detected"; count: number }
  | { type: "icon-clicked"; origin: "icon" }
  | { type: "request-matches" }
  | { type: "save-detected"; data: SavePasswordData }
  | { type: "request-autofill"; url: string }
  | { type: "capture-save"; data: SavePasswordData }
  | { type: "never-save-origin"; origin: string };

// ====== 自动化设置（持久化在 chrome.storage.local） ======
export interface AutofillSettings {
  /** 检测到匹配密码时自动填充（false 则仅显示提示气泡） */
  autoFillOnLoad: boolean;
  /** 表单提交时检测新凭据并询问保存 */
  promptSaveOnSubmit: boolean;
  /** 自动填充前需要解锁（true=已解锁才自动填充，false=未解锁也提示） */
  requireUnlocked: boolean;
  /** 永不保存的 origin 列表 */
  neverSaveOrigins: string[];
  /** 检测到 MFA/OTP 输入框时自动填充 TOTP 验证码 */
  autoFillTotp: boolean;
}

export const DEFAULT_AUTOFILL_SETTINGS: AutofillSettings = {
  autoFillOnLoad: false, // 默认不自动填充，仅显示气泡（用户控制）
  promptSaveOnSubmit: true,
  requireUnlocked: true,
  neverSaveOrigins: [],
  autoFillTotp: true, // 默认开启 TOTP 自动填充（用户体验更好）
};

// ====== 通信辅助函数 ======
export function sendToBackground<T = unknown>(
  req: InternalRequest,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(req, (resp: InternalResponse<T>) => {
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

export function ok<T>(data?: T): InternalResponse<T> {
  return { ok: true, data };
}

export function fail(error: string): InternalResponse<never> {
  return { ok: false, error };
}
