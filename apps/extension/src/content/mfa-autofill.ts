// MFA / TOTP 自动填充模块
//
// 与登录填充（autofill.ts）解耦：
// 登录填充在密码字段存在时触发；TOTP 填充在 OTP 输入框存在时触发。
//
// 工作流：
// 1. content script 在 DOM 扫描时调用 tryTotpAutofill()
// 2. 检测当前页面是否存在 MFA 输入框（mfa-detector.ts）
// 3. 若存在，向 background 请求 has_mfa（确认当前 URL 关联条目有 TOTP 配置）
// 4. 若 has_mfa=true，请求 get_totp 获取当前验证码
// 5. 根据 settings.autoFillTotp：
//    - true：直接填充
//    - false：显示"使用 Passwd 填充验证码"气泡
//
// 去重：同一 URL 仅触发一次（除非 invalidateCache）

import { detectMfaFields, fillMfaField, type DetectedMfaField } from "./mfa-detector";
import { showFillPrompt } from "./inject-ui";
import type {
  TotpResponse,
  HasMfaResponse,
  GetTotpData,
} from "../types/messages";
import type { AutofillSettings } from "../lib/messaging";

interface TotpAutofillCacheEntry {
  url: string;
  acted: boolean;
  settings?: AutofillSettings;
  hasMfa?: boolean;
  totp?: TotpResponse;
}

const cache = new Map<string, TotpAutofillCacheEntry>();

/** 由 content.ts 注入的依赖（避免循环引用） */
export interface TotpAutofillDeps {
  getCurrentUrl: () => string;
  getSettings: () => Promise<AutofillSettings | null>;
  hasMfa: (url: string) => Promise<HasMfaResponse | null>;
  getTotp: (data: GetTotpData) => Promise<TotpResponse | null>;
}

let deps: TotpAutofillDeps | null = null;

export function initTotpAutofill(d: TotpAutofillDeps) {
  deps = d;
}

/** 主入口：检测 MFA 输入框并尝试自动填充 TOTP */
export async function tryTotpAutofill(): Promise<void> {
  if (!deps) return;
  const url = deps.getCurrentUrl();
  if (!url) return;

  // 同 URL 仅处理一次（避免 SPA 频繁扫描）
  const cached = cache.get(url);
  if (cached && cached.acted) return;

  // 1) 检测 MFA 输入框
  const fields = detectMfaFields();
  if (fields.length === 0) return;

  // 2) 加载设置
  const settings = (await deps.getSettings()) ?? null;
  if (!settings) return;
  if (!settings.autoFillTotp) return; // 用户关闭了 TOTP 自动填充

  // 3) 查询当前 URL 是否需要 MFA
  const hasMfaResp = await deps.hasMfa(url);
  if (!hasMfaResp || !hasMfaResp.has_mfa) {
    // 没有关联的 TOTP 配置，不显示气泡（避免误扰）
    cache.set(url, { url, acted: true, settings, hasMfa: false });
    return;
  }

  // 4) 选取置信度最高的字段作为锚点
  const targetField = pickBestField(fields);
  if (!targetField) return;

  // 5) 缓存标记已处理
  cache.set(url, { url, acted: true, settings, hasMfa: true });

  // 6) 自动填充模式：直接获取 TOTP 并填充
  if (settings.autoFillTotp) {
    const totp = await deps.getTotp({ url });
    if (!totp || !totp.available || !totp.code) {
      // 未找到 TOTP 配置（可能 totp_secret 已删除）
      return;
    }
    const ok = fillMfaField(targetField, totp.code);
    if (ok) {
      // 不自动提交，让用户确认
      return;
    }
  }

  // 7) 提示模式：显示气泡，用户点击后填充
  showTotpFillPrompt(targetField, url);
}

/** 强制重新检查 */
export function invalidateTotpCache(url?: string) {
  if (url) {
    cache.delete(url);
  } else {
    cache.clear();
  }
}

/** 页面卸载时清理 */
export function cleanupTotpAutofill() {
  cache.clear();
}

// ====== 内部辅助 ======

function pickBestField(fields: DetectedMfaField[]): DetectedMfaField | null {
  if (fields.length === 0) return null;
  // 优先置信度高、可见、未填充的
  const order = { high: 0, medium: 1, low: 2 };
  const sorted = [...fields].sort((a, b) => {
    if (a.confidence !== b.confidence) {
      return order[a.confidence] - order[b.confidence];
    }
    // 多框优先（更明确是 MFA）
    if (a.isMultiBox !== b.isMultiBox) return a.isMultiBox ? -1 : 1;
    return 0;
  });
  // 跳过已经填了值的字段
  const empty = sorted.find((f) =>
    f.boxes.every((b) => !b.value || b.value.length === 0),
  );
  return empty ?? sorted[0];
}

function showTotpFillPrompt(field: DetectedMfaField, url: string) {
  const anchor = field.primary;
  const subtitle = field.isMultiBox
    ? `${field.digits} 位验证码 · 多框输入`
    : `${field.digits} 位验证码`;
  showFillPrompt({
    anchor,
    title: "使用 Passwd 填充验证码",
    subtitle,
    onFill: async () => {
      if (!deps) return;
      const totp = await deps.getTotp({ url });
      if (!totp || !totp.available || !totp.code) {
        // 通知用户
        try {
          chrome.runtime.sendMessage({
            type: "show-toast",
            text: "未找到此站点的 TOTP 配置",
            tone: "error",
          });
        } catch {
          // ignore
        }
        return;
      }
      fillMfaField(field, totp.code);
    },
  });
}
