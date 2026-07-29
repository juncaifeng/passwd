// 剪贴板自动清空
//
// 复制密码后 30 秒自动清空剪贴板（设计提案 1.9 安全策略）
// 使用 chrome.offscreen 在 MV3 Service Worker 中写剪贴板
// （SW 不能直接访问 navigator.clipboard）

const CLIPBOARD_CLEAR_MS = 30_000;
const CLEAR_MARKER = "PASSWD_CLIPBOARD_EXPIRED";

let clearTimer: number | null = null;
let lastCopiedText: string | null = null;

async function writeClipboard(text: string): Promise<void> {
  // MV3 Service Worker 中需要使用 offscreen document 来写剪贴板
  // 简化：使用 navigator.clipboard.writeText（Chrome 109+ SW 支持）
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // 降级：通过 offscreen document
  }
  try {
    await ensureOffscreen();
    await chrome.runtime.sendMessage({
      type: "offscreen-clipboard-write",
      text,
    } as never);
  } catch {
    // 最后降级：忽略错误
  }
}

async function clearClipboard(): Promise<void> {
  try {
    await navigator.clipboard.writeText("");
  } catch {
    // 忽略
  }
}

async function ensureOffscreen(): Promise<void> {
  if (await chrome.offscreen?.hasDocument?.()) return;
  try {
    await chrome.offscreen?.createDocument({
      url: "offscreen/clipboard.html",
      reasons: ["CLIPBOARD"],
      justification: "复制密码到剪贴板",
    });
  } catch {
    // 已存在或其他错误
  }
}

/**
 * 复制文本到剪贴板，并在 30 秒后自动清空
 */
export async function copyWithAutoClear(text: string): Promise<void> {
  lastCopiedText = text;
  await writeClipboard(text);

  if (clearTimer !== null) {
    clearTimeout(clearTimer);
  }
  clearTimer = window.setTimeout(async () => {
    // 仅当剪贴板内容仍是我们复制的文本时才清空
    // （避免清空用户后续手动复制的内容）
    try {
      const current = await navigator.clipboard.readText?.();
      if (current === lastCopiedText) {
        await clearClipboard();
      }
    } catch {
      // 读剪贴板失败时直接清空（保守策略）
      await clearClipboard();
    }
    lastCopiedText = null;
    clearTimer = null;
  }, CLIPBOARD_CLEAR_MS) as unknown as number;
}

/** 取消定时清空（如需保留剪贴板） */
export function cancelAutoClear(): void {
  if (clearTimer !== null) {
    clearTimeout(clearTimer);
    clearTimer = null;
  }
}
