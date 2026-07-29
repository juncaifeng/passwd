// Native Messaging 封装：与桌面端 Passwd 通信
//
// 协议：Chrome nativeMessaging（端口复用，长连接）
// 桌面端通过 --native-messaging 启动模式运行 stdio 消息循环

import {
  NATIVE_HOST_NAME,
  type NativeAction,
  type NativeRequest,
  type NativeResponse,
} from "../types/messages";

type PendingResolver = {
  resolve: (resp: NativeResponse) => void;
  reject: (err: Error) => void;
  timer: number;
};

let port: chrome.runtime.Port | null = null;
const pending = new Map<string, PendingResolver>();

function ensurePort(): chrome.runtime.Port | null {
  if (port) return port;
  try {
    const p = chrome.runtime.connectNative(NATIVE_HOST_NAME);
    p.onMessage.addListener((msg: NativeResponse) => {
      const resolver = pending.get(msg.msg_id);
      if (!resolver) return;
      clearTimeout(resolver.timer);
      pending.delete(msg.msg_id);
      resolver.resolve(msg);
    });
    p.onDisconnect.addListener(() => {
      const err = chrome.runtime.lastError;
      const reason = err?.message ?? "native host disconnected";
      for (const [, resolver] of pending) {
        clearTimeout(resolver.timer);
        resolver.reject(new Error(reason));
      }
      pending.clear();
      port = null;
    });
    port = p;
    return p;
  } catch (e) {
    return null;
  }
}

function genMsgId(): string {
  // 简单 UUID v4
  return "xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface SendOptions {
  timeoutMs?: number;
}

export async function sendNative<T = unknown>(
  action: NativeAction,
  data?: unknown,
  sessionToken?: string,
  options: SendOptions = {},
): Promise<NativeResponse<T>> {
  const p = ensurePort();
  if (!p) {
    throw new Error(
      "无法连接到桌面端 Passwd。请确认已安装 Passwd 桌面端并配置 Native Messaging Host。",
    );
  }
  const msgId = genMsgId();
  const req: NativeRequest = {
    action,
    msg_id: msgId,
    ...(sessionToken ? { session_token: sessionToken } : {}),
    ...(data !== undefined ? { data } : {}),
  };

  return new Promise<NativeResponse<T>>((resolve, reject) => {
    const timeoutMs = options.timeoutMs ?? 10_000;
    const timer = setTimeout(() => {
      pending.delete(msgId);
      reject(new Error(`native messaging timeout after ${timeoutMs}ms`));
    }, timeoutMs);

    pending.set(msgId, {
      resolve: (resp) => resolve(resp as NativeResponse<T>),
      reject,
      timer,
    });
    p.postMessage(req);
  });
}

/** 主动断开连接 */
export function disconnectNative() {
  if (port) {
    port.disconnect();
    port = null;
  }
  for (const [, resolver] of pending) {
    clearTimeout(resolver.timer);
    resolver.reject(new Error("disconnected"));
  }
  pending.clear();
}

/** 检查是否已连接 */
export function isConnected(): boolean {
  return port !== null;
}
