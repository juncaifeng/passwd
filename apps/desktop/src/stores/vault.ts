import { create } from "zustand";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { api, type ItemSummary } from "../lib/tauri";

type AppState =
  | { phase: "loading" }
  | { phase: "setup" }
  | { phase: "unlock" }
  | { phase: "unlocked" };

type View = "main" | "settings" | "security" | "totp";

interface VaultStore {
  appState: AppState;
  items: ItemSummary[];
  initialized: boolean;
  view: View;
  selectedId: string | null;
  editing: boolean;
  searchQuery: string;

  init: () => Promise<void>;
  createVault: (password: string) => Promise<string | null>;
  unlock: (password: string) => Promise<boolean>;
  unlockWithMnemonic: (mnemonic: string) => Promise<boolean>;
  refreshItems: () => Promise<void>;
  lock: () => Promise<void>;
  search: (q: string) => Promise<void>;

  /** 最近一次解锁失败/成功的错误信息（含剩余尝试次数提示） */
  lastUnlockError: string | null;
  /** 当前锁定状态（解锁页面倒计时用） */
  lockoutStatus: import("../lib/tauri").LockoutStatus | null;
  /** 主动刷新锁定状态 */
  refreshLockout: () => Promise<void>;

  setView: (v: View) => void;
  select: (id: string | null) => void;
  startEdit: (id: string | null) => void;
  stopEdit: () => void;

  // 自动刷新：监听 vault-changed 事件
  startWatching: () => Promise<void>;
  stopWatching: () => void;
  _unlisten: UnlistenFn | null;
  _focusHandler: (() => void) | null;
}

export const useVault = create<VaultStore>((set, get) => ({
  appState: { phase: "loading" },
  items: [],
  initialized: false,
  view: "main",
  selectedId: null,
  editing: false,
  searchQuery: "",
  lastUnlockError: null,
  lockoutStatus: null,

  init: async () => {
    const initialized = await api.isVaultInitialized();
    set({ initialized, appState: initialized ? { phase: "unlock" } : { phase: "setup" } });
    if (initialized) {
      // 进入解锁页时先加载一次锁定状态
      try {
        const lockout = await api.getLockoutStatus();
        set({ lockoutStatus: lockout });
      } catch {
        // 忽略
      }
    }
  },

  createVault: async (password) => {
    const result = await api.createVault(password);
    if (result.success && result.mnemonic) {
      set({ initialized: true, appState: { phase: "unlocked" } });
      await get().refreshItems();
      return result.mnemonic;
    }
    return null;
  },

  unlock: async (password) => {
    const result = await api.unlockWithPassword(password);
    if (result.lockout) set({ lockoutStatus: result.lockout });
    if (result.success) {
      set({
        appState: { phase: "unlocked" },
        view: "main",
        selectedId: null,
        editing: false,
        lastUnlockError: null,
      });
      await get().refreshItems();
      return true;
    }
    set({ lastUnlockError: result.error });
    return false;
  },

  unlockWithMnemonic: async (mnemonic) => {
    const result = await api.unlockWithMnemonic(mnemonic);
    if (result.lockout) set({ lockoutStatus: result.lockout });
    if (result.success) {
      set({
        appState: { phase: "unlocked" },
        view: "main",
        selectedId: null,
        editing: false,
        lastUnlockError: null,
      });
      await get().refreshItems();
      return true;
    }
    set({ lastUnlockError: result.error });
    return false;
  },

  refreshLockout: async () => {
    try {
      const lockout = await api.getLockoutStatus();
      set({ lockoutStatus: lockout });
    } catch {
      // 忽略
    }
  },

  refreshItems: async () => {
    const items = await api.listItems();
    set({ items });
  },

  lock: async () => {
    await api.lock();
    // 锁定时刷新一次锁定状态（前端可能从锁定页直接看到上次失败次数）
    let lockout: import("../lib/tauri").LockoutStatus | null = null;
    try {
      lockout = await api.getLockoutStatus();
    } catch {
      // 忽略
    }
    set({
      appState: { phase: "unlock" },
      items: [],
      view: "main",
      selectedId: null,
      editing: false,
      lastUnlockError: null,
      lockoutStatus: lockout,
    });
  },

  search: async (q) => {
    set({ searchQuery: q });
    if (q.trim()) {
      const results = await api.searchItems(q);
      set({ items: results });
    } else {
      await get().refreshItems();
    }
  },

  setView: (v) => set({ view: v }),

  select: (id) => set({ selectedId: id, editing: false }),

  startEdit: (id) => set({ selectedId: id, editing: true }),

  stopEdit: () => set({ editing: false }),

  // ===== 自动刷新 =====
  // 监听后端 vault-changed 事件（NM host 写入或同步引擎更新时触发）
  // 同时监听窗口 focus 事件（从浏览器切回来时立即刷新）
  _unlisten: null,
  _focusHandler: null,

  startWatching: async () => {
    // 先清理旧的监听
    get().stopWatching();

    // 1. 监听 Tauri event: vault-changed
    const unlisten = await listen("vault-changed", () => {
      if (get().appState.phase === "unlocked") {
        get().refreshItems();
      }
    });

    // 2. 监听窗口 focus（从浏览器/其他窗口切回来时刷新）
    const focusHandler = () => {
      if (get().appState.phase === "unlocked") {
        get().refreshItems();
      }
    };
    window.addEventListener("focus", focusHandler);

    // 用 set 存储（不触发重渲染，因为组件不会订阅这两个字段）
    set({ _unlisten: unlisten, _focusHandler: focusHandler });
  },

  stopWatching: () => {
    const { _unlisten, _focusHandler } = get();
    if (_unlisten) {
      _unlisten();
    }
    if (_focusHandler) {
      window.removeEventListener("focus", _focusHandler);
    }
    set({ _unlisten: null, _focusHandler: null });
  },
}));
