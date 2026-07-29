// Native Messaging 类型定义

export const NATIVE_HOST_NAME = "com.passwd.app";

export type NativeAction =
  | "handshake"
  | "unlock"
  | "get_password"
  | "list_passwords"
  | "save_password"
  | "generate_password"
  | "lock"
  | "status"
  | "get_totp"
  | "has_mfa";

export interface NativeRequest<T = unknown> {
  action: NativeAction;
  msg_id: string;
  session_token?: string;
  data?: T;
}

export interface NativeResponse<T = unknown> {
  msg_id: string;
  status: "ok" | "error";
  error?: string;
  session_token?: string;
  data?: T;
}

// 各 action 的数据类型
export interface HandshakeData {
  origin?: string;
}

export interface HandshakeResponse {
  unlocked: boolean;
  desktop_version: string;
  capabilities: string[];
}

export interface UnlockData {
  password: string;
}

export interface GetPasswordData {
  url: string;
}

export interface PasswordMatch {
  id: string;
  title: string;
  username: string | null;
  password: string | null;
  totp_available: boolean;
}

export interface GetPasswordResponse {
  matches: PasswordMatch[];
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

export interface ListPasswordResponse {
  matches: ItemSummary[];
}

export interface SavePasswordData {
  title: string;
  url?: string;
  username?: string;
  password?: string;
  notes?: string;
}

export interface SavePasswordResponse {
  id: string;
}

export interface GeneratePasswordData {
  length?: number;
  uppercase?: boolean;
  lowercase?: boolean;
  digits?: boolean;
  symbols?: boolean;
}

export interface GeneratePasswordResponse {
  password: string;
}

export interface StatusResponse {
  unlocked: boolean;
  vault_path: string;
}

// ====== MFA / TOTP 相关 ======

export interface GetTotpData {
  /** 关联条目 ID（登录填充后回传） */
  item_id?: string;
  /** 当前页面 URL（备用查询） */
  url?: string;
}

export interface TotpResponse {
  available: boolean;
  code?: string;
  remaining_seconds?: number;
  period?: number;
  digits?: number;
  item_id?: string;
  issuer?: string;
  account?: string;
}

export interface HasMfaData {
  url: string;
}

export interface MfaItemInfo {
  id: string;
  title: string;
  username: string | null;
  totp_enabled: boolean;
}

export interface HasMfaResponse {
  has_mfa: boolean;
  count: number;
  items: MfaItemInfo[];
}
