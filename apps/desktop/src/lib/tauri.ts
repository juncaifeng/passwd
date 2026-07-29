import { invoke } from "@tauri-apps/api/core";

export interface CreateVaultResult {
  success: boolean;
  mnemonic: string | null;
  error: string | null;
}

export interface UnlockResult {
  success: boolean;
  error: string | null;
  /** 锁定状态（无论成功失败都返回，供前端实时展示） */
  lockout?: LockoutStatus;
}

/** 主密码暴力破解防护锁定状态 */
export interface LockoutStatus {
  /** 是否处于锁定状态 */
  locked: boolean;
  /** 锁定剩余毫秒数（未锁定时为 0） */
  remaining_ms: number;
  /** 当前连续失败次数 */
  failed_attempts: number;
  /** 触发锁定阈值 */
  threshold: number;
  /** 历史锁定等级 */
  lockout_level: number;
  /** 暴力破解防护是否启用 */
  protection_enabled: boolean;
  /** 当前锁定等级对应的锁定时长（秒），未锁定时为 0 */
  current_lockout_secs: number;
  /** 下次失败会触发的锁定时长（秒），若达到阈值 */
  next_lockout_secs: number;
}

export interface ItemSummary {
  id: string;
  title: string;
  url: string | null;
  username: string | null;
  icon: string | null;
  favorite: boolean;
  updated_at: number;
  /** 条目类型分类（"login" / "api_token" 等，null 视为 "login"） */
  category_id: string | null;
}

export interface Item {
  id: string;
  title: string;
  url: string | null;
  username: string | null;
  password: string | null;
  notes: string | null;
  totp_secret: string | null;
  custom_fields: ApiTokenData | null;
  category_id: string | null;
  icon: string | null;
  favorite: boolean;
  created_at: number;
  updated_at: number;
}

/** 条目类型 */
export type ItemCategory = "login" | "api_token";

/**
 * API Token 扩展字段，存储在 Item.custom_fields 中（加密 BLOB）
 * 用于 LLM 服务（OpenAI / Anthropic / Google / Azure 等）的 API Key 管理
 */
export interface ApiTokenData {
  /** 服务商 ID（openai/anthropic/google/azure/cohere/mistral/custom） */
  provider?: string;
  /** API Base URL（自定义端点，如代理或自托管服务） */
  base_url?: string;
  /** 默认模型名称（如 gpt-4o-mini / claude-3-5-sonnet-20241022） */
  default_model?: string;
  /** 组织 ID（OpenAI Organization / Anthropic Workspace 等） */
  organization?: string;
  /** 项目 ID（如 OpenAI Project ID） */
  project_id?: string;
  /** API 版本（如 Azure OpenAI 的 api-version） */
  api_version?: string;
}

/**
 * 预设 LLM 服务商列表
 * 用户选择后自动填充 base_url 和推荐 default_model
 */
export interface ApiProviderPreset {
  id: string;
  name: string;
  base_url: string;
  default_model?: string;
  /** 是否需要 organization 字段 */
  needs_org?: boolean;
  /** 是否需要 project_id 字段 */
  needs_project?: boolean;
  /** 是否需要 api_version 字段 */
  needs_api_version?: boolean;
}

