import { create } from "zustand";
import { api, type ItemSummary } from "../lib/tauri";

type AppState =
  | { phase: "loading" }
  | { phase: "setup" }
  | { phase: "unlock" }
  | { phase: "unlocked" };

interface VaultStore {
  appState: AppState;
  items: ItemSummary[];
  initialized: boolean;

  init: () => Promise<void>;
  createVault: (password: string) => Promise<string | null>;
  unlock: (password: string) => Promise<boolean>;
  unlockWithMnemonic: (mnemonic: string) => Promise<boolean>;
  refreshItems: () => Promise<void>;
  lock: () => Promise<void>;
}

export const useVault = create<VaultStore>((set, get) => ({
  appState: { phase: "loading" },
  items: [],
  initialized: false,

  init: async () => {
    const initialized = await api.isVaultInitialized();
    set({ initialized, appState: initialized ? { phase: "unlock" } : { phase: "setup" } });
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
    if (result.success) {
      set({ appState: { phase: "unlocked" } });
      await get().refreshItems();
      return true;
    }
    return false;
  },

  unlockWithMnemonic: async (mnemonic) => {
    const result = await api.unlockWithMnemonic(mnemonic);
    if (result.success) {
      set({ appState: { phase: "unlocked" } });
      await get().refreshItems();
      return true;
    }
    return false;
  },

  refreshItems: async () => {
    const items = await api.listItems();
    set({ items });
  },

  lock: async () => {
    await api.lock();
    set({ appState: { phase: "unlock" }, items: [] });
  },
}));
