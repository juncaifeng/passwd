// Popup 端会话状态管理
//
// 设计：
// - popup 通过 chrome.runtime.sendMessage 与 background 通信
// - background 统一管理 native port + sessionToken
// - popup 只保存 UI 状态镜像，不直接 connectNative
// - 这样 popup 关闭重开时状态可从 background 恢复

import { create } from "zustand";
import {
  sendToBackground,
  type SessionStatus,
  type PasswordMatch,
  type ItemSummary,
  type SavePasswordData,
  type GeneratePasswordData,
} from "./messaging";
import type { GeneratePasswordResponse } from "../types/messages";

type View = "list" | "detail" | "settings" | "generator" | "save";

interface SessionStore {
  // 状态镜像
  desktopState: SessionStatus["desktopState"];
  desktopVersion: string;
  unlocked: boolean;
  capabilities: string[];
  lastError: string | null;
  busy: boolean;

  // 当前 tab 与匹配
  currentTabUrl: string | null;
  currentTabTitle: string | null;
  matches: PasswordMatch[]; // 含明文密码（仅当前选中时使用）
  summaries: ItemSummary[]; // 仅摘要（列表展示）
  selectedMatch: PasswordMatch | null;

  // UI 视图
  view: View;
  toast: { text: string; tone: "info" | "success" | "error" } | null;

  // 操作
  init: () => Promise<void>;
  refreshStatus: () => Promise<void>;
  refreshMatches: () => Promise<void>;
  unlock: (password: string) => Promise<boolean>;
  lock: () => Promise<void>;
  savePassword: (data: SavePasswordData) => Promise<string | null>;
  generatePassword: (opts?: GeneratePasswordData) => Promise<string | null>;
  fillCurrentTab: (match: PasswordMatch) => Promise<boolean>;
  copyText: (text: string, label?: string) => Promise<void>;
  setView: (v: View) => void;
  selectMatch: (m: PasswordMatch | null) => void;
  showToast: (text: string, tone?: "info" | "success" | "error") => void;
  clearToast: () => void;
}

export const useSession = create<SessionStore>((set, get) => ({
  desktopState: "unknown",
  desktopVersion: "",
  unlocked: false,
  capabilities: [],
  lastError: null,
  busy: false,
  currentTabUrl: null,
  currentTabTitle: null,
  matches: [],
  summaries: [],
  selectedMatch: null,
  view: "list",
  toast: null,

  init: async () => {
    set({ busy: true });
    await get().refreshStatus();
    if (get().unlocked) {
      await get().refreshMatches();
    }
    set({ busy: false });
  },

  refreshStatus: async () => {
    try {
      const status = await sendToBackground<SessionStatus>({ type: "get-status" });
      set({
        desktopState: status.desktopState,
        desktopVersion: status.desktopVersion,
        unlocked: status.unlocked,
        capabilities: status.capabilities,
        lastError: null,
      });
    } catch (e) {
      set({
        desktopState: "missing",
        lastError: (e as Error).message,
      });
    }
  },

  refreshMatches: async () => {
    try {
      const tab = await sendToBackground<{
        url: string | null;
        title: string | null;
      }>({ type: "get-current-tab" });
      set({ currentTabUrl: tab.url, currentTabTitle: tab.title });

      if (!tab.url) {
        // 没有当前 tab URL，列出全部
        const list = await sendToBackground<ItemSummary[]>({
          type: "list-passwords",
        });
        set({ summaries: list, matches: [] });
        return;
      }

      // 同时拉取摘要列表 + 含密码的匹配（仅当用户选择时才用密码）
      const [summaries, matches] = await Promise.all([
        sendToBackground<ItemSummary[]>({
          type: "list-passwords",
          url: tab.url,
        }),
        sendToBackground<PasswordMatch[]>({
          type: "get-passwords",
          url: tab.url,
        }),
      ]);
      set({ summaries, matches });
    } catch (e) {
      set({ lastError: (e as Error).message });
    }
  },

  unlock: async (password) => {
    set({ busy: true, lastError: null });
    try {
      await sendToBackground({ type: "unlock", password });
      await get().refreshStatus();
      if (get().unlocked) {
        await get().refreshMatches();
      }
      set({ busy: false });
      return get().unlocked;
    } catch (e) {
      set({
        lastError: (e as Error).message,
        busy: false,
      });
      return false;
    }
  },

  lock: async () => {
    try {
      await sendToBackground({ type: "lock" });
    } catch {
      // 忽略
    }
    set({
      unlocked: false,
      matches: [],
      summaries: [],
      selectedMatch: null,
      view: "list",
    });
  },

  savePassword: async (data) => {
    try {
      const id = await sendToBackground<string>({
        type: "save-password",
        data,
      });
      await get().refreshMatches();
      get().showToast("已保存", "success");
      return id;
    } catch (e) {
      get().showToast((e as Error).message, "error");
      return null;
    }
  },

  generatePassword: async (opts) => {
    try {
      const resp = await sendToBackground<GeneratePasswordResponse>({
        type: "generate-password",
        opts,
      });
      return resp.password;
    } catch {
      return null;
    }
  },

  fillCurrentTab: async (match) => {
    try {
      await sendToBackground({ type: "fill-current-tab", match });
      get().showToast("已填充", "success");
      // 填充后关闭 popup
      window.close();
      return true;
    } catch (e) {
      get().showToast((e as Error).message, "error");
      return false;
    }
  },

  copyText: async (text, label = "已复制") => {
    try {
      await sendToBackground({ type: "copy-text", text });
      get().showToast(`${label}（30 秒后自动清空）`, "success");
    } catch (e) {
      get().showToast((e as Error).message, "error");
    }
  },

  setView: (v) => set({ view: v }),
  selectMatch: (m) => set({ selectedMatch: m, view: m ? "detail" : "list" }),
  showToast: (text, tone = "info") => set({ toast: { text, tone } }),
  clearToast: () => set({ toast: null }),
}));