export const API_PROVIDER_PRESETS: ApiProviderPreset[] = [
  {
    id: "openai",
    name: "OpenAI",
    base_url: "https://api.openai.com/v1",
    default_model: "gpt-4o-mini",
    needs_org: true,
    needs_project: true,
  },
  {
    id: "anthropic",
    name: "Anthropic",
    base_url: "https://api.anthropic.com",
    default_model: "claude-3-5-sonnet-20241022",
  },
  {
    id: "google",
    name: "Google AI Studio",
    base_url: "https://generativelanguage.googleapis.com/v1beta",
    default_model: "gemini-1.5-flash",
  },
  {
    id: "azure",
    name: "Azure OpenAI",
    base_url: "",
    default_model: "gpt-4o",
    needs_api_version: true,
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    base_url: "https://api.deepseek.com",
    default_model: "deepseek-chat",
  },
  {
    id: "moonshot",
    name: "Moonshot KIMI",
    base_url: "https://api.moonshot.cn/v1",
    default_model: "moonshot-v1-8k",
  },
  {
    id: "zhipu",
    name: "智谱 GLM",
    base_url: "https://open.bigmodel.cn/api/paas/v4",
    default_model: "glm-4-flash",
  },
  {
    id: "dashscope",
    name: "阿里通义千问",
    base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    default_model: "qwen-turbo",
  },
  {
    id: "minimax",
    name: "MiniMax",
    base_url: "https://api.minimax.chat/v1",
    default_model: "abab6.5-chat",
  },
  {
    id: "mistral",
    name: "Mistral AI",
    base_url: "https://api.mistral.ai/v1",
    default_model: "mistral-large-latest",
  },
  {
    id: "cohere",
    name: "Cohere",
    base_url: "https://api.cohere.com/v1",
    default_model: "command-r-plus",
  },
  {
    id: "groq",
    name: "Groq",
    base_url: "https://api.groq.com/openai/v1",
    default_model: "llama-3.3-70b-versatile",
  },
  {
    id: "together",
    name: "Together AI",
    base_url: "https://api.together.xyz/v1",
    default_model: "meta-llama/Llama-3-70b-chat-hf",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    base_url: "https://openrouter.ai/api/v1",
    default_model: "openai/gpt-4o-mini",
  },
  {
    id: "custom",
    name: "自定义服务",
    base_url: "",
  },
];

export interface AddItemRequest {
  title: string;
  url?: string;
  username?: string;
  password?: string;
  notes?: string;
  totp_secret?: string;
  category_id?: string;
  custom_fields?: ApiTokenData;
}

/** 工具：判断条目是否为 API Token 类型 */
export function isApiToken(categoryId: string | null | undefined): boolean {
  return categoryId === "api_token";
}

/** 工具：根据 provider id 获取预设 */
export function getProviderPreset(providerId: string): ApiProviderPreset | undefined {
  return API_PROVIDER_PRESETS.find((p) => p.id === providerId);
}

// ===== 安全审计 =====

export type SecurityLevel = "excellent" | "good" | "fair" | "weak" | "critical";

export interface PasswordIssue {
  item_id: string;
  title: string;
  entropy_bits: number;
  estimated_crack_time: string;
  /** 问题标签：too_short / short / no_lowercase / no_uppercase / no_digits / no_symbols / common_password / keyboard_pattern / repeated_chars / sequential */
  issues: string[];
}

export interface ReusedGroup {
  hash_prefix: string;
  items: string[];
  count: number;
}

export interface OldPasswordIssue {
  item_id: string;
  title: string;
  days_old: number;
  updated_at: number;
}

export interface MasterPasswordInfo {
  last_changed_at: number | null;
  days_since_change: number | null;
  key_slot_created_at: number;
  /** "strong" | "medium" | "weak" | "unknown" */
  strength: string;
  recommendation: string;
}

export interface AuditSummary {
  weak_count: number;
  reused_count: number;
  old_count: number;
  strong_count: number;
}

export interface SecurityAuditReport {
  total_items: number;
  audited_items: number;
  security_score: number;
  security_level: SecurityLevel;
  average_entropy: number;
  weak_passwords: PasswordIssue[];
  reused_passwords: ReusedGroup[];
  old_passwords: OldPasswordIssue[];
  /// 未启用 MFA 的登录条目
  no_mfa_items: NoMfaIssue[];
  master_password: MasterPasswordInfo;
  summary: AuditSummary;
  /// MFA 覆盖率统计
  mfa_coverage: MfaCoverage;
  /// 防护状态
  protection: ProtectionStatus;
}

/** 未启用 MFA 的登录条目 */
export interface NoMfaIssue {
  item_id: string;
  title: string;
  url: string | null;
}

