import { create } from "zustand";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { api, type ItemSummary, type Category } from "../lib/tauri";

type AppState =
  | { phase: "loading" }
  | { phase: "setup" }
  | { phase: "restore" }
  | { phase: "unlock" }
  | { phase: "unlocked" };

type View = "main" | "settings" | "security" | "totp" | "types";

interface VaultStore {
  appState: AppState;
  items: ItemSummary[];
  categories: Category[];
  initialized: boolean;
  view: View;
  selectedId: string | null;
  editing: boolean;
  searchQuery: string;

  init: () => Promise<void>;
  createVault: (password: string) => Promise<string | null>;
  /** 进入"从云端恢复"页面 */
  gotoRestore: () => void;
  /** 返回创建密码库页面（从恢复页面返回） */
  gotoSetup: () => void;
  /** 从云端恢复密码库（新设备/重装首次设置） */
  restoreFromCloud: (password: string, config: import("../lib/tauri").SyncConfigInput) => Promise<{ success: boolean; itemsRestored: number | null; error: string | null }>;
  /** 重置密码库：删除本地所有数据，回到首次设置页面 */
  resetVault: () => Promise<{ success: boolean; error: string | null }>;
  unlock: (password: string) => Promise<boolean>;
  unlockWithMnemonic: (mnemonic: string) => Promise<boolean>;
  refreshItems: () => Promise<void>;
  refreshCategories: () => Promise<void>;
  createCategory: (name: string, parentId: string | null) => Promise<{ success: boolean; error: string | null }>;
  updateCategory: (id: string, patch: { name?: string | null; parent_id?: string | null }) => Promise<boolean>;
  deleteCategory: (id: string) => Promise<boolean>;
  /** 移动条目到指定文件夹（自定义分类），folderId 为 null 表示未归类 */
  moveItemToFolder: (id: string, folderId: string | null) => Promise<boolean>;
  /** 设置条目标签（全量替换） */
  setItemTags: (id: string, tags: string[]) => Promise<boolean>;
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

// ===== 变更感知刷新（模块级状态，不触发组件重渲染） =====
// 最近一次已同步的后端数据修订号；空串/不匹配则全量重拉
let lastRevision = "";
// items 当前是否为"全量列表"（false = 搜索结果子集，refreshItems 必须重拉）
let itemsIsFullList = true;

export const useVault = create<VaultStore>((set, get) => ({
  appState: { phase: "loading" },
  items: [],
  categories: [],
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
      await get().refreshCategories();
      return result.mnemonic;
    }
    return null;
  },

  gotoRestore: () => set({ appState: { phase: "restore" } }),
  gotoSetup: () => set({ appState: { phase: "setup" } }),

  restoreFromCloud: async (password, config) => {
    const result = await api.restoreFromCloud(password, config);
    if (result.success) {
      set({ initialized: true, appState: { phase: "unlocked" } });
      await get().refreshItems();
      await get().refreshCategories();
      return { success: true, itemsRestored: result.items_restored, error: null };
    }
    return { success: false, itemsRestored: null, error: result.error };
  },

  resetVault: async () => {
    const result = await api.resetVault();
    if (result.success) {
      // 重置后强制下次全量拉取
      lastRevision = "";
      set({
        initialized: false,
        appState: { phase: "setup" },
        view: "main",
        selectedId: null,
        editing: false,
        items: [],
        categories: [],
        searchQuery: "",
        lastUnlockError: null,
        lockoutStatus: null,
      });
      return { success: true, error: null };
    }
    return { success: false, error: result.error };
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
      await get().refreshCategories();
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
      await get().refreshCategories();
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
    // 索引常驻 + 变更感知：修订号未变且当前是全量列表时，跳过全量 IPC 重拉
    if (itemsIsFullList) {
      try {
        const rev = await api.getVaultRevision();
        if (rev && rev === lastRevision) return;
        lastRevision = rev;
      } catch {
        // 修订号查询失败则退化为全量拉取
      }
    }
    const items = await api.listItems();
    itemsIsFullList = true;
    set({ items });
  },

  refreshCategories: async () => {
    const categories = await api.listCategories();
    set({ categories });
  },

  createCategory: async (name, parentId) => {
    const result = await api.createCategory({ name, parent_id: parentId });
    if (result.success) {
      await get().refreshCategories();
      return { success: true, error: null };
    }
    return { success: false, error: result.error };
  },

  updateCategory: async (id, patch) => {
    const ok = await api.updateCategory({ id, ...patch });
    if (ok) await get().refreshCategories();
    return ok;
  },

  deleteCategory: async (id) => {
    const ok = await api.deleteCategory(id);
    if (ok) await get().refreshCategories();
    return ok;
  },

  moveItemToFolder: async (id, folderId) => {
    const ok = await api.moveItemToFolder(id, folderId);
    if (ok) await get().refreshItems();
    return ok;
  },

  setItemTags: async (id, tags) => {
    const ok = await api.setItemTags(id, tags);
    if (ok) await get().refreshItems();
    return ok;
  },

  lock: async () => {
    await api.lock();
    // 锁定时重置修订号：下次解锁后强制全量拉取（跨会话数据可能已变化）
    lastRevision = "";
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
      categories: [],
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
      // 当前 items 是搜索子集，清空搜索后必须重拉全量
      itemsIsFullList = false;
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
