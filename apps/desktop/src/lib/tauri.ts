import { invoke } from "@tauri-apps/api/core";

export interface CreateVaultResult {
  success: boolean;
  mnemonic: string | null;
  error: string | null;
}

export interface UnlockResult {
  success: boolean;
  error: string | null;
}

export interface ItemSummary {
  id: string;
  title: string;
  url: string | null;
  username: string | null;
  icon: string | null;
  favorite: boolean;
  updated_at: number;
}

export interface Item {
  id: string;
  title: string;
  url: string | null;
  username: string | null;
  password: string | null;
  notes: string | null;
  totp_secret: string | null;
  custom_fields: unknown | null;
  category_id: string | null;
  icon: string | null;
  favorite: boolean;
  created_at: number;
  updated_at: number;
}

export interface AddItemRequest {
  title: string;
  url?: string;
  username?: string;
  password?: string;
  notes?: string;
  totp_secret?: string;
}

export interface AddItemResult {
  success: boolean;
  id: string | null;
  error: string | null;
}

export const api = {
  createVault: (password: string) => invoke<CreateVaultResult>("create_vault", { password }),
  unlockWithPassword: (password: string) => invoke<UnlockResult>("unlock_with_password", { password }),
  unlockWithMnemonic: (mnemonic: string) => invoke<UnlockResult>("unlock_with_mnemonic", { mnemonic }),
  isVaultInitialized: () => invoke<boolean>("is_vault_initialized"),
  lock: () => invoke<void>("lock"),
  isUnlocked: () => invoke<boolean>("is_unlocked"),
  addItem: (req: AddItemRequest) => invoke<AddItemResult>("add_item", { req }),
  listItems: () => invoke<ItemSummary[]>("list_items"),
  getItem: (id: string) => invoke<Item | null>("get_item", { id }),
  searchItems: (query: string) => invoke<ItemSummary[]>("search_items", { query }),
  deleteItem: (id: string) => invoke<boolean>("delete_item", { id }),
  updateItem: (item: Item) => invoke<boolean>("update_item", { item }),
};