/** MFA 覆盖率统计 */
export interface MfaCoverage {
  login_items: number;
  with_mfa: number;
  without_mfa: number;
  coverage_percent: number;
}

/** 防护状态（设计稿第三段展示） */
export interface ProtectionStatus {
  master_password_enabled: boolean;
  master_password_strength: string;
  master_password_last_changed: number | null;
  master_password_crack_time: string;
  brute_force_protection: boolean;
  clipboard_auto_clear: boolean;
  auto_lock: boolean;
  auto_lock_minutes: number;
  db_encryption: string;
  kdf_algorithm: string;
  kdf_iterations: number;
  kdf_memory_mb: number;
  biometric_enabled: boolean;
}

/** 安全等级中文标签 */
export const SECURITY_LEVEL_LABELS: Record<SecurityLevel, string> = {
  excellent: "极佳",
  good: "良好",
  fair: "一般",
  weak: "薄弱",
  critical: "危险",
};

/** 安全等级颜色（CSS 变量名） */
export const SECURITY_LEVEL_COLORS: Record<SecurityLevel, string> = {
  excellent: "var(--pm-state-success)",
  good: "var(--pm-state-success)",
  fair: "var(--pm-warning, #f59e0b)",
  weak: "var(--pm-state-error)",
  critical: "var(--pm-state-error)",
};

/** 密码问题标签中文映射 */
export const PASSWORD_ISSUE_LABELS: Record<string, string> = {
  too_short: "过短 (<8 位)",
  short: "偏短 (<12 位)",
  no_lowercase: "无小写字母",
  no_uppercase: "无大写字母",
  no_digits: "无数字",
  no_symbols: "无符号",
  common_password: "常见密码",
  keyboard_pattern: "键盘序列",
  repeated_chars: "重复字符",
  sequential: "连续序列",
};

// ===== 安全中心：防护设置与主密码管理 =====

/** 防护设置项 key（与后端 device_meta 表对应） */
export type ProtectionSettingKey =
  | "auto_lock_minutes"
  | "brute_force_protection"
  | "clipboard_auto_clear"
  | "biometric_enabled";

export interface ProtectionSettingInput {
  key: ProtectionSettingKey;
  /** 字符串值（统一存储为字符串，与 device_meta 一致） */
  value: string;
}

export interface ProtectionSettingResult {
  success: boolean;
  error: string | null;
}

export interface ChangeMasterPasswordInput {
  old_password: string;
  new_password: string;
}

export interface ChangeMasterPasswordResult {
  success: boolean;
  error: string | null;
}

/** 密码强度等级 */
export type PasswordStrengthLevel = "weak" | "fair" | "good" | "strong";

export interface PasswordStrengthInfo {
  /** 0-100 */
  score: number;
  level: PasswordStrengthLevel;
  entropy_bits: number;
  estimated_crack_time: string;
  issues: string[];
}

export const PASSWORD_STRENGTH_LEVEL_LABELS: Record<PasswordStrengthLevel, string> = {
  weak: "弱",
  fair: "一般",
  good: "良好",
  strong: "强",
};

export interface AddItemResult {
  success: boolean;
  id: string | null;
  error: string | null;
}

export interface GeneratePasswordRequest {
  length?: number;
  uppercase?: boolean;
  lowercase?: boolean;
  digits?: boolean;
  symbols?: boolean;
}

export interface GeneratePasswordResult {
  password: string;
}

export interface NativeMessagingHostInfo {
  host_name: string;
  exe_path: string;
  supported: boolean;
  json_path: string;
  allowed_origins: string[];
  chrome_registered: boolean;
  edge_registered: boolean;
}

export interface RegisterNmResult {
  success: boolean;
  error: string | null;
  json_path: string | null;
}

export interface UnregisterNmResult {
  success: boolean;
  error: string | null;
}

// ===== 同步配置 =====

/** 坚果云 WebDAV 配置（前端表单结构） */
export interface JianguoConfigInput {
  username: string;
  password: string;
  base_dir: string;
}

