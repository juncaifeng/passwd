// 自动填充模块
//
// 在页面加载完成、检测到登录表单后：
// 1. 向 background 请求当前 URL 匹配的密码（需已解锁）
// 2. 如果设置 autoFillOnLoad=true，直接自动填充
// 3. 否则显示"使用 Passwd 填充"内联气泡
// 4. 用户点击气泡后填充
//
// 去重：同一页面同一 URL 只触发一次

import { detectLoginForms } from "./detector";
import { fillAllForms } from "./filler";
import { showFillPrompt, removeAllBubbles } from "./inject-ui";
import type { PasswordMatch } from "../types/messages";
import type { AutofillSettings } from "../lib/messaging";

interface AutofillCacheEntry {
  url: string;
  matches: PasswordMatch[];
  settings: AutofillSettings;
  acted: boolean; // 是否已弹出气泡或已自动填充
}

const cache = new Map<string, AutofillCacheEntry>();

function getOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

/** 主入口：触发自动填充检查（由 content.ts 在检测到表单时调用） */
export async function tryAutofill(
  url: string,
  fetchMatches: () => Promise<{ matches: PasswordMatch[]; settings: AutofillSettings } | null>,
): Promise<void> {
  if (!url) return;
  const origin = getOrigin(url);
  if (!origin) return;

  // 已处理过，跳过
  const cached = cache.get(url);
  if (cached && cached.acted) return;

  const forms = detectLoginForms();
  if (forms.length === 0) return;

  const result = await fetchMatches();
  if (!result) return;
  const { matches, settings } = result;

  if (cache.has(url)) {
    cache.get(url)!.matches = matches;
    cache.get(url)!.settings = settings;
  } else {
    cache.set(url, { url, matches, settings, acted: false });
  }

  if (matches.length === 0) return;

  // 找一个可见的密码字段作为锚点
  const anchorField = forms.find((f) =>
    f.passwordField.getClientRects().length > 0,
  )?.passwordField;
  if (!anchorField) return;

  const first = matches[0];

  // 自动填充模式
  if (settings.autoFillOnLoad) {
    const filled = fillAllForms(forms, {
      username: first.username,
      password: first.password,
    });
    if (filled > 0) {
      cache.get(url)!.acted = true;
      // 不自动提交，让用户确认
      return;
    }
  }

  // 显示填充提示气泡
  if (cache.get(url)!.acted) return; // 已弹出过
  cache.get(url)!.acted = true;

  const subtitle =
    matches.length === 1
      ? first.username || "点击填充"
      : `${matches.length} 个匹配账号 · 首个：${first.username || "未命名"}`;

  showFillPrompt({
    anchor: anchorField,
    title: "使用 Passwd 填充",
    subtitle,
    onFill: () => {
      // 重新检测表单（DOM 可能在气泡显示期间变化）
      const fresh = detectLoginForms();
      if (fresh.length === 0) return;
      fillAllForms(fresh, {
        username: first.username,
        password: first.password,
      });
    },
  });
}

/** 强制重新检查（用于解锁后或设置变更后） */
export function invalidateCache(url?: string) {
  if (url) {
    cache.delete(url);
  } else {
    cache.clear();
  }
  removeAllBubbles();
}

/** 清理（页面卸载时调用） */
export function cleanupAutofill() {
  cache.clear();
  removeAllBubbles();
}