/** Gitee 配置（前端表单结构） */
export interface GiteeConfigInput {
  access_token: string;
  owner: string;
  repo: string;
  branch: string;
  sub_dir: string;
}

/** 同步配置（tagged union，对应后端 SyncConfigInput） */
export type SyncConfigInput =
  | ({ provider: "jianguo" } & JianguoConfigInput)
  | ({ provider: "gitee" } & GiteeConfigInput);

/** 持久化在 sync_config.json 中的结构 */
export interface StoredSyncConfig {
  provider: string;
  config: SyncConfigInput;
}

export interface SyncConfigResult {
  success: boolean;
  error: string | null;
}

export interface TestConnectionResult {
  success: boolean;
  error: string | null;
}

export interface SyncStats {
  downloaded: number;
  uploaded: number;
  applied: number;
  skipped: number;
  errors: number;
}

export interface SyncResult {
  success: boolean;
  stats: SyncStats | null;
  error: string | null;
}

export interface SyncStatus {
  configured: boolean;
  provider: string | null;
  last_synced_at: number | null;
  last_synced_op: number | null;
  unsynced_count: number | null;
  error: string | null;
}

export interface RecentItemDiag {
  id: string;
  title: string;
  username: string | null;
  updated_at: number;
}

export interface DiagnosticsInfo {
  vault_path: string;
  vault_exists: boolean;
  vault_size: number;
  unlocked: boolean;
  item_count: number | null;
  recent_items: RecentItemDiag[];
  env_data_dir: string | null;
  exe_path: string;
  nm_bat_path: string;
  nm_bat_exists: boolean;
  nm_bat_content: string | null;
}

// ===== TOTP 验证码 =====

export type TotpAlgorithm = "SHA1" | "SHA256" | "SHA512";

/** TOTP 条目（完整，含 secret） */
export interface TotpEntry {
  id: string;
  issuer: string;
  account: string;
  /** Base32 编码的 secret */
  secret: string;
  algorithm: TotpAlgorithm;
  digits: number;
  period: number;
  icon_color: string | null;
  icon_initial: string | null;
  favorite: boolean;
  created_at: number;
  updated_at: number;
  last_used_at: number | null;
  last_used_url: string | null;
}

/** TOTP 摘要（列表用，不含 secret） */
export interface TotpEntrySummary {
  id: string;
  issuer: string;
  account: string;
  algorithm: TotpAlgorithm;
  digits: number;
  period: number;
  icon_color: string | null;
  icon_initial: string | null;
  favorite: boolean;
  updated_at: number;
  last_used_at: number | null;
}

/** TOTP 验证码生成结果 */
export interface TotpCodeResult {
  code: string;
  remaining_seconds: number;
  current_period: number;
  period: number;
  digits: number;
}

/** 添加 TOTP 请求 */
export interface AddTotpRequest {
  issuer: string;
  account: string;
  /** Base32 secret 或 otpauth:// URI */
  secret: string;
  algorithm?: string;
  digits?: number;
  period?: number;
  icon_color?: string | null;
  icon_initial?: string | null;
  favorite?: boolean;
}

export interface AddTotpResult {
  success: boolean;
  id: string | null;
  error: string | null;
}

// ===== 关闭行为 =====

/** 关闭模式：ask 询问 / tray 最小化到托盘 / exit 直接退出 */
export type CloseMode = "ask" | "tray" | "exit";

export interface CloseBehavior {
  mode: CloseMode;
  /** 是否记住选择（不再询问） */
  remember: boolean;
}

export const api = {
  // ===== Vault =====
  createVault: (password: string) => invoke<CreateVaultResult>("create_vault", { password }),
  unlockWithPassword: (password: string) => invoke<UnlockResult>("unlock_with_password", { password }),
  unlockWithMnemonic: (mnemonic: string) => invoke<UnlockResult>("unlock_with_mnemonic", { mnemonic }),
  getLockoutStatus: () => invoke<LockoutStatus>("get_lockout_status"),
  isVaultInitialized: () => invoke<boolean>("is_vault_initialized"),
  lock: () => invoke<void>("lock"),
  isUnlocked: () => invoke<boolean>("is_unlocked"),

  // ===== Items =====
  addItem: (req: AddItemRequest) => invoke<AddItemResult>("add_item", { req }),
  listItems: () => invoke<ItemSummary[]>("list_items"),
  getItem: (id: string) => invoke<Item | null>("get_item", { id }),
  searchItems: (query: string) => invoke<ItemSummary[]>("search_items", { query }),
  deleteItem: (id: string) => invoke<boolean>("delete_item", { id }),
  updateItem: (item: Item) => invoke<boolean>("update_item", { item }),

  // ===== 密码生成 =====
  generatePassword: (req: GeneratePasswordRequest) => invoke<GeneratePasswordResult>("generate_password", { req }),

  // ===== Native Messaging =====
  getNativeMessagingHostInfo: () => invoke<NativeMessagingHostInfo>("get_native_messaging_host_info"),
  registerNativeMessagingHost: (extensionIds: string[], chrome: boolean, edge: boolean) =>
    invoke<RegisterNmResult>("register_native_messaging_host", { extensionIds, chrome, edge }),
  unregisterNativeMessagingHost: () => invoke<UnregisterNmResult>("unregister_native_messaging_host"),

  // ===== 同步 =====
  configureSyncProvider: (config: SyncConfigInput) =>
    invoke<SyncConfigResult>("configure_sync_provider", { config }),
  testSyncConnection: (config: SyncConfigInput) =>
    invoke<TestConnectionResult>("test_sync_connection", { config }),
  runSyncNow: () => invoke<SyncResult>("run_sync_now"),
  getSyncStatus: () => invoke<SyncStatus>("get_sync_status"),
  getSyncConfig: () => invoke<StoredSyncConfig | null>("get_sync_config"),
  clearSyncConfig: () => invoke<boolean>("clear_sync_config"),
  getDiagnostics: () => invoke<DiagnosticsInfo>("get_diagnostics"),

  // ===== 关闭行为 =====
  getCloseBehavior: () => invoke<CloseBehavior>("get_close_behavior"),
  setCloseBehavior: (behavior: CloseBehavior) =>
    invoke<boolean>("set_close_behavior", { behavior }),
  /** 强制退出应用（绕过 CloseRequested 拦截，由对话框"退出"按钮调用） */
  quitApp: () => invoke<void>("quit_app"),

  // ===== 安全审计 =====
  securityAudit: () => invoke<SecurityAuditReport>("security_audit"),

  // ===== 安全中心：防护设置与主密码管理 =====
  setProtectionSetting: (setting: ProtectionSettingInput) =>
    invoke<ProtectionSettingResult>("set_protection_setting", { setting }),
  changeMasterPassword: (input: ChangeMasterPasswordInput) =>
    invoke<ChangeMasterPasswordResult>("change_master_password", { input }),
  estimatePasswordStrength: (password: string) =>
    invoke<PasswordStrengthInfo>("estimate_password_strength", {
      input: { password },
    }),

  // ===== TOTP 验证码 =====
  addTotp: (req: AddTotpRequest) => invoke<AddTotpResult>("add_totp", { req }),
  listTotp: () => invoke<TotpEntrySummary[]>("list_totp"),
  getTotp: (id: string) => invoke<TotpEntry | null>("get_totp", { id }),
  searchTotp: (query: string) => invoke<TotpEntrySummary[]>("search_totp", { query }),
  updateTotp: (entry: TotpEntry) => invoke<boolean>("update_totp", { entry }),
  deleteTotp: (id: string) => invoke<boolean>("delete_totp", { id }),
  generateTotpCode: (id: string) => invoke<TotpCodeResult>("generate_totp_code", { id }),
  touchTotpUsed: (id: string, url: string | null) =>
    invoke<boolean>("touch_totp_used", { id, url }),
  parseTotpUri: (uri: string) => invoke<TotpEntry>("parse_totp_uri", { uri }),
};
