use passwd_core::vault::{self, Vault, LockedVault, TotpCodeResult};
use passwd_core::security::SecurityAuditReport;
use passwd_core::storage::item_repo::{Item, ItemSummary};
use passwd_core::storage::custom_type_repo::{CustomType, CustomTypeWithCount};
use passwd_core::storage::totp_repo::{TotpEntry, TotpEntrySummary};
use passwd_core::sync::{
    cloud::{
        self, gitee::GiteeConfig, webdav::JianguoConfig, SyncProviderConfig,
    },
    SyncStats,
};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::State;

pub struct AppState {
    pub vault: Mutex<Option<Vault>>,
    pub vault_path: Mutex<std::path::PathBuf>,
    pub sync_config_path: Mutex<std::path::PathBuf>,
    pub close_behavior_path: Mutex<std::path::PathBuf>,
}

#[derive(Serialize)]
pub struct CreateVaultResult {
    pub success: bool,
    pub mnemonic: Option<String>,
    pub error: Option<String>,
}

#[tauri::command]
pub fn create_vault(
    password: String,
    state: State<'_, AppState>,
) -> CreateVaultResult {
    let path = state.vault_path.lock().unwrap().clone();
    match vault::create_vault(&path, &password) {
        Ok(result) => {
            *state.vault.lock().unwrap() = Some(result.vault);
            CreateVaultResult {
                success: true,
                mnemonic: Some(result.mnemonic),
                error: None,
            }
        }
        Err(e) => CreateVaultResult {
            success: false,
            mnemonic: None,
            error: Some(e.to_string()),
        },
    }
}

#[derive(Serialize)]
pub struct UnlockResult {
    pub success: bool,
    pub error: Option<String>,
    /// 锁定状态（无论成功失败都返回，供前端实时展示）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lockout: Option<passwd_core::lockout::LockoutStatus>,
}

#[derive(Serialize)]
pub struct RestoreFromCloudResult {
    pub success: bool,
    /// 恢复的 items 数量
    pub items_restored: Option<usize>,
    pub error: Option<String>,
}

/// 从云端恢复密码库（用于新设备/重装后首次设置）
///
/// 流程：
/// 1. 如果本地已存在 vault.db，检查是否为空库（0 条 items）
///    - 空库：自动删除并继续恢复（处理卸载残留或错误创建的空库）
///    - 非空库：拒绝，提示用户先备份或重置
/// 2. 从云端下载 key_slots，用主密码解锁得到云端主密钥
/// 3. 从云端下载 op_log，用云端主密钥解密 payload 并 replay 到本地 items 表
#[tauri::command]
pub fn restore_from_cloud(
    password: String,
    config: SyncConfigInput,
    state: State<'_, AppState>,
) -> RestoreFromCloudResult {
    let vault_path = state.vault_path.lock().unwrap().clone();

    // 先清除内存中的 vault（关闭 SQLite 连接，释放文件锁）
    *state.vault.lock().unwrap() = None;

    // 1. 构造云端存储并测试连接（任何失败都不触碰本地文件）
    let provider_config = match config.to_provider_config() {
        Ok(c) => c,
        Err(e) => return RestoreFromCloudResult {
            success: false,
            items_restored: None,
            error: Some(e),
        },
    };
    let storage = match cloud::create_storage(&provider_config) {
        Ok(s) => s,
        Err(e) => return RestoreFromCloudResult {
            success: false,
            items_restored: None,
            error: Some(e.to_string()),
        },
    };
    if let Err(e) = storage.test_connection() {
        return RestoreFromCloudResult {
            success: false,
            items_restored: None,
            error: Some(format!("云端连接失败: {}", e)),
        };
    }

    // 2. 先验证云端凭据：下载 key_slots 并用主密码解锁（只读，不写本地）。
    //    主密码错误或云端无备份时立即返回，本地数据保持原样。
    if let Err(e) = Vault::verify_cloud_credentials(storage.as_ref(), &password) {
        let msg = match &e {
            passwd_core::vault::VaultError::KeySlot(_) => {
                "主密码与云端不匹配，无法解锁云端密钥槽".into()
            }
            passwd_core::vault::VaultError::Sync(sync_err) => match sync_err {
                passwd_core::sync::SyncError::Cloud(cloud_err)
                    if matches!(cloud_err, passwd_core::sync::cloud::CloudError::NotFound(_)) =>
                {
                    "云端还没有备份数据（未找到 key_slots.json），请先在原设备上执行一次同步".into()
                }
                _ => format!("云端凭据验证失败: {}", e),
            },
            _ => format!("云端凭据验证失败: {}", e),
        };
        return RestoreFromCloudResult {
            success: false,
            items_restored: None,
            error: Some(msg),
        };
    }

    // 3. 检查本地是否已存在密码库
    if vault_path.exists() {
        match LockedVault::open(&vault_path) {
            Ok(locked) => {
                let is_empty = match locked.is_empty_vault() {
                    Ok(b) => b,
                    Err(e) => return RestoreFromCloudResult {
                        success: false,
                        items_restored: None,
                        error: Some(format!("检查本地密码库失败: {}", e)),
                    },
                };
                if locked.is_initialized() && !is_empty {
                    // 非空库，拒绝恢复（保护用户数据）
                    return RestoreFromCloudResult {
                        success: false,
                        items_restored: None,
                        error: Some("本地已存在密码库且有数据，无法从云端恢复。请先在设置→关于中「重置密码库」".into()),
                    };
                }
                // 空库或已初始化但无数据：删除 vault.db 及相关文件，继续恢复
                drop(locked);
                let related_files = [
                    vault_path.clone(),
                    vault_path.with_extension("db-shm"),
                    vault_path.with_extension("db-wal"),
                    vault_path.with_extension("db.lockout.json"),
                    vault_path.with_extension("db.protection.json"),
                ];
                for f in &related_files {
                    if f.exists() {
                        let _ = std::fs::remove_file(f);
                    }
                }
            }
            Err(_) => {
                // vault.db 损坏或无法打开，直接删除
                let _ = std::fs::remove_file(&vault_path);
                let _ = std::fs::remove_file(vault_path.with_extension("db-shm"));
                let _ = std::fs::remove_file(vault_path.with_extension("db-wal"));
            }
        }
    }

    // 4. 执行恢复（本地库已确认可覆盖；恢复失败时 restore_from_cloud 会自行清理残留文件）
    match Vault::restore_from_cloud(&vault_path, &password, storage.as_ref()) {
        Ok(vault) => {
            // 统计恢复的 items 数量
            let items_count = passwd_core::storage::item_repo::list_items(vault.conn()).map(|v| v.len()).unwrap_or(0);
            *state.vault.lock().unwrap() = Some(vault);
            // 保存同步配置，方便后续自动同步
            let config_path = state.sync_config_path.lock().unwrap().clone();
            let provider = config.provider_name().to_string();
            let config_json = serde_json::to_value(&config).unwrap_or(serde_json::Value::Null);
            let stored = StoredSyncConfig {
                provider,
                config: config_json,
            };
            let _ = save_sync_config(&config_path, &stored);

            RestoreFromCloudResult {
                success: true,
                items_restored: Some(items_count),
                error: None,
            }
        }
        Err(e) => RestoreFromCloudResult {
            success: false,
            items_restored: None,
            error: Some(e.to_string()),
        },
    }
}

/// 读取暴力破解防护是否启用
/// 在 vault 锁定时无法访问 device_meta，因此使用独立的 lockout.json 文件旁路存储一个"启用状态镜像"。
/// set_protection_setting 命令在更新 device_meta 时会同步更新此镜像。
fn read_protection_enabled(vault_path: &std::path::Path) -> bool {
    // 通过 lockout.json 旁路文件读取（key: brute_force_protection）
    // 这里直接读 device_meta 的镜像文件
    let mirror = vault_path.with_extension("protection.json");
    if !mirror.exists() {
        // 默认启用暴力破解防护
        return true;
    }
    match std::fs::read_to_string(&mirror) {
        Ok(s) => s.trim() == "1",
        Err(_) => true,
    }
}

#[tauri::command]
pub fn unlock_with_password(
    password: String,
    state: State<'_, AppState>,
) -> UnlockResult {
    let path = state.vault_path.lock().unwrap().clone();
    let protection_enabled = read_protection_enabled(&path);

    // 1) 锁定检查：若处于锁定状态，直接拒绝
    if let Err(status) = passwd_core::lockout::check_before_attempt(&path, protection_enabled) {
        return UnlockResult {
            success: false,
            error: Some(format!(
                "尝试次数过多，已锁定。请等待 {} 秒后再试。",
                (status.remaining_ms + 999) / 1000
            )),
            lockout: Some(status),
        };
    }

    // 2) 尝试解锁
    let locked = match LockedVault::open(&path) {
        Ok(v) => v,
        Err(e) => return UnlockResult {
            success: false,
            error: Some(e.to_string()),
            lockout: None,
        },
    };
    match locked.unlock_with_password(&password) {
        Ok(v) => {
            // 成功：清零计数
            let _ = passwd_core::lockout::record_success(&path);
            *state.vault.lock().unwrap() = Some(v);
            let status = passwd_core::lockout::get_status(&path, protection_enabled)
                .unwrap_or_else(|_| default_lockout_status(protection_enabled));
            UnlockResult {
                success: true,
                error: None,
                lockout: Some(status),
            }
        }
        Err(_) => {
            // 失败：记录失败次数，可能触发锁定
            let status = passwd_core::lockout::record_failure(&path, protection_enabled)
                .unwrap_or_else(|_| default_lockout_status(protection_enabled));
            let error_msg = if status.locked {
                format!(
                    "主密码错误次数过多，已锁定 {} 秒。请稍后再试。",
                    status.current_lockout_secs
                )
            } else {
                // 锁定未触发，提示剩余尝试次数
                let remaining = status.threshold.saturating_sub(status.failed_attempts);
                if remaining <= 2 {
                    format!("主密码错误。剩余尝试次数 {} 次，超过将临时锁定。", remaining)
                } else {
                    "主密码错误".to_string()
                }
            };
            UnlockResult {
                success: false,
                error: Some(error_msg),
                lockout: Some(status),
            }
        }
    }
}

#[tauri::command]
pub fn unlock_with_mnemonic(
    mnemonic: String,
    state: State<'_, AppState>,
) -> UnlockResult {
    let path = state.vault_path.lock().unwrap().clone();
    let protection_enabled = read_protection_enabled(&path);

    // 1) 锁定检查
    if let Err(status) = passwd_core::lockout::check_before_attempt(&path, protection_enabled) {
        return UnlockResult {
            success: false,
            error: Some(format!(
                "尝试次数过多，已锁定。请等待 {} 秒后再试。",
                (status.remaining_ms + 999) / 1000
            )),
            lockout: Some(status),
        };
    }

    // 2) 尝试解锁
    let locked = match LockedVault::open(&path) {
        Ok(v) => v,
        Err(e) => return UnlockResult {
            success: false,
            error: Some(e.to_string()),
            lockout: None,
        },
    };
    match locked.unlock_with_mnemonic(&mnemonic) {
        Ok(v) => {
            let _ = passwd_core::lockout::record_success(&path);
            *state.vault.lock().unwrap() = Some(v);
            let status = passwd_core::lockout::get_status(&path, protection_enabled)
                .unwrap_or_else(|_| default_lockout_status(protection_enabled));
            UnlockResult {
                success: true,
                error: None,
                lockout: Some(status),
            }
        }
        Err(_) => {
            let status = passwd_core::lockout::record_failure(&path, protection_enabled)
                .unwrap_or_else(|_| default_lockout_status(protection_enabled));
            let error_msg = if status.locked {
                format!(
                    "恢复密钥错误次数过多，已锁定 {} 秒。请稍后再试。",
                    status.current_lockout_secs
                )
            } else {
                let remaining = status.threshold.saturating_sub(status.failed_attempts);
                if remaining <= 2 {
                    format!("恢复密钥无效。剩余尝试次数 {} 次，超过将临时锁定。", remaining)
                } else {
                    "恢复密钥无效".to_string()
                }
            };
            UnlockResult {
                success: false,
                error: Some(error_msg),
                lockout: Some(status),
            }
        }
    }
}

fn default_lockout_status(protection_enabled: bool) -> passwd_core::lockout::LockoutStatus {
    passwd_core::lockout::LockoutStatus {
        locked: false,
        remaining_ms: 0,
        failed_attempts: 0,
        threshold: passwd_core::lockout::FAILED_THRESHOLD,
        lockout_level: 0,
        protection_enabled,
        current_lockout_secs: 0,
        next_lockout_secs: passwd_core::lockout::lockout_secs_for_level(1),
    }
}

/// 查询当前锁定状态（前端轮询倒计时用）
#[tauri::command]
pub fn get_lockout_status(state: State<'_, AppState>) -> passwd_core::lockout::LockoutStatus {
    let path = state.vault_path.lock().unwrap().clone();
    let protection_enabled = read_protection_enabled(&path);
    passwd_core::lockout::get_status(&path, protection_enabled)
        .unwrap_or_else(|_| default_lockout_status(protection_enabled))
}

#[tauri::command]
pub fn is_vault_initialized(state: State<'_, AppState>) -> bool {
    let path = state.vault_path.lock().unwrap().clone();
    match LockedVault::open(&path) {
        Ok(v) => v.is_initialized(),
        Err(_) => false,
    }
}

#[tauri::command]
pub fn lock(state: State<'_, AppState>) {
    *state.vault.lock().unwrap() = None;
}

#[tauri::command]
pub fn is_unlocked(state: State<'_, AppState>) -> bool {
    state.vault.lock().unwrap().is_some()
}

#[derive(Deserialize)]
pub struct AddItemRequest {
    pub title: String,
    pub url: Option<String>,
    pub username: Option<String>,
    pub password: Option<String>,
    pub notes: Option<String>,
    pub totp_secret: Option<String>,
    /// 条目类型分类（"login" / "api_token" 等）。None 视为 "login"
    pub category_id: Option<String>,
    /// 自定义类型 ID（None 表示未关联自定义类型，仍是系统分类）
    #[serde(default)]
    pub type_id: Option<String>,
    /// 自定义分类文件夹 ID（用户归类，None=未归类）
    pub folder_id: Option<String>,
    /// 标签（明文）
    #[serde(default)]
    pub tags: Option<Vec<String>>,
    /// 自定义字段（加密 JSON BLOB）。API Token 类型的扩展信息存这里
    pub custom_fields: Option<serde_json::Value>,
}

#[derive(Serialize)]
pub struct AddItemResult {
    pub success: bool,
    pub id: Option<String>,
    pub error: Option<String>,
}

#[tauri::command]
pub fn add_item(req: AddItemRequest, state: State<'_, AppState>) -> AddItemResult {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        let item = Item {
            id: String::new(),
            title: req.title,
            url: req.url,
            username: req.username,
            password: req.password,
            notes: req.notes,
            totp_secret: req.totp_secret,
            custom_fields: req.custom_fields,
            category_id: req.category_id,
            type_id: req.type_id,
            folder_id: req.folder_id,
            tags: req.tags,
            icon: None,
            favorite: false,
            created_at: 0,
            updated_at: 0,
        };
        match vault.add_item(item) {
            Ok(id) => AddItemResult { success: true, id: Some(id), error: None },
            Err(e) => AddItemResult { success: false, id: None, error: Some(e.to_string()) },
        }
    } else {
        AddItemResult { success: false, id: None, error: Some("vault is locked".into()) }
    }
}

#[tauri::command]
pub fn list_items(state: State<'_, AppState>) -> Vec<ItemSummary> {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.list_items().unwrap_or_default()
    } else {
        vec![]
    }
}

/// 数据修订号（items + categories 聚合哈希）。
/// 前端 focus / vault-changed 时先查此值，未变化则跳过全量 list_items IPC。
#[tauri::command]
pub fn get_vault_revision(state: State<'_, AppState>) -> String {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.revision().unwrap_or_default()
    } else {
        String::new()
    }
}

#[tauri::command]
pub fn get_item(id: String, state: State<'_, AppState>) -> Option<Item> {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.get_item(&id).ok().flatten()
    } else {
        None
    }
}

#[tauri::command]
pub fn search_items(query: String, state: State<'_, AppState>) -> Vec<ItemSummary> {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.search_items(&query).unwrap_or_default()
    } else {
        vec![]
    }
}

#[tauri::command]
pub fn delete_item(id: String, state: State<'_, AppState>) -> bool {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.delete_item(&id).is_ok()
    } else {
        false
    }
}

#[tauri::command]
pub fn update_item(item: Item, state: State<'_, AppState>) -> bool {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.update_item(item).is_ok()
    } else {
        false
    }
}

/// 移动条目到指定文件夹（右键菜单 / 拖拽），保留其他字段不变。
/// folder_id 为 None 表示移动到"未归类"。
#[tauri::command]
pub fn move_item_to_folder(id: String, folder_id: Option<String>, state: State<'_, AppState>) -> bool {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.move_item_to_folder(&id, folder_id).is_ok()
    } else {
        false
    }
}

/// 设置条目标签（全量替换）
#[tauri::command]
pub fn set_item_tags(id: String, tags: Vec<String>, state: State<'_, AppState>) -> bool {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.set_item_tags(&id, tags).is_ok()
    } else {
        false
    }
}

/// 快速追加备注（详情页免编辑模式）。timestamp_label 为前端本地化格式化的时间文本
#[tauri::command]
pub fn add_quick_note(id: String, note: String, timestamp_label: String, state: State<'_, AppState>) -> bool {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.add_quick_note(&id, &note, &timestamp_label).is_ok()
    } else {
        false
    }
}

// ===== 分类管理（树状分类） =====

/// 列出所有分类（flat 列表，前端组装树）
#[tauri::command]
pub fn list_categories(state: State<'_, AppState>) -> Vec<passwd_core::storage::category_repo::Category> {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.list_categories().unwrap_or_default()
    } else {
        vec![]
    }
}

#[derive(Deserialize)]
pub struct CreateCategoryRequest {
    pub name: String,
    pub parent_id: Option<String>,
    pub icon: Option<String>,
}

#[derive(Serialize)]
pub struct CreateCategoryResult {
    pub success: bool,
    pub category: Option<passwd_core::storage::category_repo::Category>,
    pub error: Option<String>,
}

#[tauri::command]
pub fn create_category(req: CreateCategoryRequest, state: State<'_, AppState>) -> CreateCategoryResult {
    let guard = state.vault.lock().unwrap();
    match guard.as_ref() {
        Some(vault) => match vault.create_category(&req.name, req.parent_id, req.icon, false) {
            Ok(cat) => CreateCategoryResult { success: true, category: Some(cat), error: None },
            Err(e) => CreateCategoryResult { success: false, category: None, error: Some(e.to_string()) },
        },
        None => CreateCategoryResult { success: false, category: None, error: Some("vault is locked".into()) },
    }
}

#[derive(Deserialize)]
pub struct UpdateCategoryRequest {
    pub id: String,
    pub name: Option<String>,
    /// 修改父级。Some(Some(...)) 移到某父级下，Some(None) 移到顶级，None 不修改
    pub parent_id: Option<Option<String>>,
    pub icon: Option<Option<String>>,
}

#[tauri::command]
pub fn update_category(req: UpdateCategoryRequest, state: State<'_, AppState>) -> bool {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault
            .update_category(&req.id, req.name, req.parent_id, req.icon)
            .is_ok()
    } else {
        false
    }
}

#[tauri::command]
pub fn delete_category(id: String, state: State<'_, AppState>) -> bool {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.delete_category(&id).is_ok()
    } else {
        false
    }
}

#[derive(Deserialize)]
pub struct GeneratePasswordRequest {
    pub length: Option<usize>,
    pub uppercase: Option<bool>,
    pub lowercase: Option<bool>,
    pub digits: Option<bool>,
    pub symbols: Option<bool>,
}

#[derive(Serialize)]
pub struct GeneratePasswordResult {
    pub password: String,
}

/// 桌面端 UI 调用：生成密码
#[tauri::command]
pub fn generate_password(req: GeneratePasswordRequest) -> GeneratePasswordResult {
    let length = req.length.unwrap_or(20);
    let uppercase = req.uppercase.unwrap_or(true);
    let lowercase = req.lowercase.unwrap_or(true);
    let digits = req.digits.unwrap_or(true);
    let symbols = req.symbols.unwrap_or(true);

    let mut pool = String::new();
    if lowercase { pool.push_str("abcdefghijklmnopqrstuvwxyz"); }
    if uppercase { pool.push_str("ABCDEFGHIJKLMNOPQRSTUVWXYZ"); }
    if digits { pool.push_str("0123456789"); }
    if symbols { pool.push_str("!@#$%^&*()-_=+[]{}"); }
    if pool.is_empty() {
        pool.push_str("abcdefghijklmnopqrstuvwxyz");
    }
    let pool_bytes = pool.as_bytes();
    let mut rng = rand::thread_rng();
    use rand::Rng;
    let mut result = String::with_capacity(length);
    for _ in 0..length {
        let idx = rng.gen_range(0..pool_bytes.len());
        result.push(pool_bytes[idx] as char);
    }
    GeneratePasswordResult { password: result }
}

#[derive(Serialize)]
pub struct NativeMessagingHostInfo {
    pub host_name: String,
    pub exe_path: String,
    pub supported: bool,
    /// JSON 配置文件路径（建议位置）
    pub json_path: String,
    /// 当前已注册的 allowed_origins（来自 JSON）
    pub allowed_origins: Vec<String>,
    /// Chrome 注册表是否已写入
    pub chrome_registered: bool,
    /// Edge 注册表是否已写入
    pub edge_registered: bool,
}

/// 桌面端 Native Messaging Host 名称
pub const NM_HOST_NAME: &str = "com.passwd.app";

/// 计算 Native Messaging Host JSON 配置文件路径
/// 放在 vault.db 同目录的 `native_messaging_host.json`
fn native_messaging_json_path(state: &AppState) -> std::path::PathBuf {
    state
        .vault_path
        .lock()
        .unwrap()
        .parent()
        .unwrap_or(std::path::Path::new("."))
        .join("native_messaging_host.json")
}

/// 读取已存在的 JSON 配置（如果存在）
fn read_nm_json(path: &std::path::Path) -> Option<serde_json::Value> {
    let data = std::fs::read(path).ok()?;
    serde_json::from_slice(&data).ok()
}

/// 写入 JSON 配置文件
fn write_nm_json(path: &std::path::Path, config: &serde_json::Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let data = serde_json::to_vec_pretty(config).map_err(|e| e.to_string())?;
    std::fs::write(path, data).map_err(|e| e.to_string())
}

/// Native Messaging Host JSON 配置
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NmHostConfig {
    pub name: String,
    pub description: String,
    pub path: String,
    #[serde(rename = "type")]
    pub host_type: String,
    pub allowed_origins: Vec<String>,
}

/// 桌面端 UI 调用：查询 Native Messaging Host 信息（用于设置页展示）
#[tauri::command]
pub fn get_native_messaging_host_info(state: State<'_, AppState>) -> NativeMessagingHostInfo {
    let exe = std::env::current_exe().unwrap_or_default();
    let exe_str = exe.to_string_lossy().to_string();
    let json_path = native_messaging_json_path(&state);

    let (allowed_origins, json_exists) = match read_nm_json(&json_path) {
        Some(v) => {
            let origins = v
                .get("allowed_origins")
                .and_then(|o| o.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            (origins, true)
        }
        None => (vec![], false),
    };

    let _ = json_exists; // 仅用于语义清晰

    #[cfg(windows)]
    let (chrome_registered, edge_registered) = {
        let chrome = read_reg_default(NM_HOST_NAME, BrowserKind::Chrome);
        let edge = read_reg_default(NM_HOST_NAME, BrowserKind::Edge);
        (chrome.is_some(), edge.is_some())
    };
    #[cfg(not(windows))]
    let (chrome_registered, edge_registered) = (false, false);

    NativeMessagingHostInfo {
        host_name: NM_HOST_NAME.into(),
        exe_path: exe_str,
        supported: true,
        json_path: json_path.to_string_lossy().to_string(),
        allowed_origins,
        chrome_registered,
        edge_registered,
    }
}

#[derive(Serialize)]
pub struct RegisterNmResult {
    pub success: bool,
    pub error: Option<String>,
    pub json_path: Option<String>,
}

/// 注册 Native Messaging Host
/// - extension_ids: 用户提供的扩展 ID 列表（如 ["abcdefghijklmnopabcdefghijklmnop"]）
/// - chrome: 是否注册到 Chrome
/// - edge: 是否注册到 Edge
#[tauri::command]
pub fn register_native_messaging_host(
    extension_ids: Vec<String>,
    chrome: bool,
    edge: bool,
    state: State<'_, AppState>,
) -> RegisterNmResult {
    if extension_ids.is_empty() {
        return RegisterNmResult {
            success: false,
            error: Some("请至少填写一个扩展 ID".into()),
            json_path: None,
        };
    }

    // 清理扩展 ID：去空格、去 chrome-extension:// 前缀、去尾随斜杠
    let clean_ids: Vec<String> = extension_ids
        .into_iter()
        .filter_map(|id| {
            let trimmed = id.trim();
            if trimmed.is_empty() {
                return None;
            }
            let id = trimmed
                .strip_prefix("chrome-extension://")
                .unwrap_or(trimmed)
                .trim_end_matches('/');
            Some(id.to_string())
        })
        .collect();

    if clean_ids.is_empty() {
        return RegisterNmResult {
            success: false,
            error: Some("扩展 ID 格式无效".into()),
            json_path: None,
        };
    }

    let exe = match std::env::current_exe() {
        Ok(p) => p,
        Err(e) => {
            return RegisterNmResult {
                success: false,
                error: Some(format!("无法获取当前 EXE 路径: {}", e)),
                json_path: None,
            }
        }
    };
    let exe_str = exe.to_string_lossy().to_string();

    // Chrome Native Messaging 的 path 字段不能直接带命令行参数，
    // 因此生成一个 .bat 包装器在 vault.db 同目录，里面调用 EXE 并附加 --native-messaging 参数。
    let data_dir = state
        .vault_path
        .lock()
        .unwrap()
        .parent()
        .unwrap_or(std::path::Path::new("."))
        .to_path_buf();
    if let Err(e) = std::fs::create_dir_all(&data_dir) {
        return RegisterNmResult {
            success: false,
            error: Some(format!("创建数据目录失败: {}", e)),
            json_path: None,
        };
    }

    // 路径用绝对路径，避免依赖工作目录
    let bat_path = data_dir.join("passwd-nm-host.bat");
    // .bat 内容：
    // 1. 设置 PASSWD_DATA_DIR 环境变量，确保 NM host 进程与窗口模式使用同一个 vault.db
    //    （否则 NM host 继承浏览器环境，可能解析到不同的默认路径）
    // 2. 用绝对路径调用 EXE，附加 --native-messaging
    // 注意：bat 中路径含空格需引号；不输出额外内容以避免污染 stdio
    let data_dir_str = data_dir.to_string_lossy().replace('"', "");
    let bat_content = format!(
        "@echo off\r\nset \"PASSWD_DATA_DIR={data_dir}\"\r\n\"{exe}\" --native-messaging\r\n",
        data_dir = data_dir_str,
        exe = exe_str,
    );
    if let Err(e) = std::fs::write(&bat_path, bat_content.as_bytes()) {
        return RegisterNmResult {
            success: false,
            error: Some(format!("写入 .bat 包装器失败: {}", e)),
            json_path: None,
        };
    }

    let bat_str = bat_path.to_string_lossy().to_string();

    let allowed_origins: Vec<String> = clean_ids
        .iter()
        .map(|id| format!("chrome-extension://{}/", id))
        .collect();

    let config = NmHostConfig {
        name: NM_HOST_NAME.into(),
        description: "Passwd Desktop Native Messaging Host".into(),
        path: bat_str,
        host_type: "stdio".into(),
        allowed_origins,
    };

    let json_path = native_messaging_json_path(&state);
    let config_json = match serde_json::to_value(&config) {
        Ok(v) => v,
        Err(e) => {
            return RegisterNmResult {
                success: false,
                error: Some(format!("JSON 序列化失败: {}", e)),
                json_path: None,
            }
        }
    };

    if let Err(e) = write_nm_json(&json_path, &config_json) {
        return RegisterNmResult {
            success: false,
            error: Some(format!("写入 JSON 失败: {}", e)),
            json_path: None,
        };
    }

    let json_path_str = json_path.to_string_lossy().to_string();

    // 写入注册表
    #[cfg(windows)]
    {
        if chrome {
            if let Err(e) = write_reg(NM_HOST_NAME, BrowserKind::Chrome, &json_path) {
                return RegisterNmResult {
                    success: false,
                    error: Some(format!("写入 Chrome 注册表失败: {}", e)),
                    json_path: Some(json_path_str),
                };
            }
        } else {
            // 如果之前注册过但现在不需要，可选择清除
            let _ = remove_reg(NM_HOST_NAME, BrowserKind::Chrome);
        }
        if edge {
            if let Err(e) = write_reg(NM_HOST_NAME, BrowserKind::Edge, &json_path) {
                return RegisterNmResult {
                    success: false,
                    error: Some(format!("写入 Edge 注册表失败: {}", e)),
                    json_path: Some(json_path_str),
                };
            }
        } else {
            let _ = remove_reg(NM_HOST_NAME, BrowserKind::Edge);
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (chrome, edge);
        return RegisterNmResult {
            success: false,
            error: Some("非 Windows 平台暂不支持自动注册".into()),
            json_path: Some(json_path_str),
        };
    }

    RegisterNmResult {
        success: true,
        error: None,
        json_path: Some(json_path_str),
    }
}

#[derive(Serialize)]
pub struct UnregisterNmResult {
    pub success: bool,
    pub error: Option<String>,
}

/// 注销 Native Messaging Host（清除 Chrome 和 Edge 注册表项 + 删除 JSON）
#[tauri::command]
pub fn unregister_native_messaging_host(state: State<'_, AppState>) -> UnregisterNmResult {
    #[cfg(windows)]
    {
        if let Err(e) = remove_reg(NM_HOST_NAME, BrowserKind::Chrome) {
            return UnregisterNmResult {
                success: false,
                error: Some(format!("清除 Chrome 注册表失败: {}", e)),
            };
        }
        if let Err(e) = remove_reg(NM_HOST_NAME, BrowserKind::Edge) {
            return UnregisterNmResult {
                success: false,
                error: Some(format!("清除 Edge 注册表失败: {}", e)),
            };
        }
    }

    let json_path = native_messaging_json_path(&state);
    if json_path.exists() {
        if let Err(e) = std::fs::remove_file(&json_path) {
            return UnregisterNmResult {
                success: false,
                error: Some(format!("删除 JSON 失败: {}", e)),
            };
        }
    }

    UnregisterNmResult {
        success: true,
        error: None,
    }
}

// ===== Windows 注册表辅助 =====

#[cfg(windows)]
#[derive(Clone, Copy)]
enum BrowserKind {
    Chrome,
    Edge,
}

#[cfg(windows)]
impl BrowserKind {
    fn reg_path(&self, host_name: &str) -> String {
        match self {
            BrowserKind::Chrome => format!(
                r"Software\Google\Chrome\NativeMessagingHosts\{}",
                host_name
            ),
            BrowserKind::Edge => format!(
                r"Software\Microsoft\Edge\NativeMessagingHosts\{}",
                host_name
            ),
        }
    }
}

#[cfg(windows)]
fn read_reg_default(host_name: &str, browser: BrowserKind) -> Option<String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = hkcu.open_subkey(browser.reg_path(host_name)).ok()?;
    let value: String = key.get_value("").ok()?;
    Some(value)
}

#[cfg(windows)]
fn write_reg(host_name: &str, browser: BrowserKind, json_path: &std::path::Path) -> Result<(), String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::{RegKey, enums::KEY_SET_VALUE};
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = hkcu
        .create_subkey(browser.reg_path(host_name))
        .map_err(|e| e.to_string())?;
    // 设置默认值（空字符串名）
    let path_str = json_path.to_string_lossy().to_string();
    key.set_value("", &path_str)
        .map_err(|e| e.to_string())?;
    // 静默 unused 警告
    let _ = KEY_SET_VALUE;
    Ok(())
}

#[cfg(windows)]
fn remove_reg(host_name: &str, browser: BrowserKind) -> Result<(), String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    // 删除键（包括所有子键）
    hkcu.delete_subkey_all(browser.reg_path(host_name))
        .map_err(|e| e.to_string())
}

// ===== 同步相关 =====

/// 持久化的同步配置（与 sync_config.json 对应）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredSyncConfig {
    /// 提供商：jianguo / gitee
    pub provider: String,
    /// 提供商特定配置（明文 JSON）
    pub config: serde_json::Value,
}

/// 前端传入的同步配置（保留 provider 字段，区分坚果云/Gitee）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "provider", rename_all = "lowercase")]
pub enum SyncConfigInput {
    Jianguo {
        username: String,
        password: String,
        #[serde(default = "default_jianguo_base_dir")]
        base_dir: String,
    },
    Gitee {
        access_token: String,
        owner: String,
        repo: String,
        #[serde(default = "default_gitee_branch")]
        branch: String,
        #[serde(default = "default_gitee_sub_dir")]
        sub_dir: String,
    },
}

fn default_jianguo_base_dir() -> String {
    "passwd-sync".to_string()
}
fn default_gitee_branch() -> String {
    "main".to_string()
}
fn default_gitee_sub_dir() -> String {
    "passwd-sync".to_string()
}

impl SyncConfigInput {
    /// 转换为 passwd-core 的 SyncProviderConfig
    pub fn to_provider_config(&self) -> Result<SyncProviderConfig, String> {
        match self {
            SyncConfigInput::Jianguo { username, password, base_dir } => {
                if username.trim().is_empty() || password.is_empty() {
                    return Err("用户名和应用密码不能为空".into());
                }
                Ok(SyncProviderConfig::Jianguo(JianguoConfig {
                    username: username.clone(),
                    password: password.clone(),
                    base_dir: base_dir.clone(),
                }))
            }
            SyncConfigInput::Gitee { access_token, owner, repo, branch, sub_dir } => {
                if access_token.is_empty() || owner.trim().is_empty() || repo.trim().is_empty() {
                    return Err("令牌、所有者、仓库名不能为空".into());
                }
                Ok(SyncProviderConfig::Gitee(GiteeConfig {
                    access_token: access_token.clone(),
                    owner: owner.clone(),
                    repo: repo.clone(),
                    branch: branch.clone(),
                    sub_dir: sub_dir.clone(),
                }))
            }
        }
    }

    /// provider 名称
    pub fn provider_name(&self) -> &str {
        match self {
            SyncConfigInput::Jianguo { .. } => "jianguo",
            SyncConfigInput::Gitee { .. } => "gitee",
        }
    }
}

/// 读取持久化的同步配置
fn load_sync_config(path: &std::path::Path) -> Option<StoredSyncConfig> {
    let data = std::fs::read(path).ok()?;
    serde_json::from_slice(&data).ok()
}

/// 保存同步配置
fn save_sync_config(path: &std::path::Path, config: &StoredSyncConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let data = serde_json::to_vec_pretty(config).map_err(|e| e.to_string())?;
    std::fs::write(path, data).map_err(|e| e.to_string())
}

/// 删除同步配置
fn delete_sync_config(path: &std::path::Path) {
    let _ = std::fs::remove_file(path);
}

#[derive(Serialize)]
pub struct SyncConfigResult {
    pub success: bool,
    pub error: Option<String>,
}

/// 保存同步配置（不测试连接，仅写入文件）
#[tauri::command]
pub fn configure_sync_provider(
    config: SyncConfigInput,
    state: State<'_, AppState>,
) -> SyncConfigResult {
    // 验证配置可被构造
    if let Err(e) = config.to_provider_config() {
        return SyncConfigResult { success: false, error: Some(e) };
    }
    let path = state.sync_config_path.lock().unwrap().clone();
    let provider = config.provider_name().to_string();
    let config_json = serde_json::to_value(&config).unwrap_or(serde_json::Value::Null);
    let stored = StoredSyncConfig {
        provider,
        config: config_json,
    };
    match save_sync_config(&path, &stored) {
        Ok(()) => SyncConfigResult { success: true, error: None },
        Err(e) => SyncConfigResult { success: false, error: Some(e) },
    }
}

#[derive(Serialize)]
pub struct TestConnectionResult {
    pub success: bool,
    pub error: Option<String>,
}

/// 测试同步连接（不保存配置）
#[tauri::command]
pub fn test_sync_connection(config: SyncConfigInput) -> TestConnectionResult {
    let provider_config = match config.to_provider_config() {
        Ok(c) => c,
        Err(e) => return TestConnectionResult { success: false, error: Some(e) },
    };
    let storage = match cloud::create_storage(&provider_config) {
        Ok(s) => s,
        Err(e) => return TestConnectionResult { success: false, error: Some(e.to_string()) },
    };
    match storage.test_connection() {
        Ok(()) => TestConnectionResult { success: true, error: None },
        Err(e) => TestConnectionResult { success: false, error: Some(e.to_string()) },
    }
}

#[derive(Serialize)]
pub struct SyncResult {
    pub success: bool,
    pub stats: Option<SyncStats>,
    pub error: Option<String>,
}

/// 立即执行云同步
#[tauri::command]
pub fn run_sync_now(state: State<'_, AppState>) -> SyncResult {
    let guard = state.vault.lock().unwrap();
    let vault = match guard.as_ref() {
        Some(v) => v,
        None => return SyncResult {
            success: false,
            stats: None,
            error: Some("vault is locked".into()),
        },
    };

    // 读取已保存的同步配置
    let config_path = state.sync_config_path.lock().unwrap().clone();
    let stored = match load_sync_config(&config_path) {
        Some(c) => c,
        None => return SyncResult {
            success: false,
            stats: None,
            error: Some("尚未配置同步".into()),
        },
    };

    // 反序列化为 SyncConfigInput（接受 tag=provider 格式）
    let input: SyncConfigInput = match serde_json::from_value(stored.config) {
        Ok(c) => c,
        Err(e) => return SyncResult {
            success: false,
            stats: None,
            error: Some(format!("配置解析失败: {}", e)),
        },
    };

    let provider_config = match input.to_provider_config() {
        Ok(c) => c,
        Err(e) => return SyncResult {
            success: false,
            stats: None,
            error: Some(e),
        },
    };

    let storage = match cloud::create_storage(&provider_config) {
        Ok(s) => s,
        Err(e) => return SyncResult {
            success: false,
            stats: None,
            error: Some(e.to_string()),
        },
    };

    match vault.sync_with_cloud(storage.as_ref()) {
        Ok(stats) => SyncResult { success: true, stats: Some(stats), error: None },
        Err(e) => SyncResult { success: false, stats: None, error: Some(e.to_string()) },
    }
}

#[derive(Serialize)]
pub struct SyncStatus {
    /// 是否已配置同步
    pub configured: bool,
    /// 提供商名称
    pub provider: Option<String>,
    /// 上次同步时间（epoch ms）
    pub last_synced_at: Option<i64>,
    /// 上次同步的 op seq
    pub last_synced_op: Option<i64>,
    /// 本地未同步 op 数
    pub unsynced_count: Option<usize>,
    /// 错误信息
    pub error: Option<String>,
}

/// 获取同步状态（用于 Settings 页展示）
#[tauri::command]
pub fn get_sync_status(state: State<'_, AppState>) -> SyncStatus {
    let config_path = state.sync_config_path.lock().unwrap().clone();
    let stored = match load_sync_config(&config_path) {
        Some(c) => c,
        None => return SyncStatus {
            configured: false,
            provider: None,
            last_synced_at: None,
            last_synced_op: None,
            unsynced_count: None,
            error: None,
        },
    };
    let provider = stored.provider.clone();

    // 尝试从 vault 读取同步状态和未同步 op 数（需要 vault 已解锁）
    let guard = state.vault.lock().unwrap();
    let (last_synced_at, last_synced_op, unsynced_count) = match guard.as_ref() {
        Some(vault) => {
            let state_info = vault.get_sync_state(&stored.provider).ok().flatten();
            let unsynced = vault.unsynced_count().ok();
            (
                state_info.as_ref().map(|s| s.last_synced_at),
                state_info.as_ref().map(|s| s.last_synced_op),
                unsynced,
            )
        }
        None => (None, None, None),
    };

    SyncStatus {
        configured: true,
        provider: Some(provider),
        last_synced_at,
        last_synced_op,
        unsynced_count,
        error: None,
    }
}

/// 获取已保存的同步配置（回显到前端表单）
#[tauri::command]
pub fn get_sync_config(state: State<'_, AppState>) -> Option<StoredSyncConfig> {
    let path = state.sync_config_path.lock().unwrap().clone();
    load_sync_config(&path)
}

/// 清除同步配置
#[tauri::command]
pub fn clear_sync_config(state: State<'_, AppState>) -> bool {
    let path = state.sync_config_path.lock().unwrap().clone();
    delete_sync_config(&path);
    !path.exists()
}

#[derive(Serialize)]
pub struct ResetVaultResult {
    pub success: bool,
    pub error: Option<String>,
}

/// 重置密码库：删除本地所有数据（vault.db、锁定状态、同步配置等）
///
/// 用于：
/// - 卸载后残留数据清理不干净，需要重新初始化
/// - 在另一台机器上错误地手动设置了主密码，想改为从云端恢复
/// - 测试/调试需要回到初始状态
///
/// 删除的文件：
/// - vault.db, vault.db-shm, vault.db-wal
/// - vault.db.lockout.json, vault.db.protection.json
/// - sync_config.json
/// - close_behavior.json
///
/// 不删除：
/// - native_messaging_host.json / passwd-nm-host.bat（浏览器扩展注册，需手动卸载）
/// - 云端数据（只清本地）
#[tauri::command]
pub fn reset_vault(state: State<'_, AppState>) -> ResetVaultResult {
    // 1. 清除内存中的 vault
    *state.vault.lock().unwrap() = None;

    // 2. 删除 vault.db 及其关联文件
    let vault_path = state.vault_path.lock().unwrap().clone();
    let files_to_delete = [
        vault_path.clone(),
        vault_path.with_extension("db-shm"),
        vault_path.with_extension("db-wal"),
        vault_path.with_extension("db.lockout.json"),
        vault_path.with_extension("db.protection.json"),
    ];

    let mut errors = Vec::new();
    for f in &files_to_delete {
        if f.exists() {
            if let Err(e) = std::fs::remove_file(f) {
                errors.push(format!("{}: {}", f.display(), e));
            }
        }
    }

    // 3. 删除 sync_config.json
    let sync_config_path = state.sync_config_path.lock().unwrap().clone();
    if sync_config_path.exists() {
        if let Err(e) = std::fs::remove_file(&sync_config_path) {
            errors.push(format!("{}: {}", sync_config_path.display(), e));
        }
    }

    // 4. 删除 close_behavior.json
    let close_behavior_path = state.close_behavior_path.lock().unwrap().clone();
    if close_behavior_path.exists() {
        if let Err(e) = std::fs::remove_file(&close_behavior_path) {
            errors.push(format!("{}: {}", close_behavior_path.display(), e));
        }
    }

    if errors.is_empty() {
        ResetVaultResult {
            success: true,
            error: None,
        }
    } else {
        ResetVaultResult {
            success: false,
            error: Some(format!("部分文件删除失败: {}", errors.join("; "))),
        }
    }
}

// ===== 关闭行为设置 =====

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloseBehavior {
    /// "ask" | "tray" | "exit"
    pub mode: String,
    /// 是否不再询问
    pub remember: bool,
}

impl Default for CloseBehavior {
    fn default() -> Self {
        Self {
            mode: "ask".into(),
            remember: false,
        }
    }
}

pub fn load_close_behavior(path: &std::path::Path) -> CloseBehavior {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save_close_behavior(path: &std::path::Path, b: &CloseBehavior) {
    if let Ok(s) = serde_json::to_string_pretty(b) {
        let _ = std::fs::write(path, s);
    }
}

#[tauri::command]
pub fn get_close_behavior(state: State<'_, AppState>) -> CloseBehavior {
    let path = state.close_behavior_path.lock().unwrap().clone();
    load_close_behavior(&path)
}

#[tauri::command]
pub fn set_close_behavior(state: State<'_, AppState>, behavior: CloseBehavior) -> bool {
    let path = state.close_behavior_path.lock().unwrap().clone();
    save_close_behavior(&path, &behavior);
    true
}

/// 强制退出应用（绕过 CloseRequested 事件，由前端对话框"退出"按钮调用）
#[tauri::command]
pub fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

/// 执行安全审计：评估所有密码的暴力破解难度，返回安全等级报告
#[tauri::command]
pub fn security_audit(state: State<'_, AppState>) -> Result<SecurityAuditReport, String> {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.security_audit().map_err(|e| e.to_string())
    } else {
        Err("vault is locked".into())
    }
}

// ===== TOTP 验证码管理 =====

#[derive(Deserialize)]
pub struct AddTotpRequest {
    pub issuer: String,
    pub account: String,
    /// Base32 secret 或 otpauth:// URI
    pub secret: String,
    #[serde(default = "default_totp_algorithm")]
    pub algorithm: String,
    #[serde(default = "default_totp_digits")]
    pub digits: u32,
    #[serde(default = "default_totp_period")]
    pub period: u32,
    pub icon_color: Option<String>,
    pub icon_initial: Option<String>,
    #[serde(default)]
    pub favorite: bool,
}

fn default_totp_algorithm() -> String { "SHA1".into() }
fn default_totp_digits() -> u32 { 6 }
fn default_totp_period() -> u32 { 30 }

#[derive(Serialize)]
pub struct AddTotpResult {
    pub success: bool,
    pub id: Option<String>,
    pub error: Option<String>,
}

#[tauri::command]
pub fn add_totp(req: AddTotpRequest, state: State<'_, AppState>) -> AddTotpResult {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        // 如果 secret 是 otpauth:// URI，解析为完整配置
        let entry = if req.secret.starts_with("otpauth://") {
            match Vault::parse_totp_uri(&req.secret) {
                Ok(mut e) => {
                    e.icon_color = req.icon_color;
                    e.icon_initial = req.icon_initial;
                    e.favorite = req.favorite;
                    e
                }
                Err(e) => return AddTotpResult { success: false, id: None, error: Some(e.to_string()) },
            }
        } else {
            TotpEntry {
                id: String::new(),
                issuer: req.issuer,
                account: req.account,
                secret: req.secret,
                algorithm: parse_algorithm(&req.algorithm),
                digits: req.digits,
                period: req.period,
                icon_color: req.icon_color,
                icon_initial: req.icon_initial,
                favorite: req.favorite,
                created_at: 0,
                updated_at: 0,
                last_used_at: None,
                last_used_url: None,
            }
        };
        match vault.add_totp(entry) {
            Ok(id) => AddTotpResult { success: true, id: Some(id), error: None },
            Err(e) => AddTotpResult { success: false, id: None, error: Some(e.to_string()) },
        }
    } else {
        AddTotpResult { success: false, id: None, error: Some("vault is locked".into()) }
    }
}

fn parse_algorithm(s: &str) -> passwd_core::crypto::totp::TotpAlgorithm {
    use passwd_core::crypto::totp::TotpAlgorithm;
    match s.to_uppercase().as_str() {
        "SHA256" => TotpAlgorithm::Sha256,
        "SHA512" => TotpAlgorithm::Sha512,
        _ => TotpAlgorithm::Sha1,
    }
}

#[tauri::command]
pub fn list_totp(state: State<'_, AppState>) -> Vec<TotpEntrySummary> {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.list_totp().unwrap_or_default()
    } else {
        vec![]
    }
}

#[tauri::command]
pub fn get_totp(id: String, state: State<'_, AppState>) -> Option<TotpEntry> {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.get_totp(&id).ok().flatten()
    } else {
        None
    }
}

#[tauri::command]
pub fn search_totp(query: String, state: State<'_, AppState>) -> Vec<TotpEntrySummary> {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.search_totp(&query).unwrap_or_default()
    } else {
        vec![]
    }
}

#[tauri::command]
pub fn update_totp(entry: TotpEntry, state: State<'_, AppState>) -> bool {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.update_totp(entry).is_ok()
    } else {
        false
    }
}

#[tauri::command]
pub fn delete_totp(id: String, state: State<'_, AppState>) -> bool {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.delete_totp(&id).is_ok()
    } else {
        false
    }
}

#[tauri::command]
pub fn generate_totp_code(id: String, state: State<'_, AppState>) -> Result<TotpCodeResult, String> {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.generate_totp_code(&id).map_err(|e| e.to_string())
    } else {
        Err("vault is locked".into())
    }
}

#[tauri::command]
pub fn touch_totp_used(id: String, url: Option<String>, state: State<'_, AppState>) -> bool {
    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        vault.touch_totp_used(&id, url.as_deref()).is_ok()
    } else {
        false
    }
}

/// 解析 otpauth:// URI 为 TOTP 配置（前端预览用，不存储）
#[tauri::command]
pub fn parse_totp_uri(uri: String) -> Result<TotpEntry, String> {
    Vault::parse_totp_uri(&uri).map_err(|e| e.to_string())
}

// ===== 自定义密码类型（M1+M2 最小可用） =====

/// 列出所有自定义类型（含条目数）。空 vault 时返回空数组。
#[tauri::command]
pub fn list_custom_types(state: State<'_, AppState>) -> Vec<CustomTypeWithCount> {
    let guard = state.vault.lock().unwrap();
    guard
        .as_ref()
        .and_then(|v| v.list_custom_types_with_counts().ok())
        .unwrap_or_default()
}

/// 获取单个自定义类型（按 ID）
#[tauri::command]
pub fn get_custom_type(id: String, state: State<'_, AppState>) -> Option<CustomType> {
    let guard = state.vault.lock().unwrap();
    guard
        .as_ref()
        .and_then(|v| v.get_custom_type(&id).ok().flatten())
}

/// 创建或更新自定义类型（id 为空表示新建）。
/// 字段定义通过 JSON 字符串传入，避免 serde derive 与 Tauri 序列化的歧义。
#[derive(Deserialize)]
pub struct UpsertCustomTypeRequest {
    /// 为空表示新建
    pub id: String,
    pub name: String,
    pub icon: String,
    pub color: String,
    /// FieldDef 数组的 JSON 字符串
    pub field_defs_json: String,
    pub sort_order: i64,
}

#[derive(Serialize)]
pub struct UpsertCustomTypeResult {
    pub success: bool,
    pub custom_type: Option<CustomType>,
    pub error: Option<String>,
}

#[tauri::command]
pub fn upsert_custom_type(
    req: UpsertCustomTypeRequest,
    state: State<'_, AppState>,
) -> UpsertCustomTypeResult {
    use passwd_core::storage::custom_type_repo::FieldDef;

    let field_defs: Vec<FieldDef> = match serde_json::from_str(&req.field_defs_json) {
        Ok(v) => v,
        Err(e) => {
            return UpsertCustomTypeResult {
                success: false,
                custom_type: None,
                error: Some(format!("字段定义 JSON 解析失败: {}", e)),
            }
        }
    };

    // 基础校验
    if req.name.trim().is_empty() {
        return UpsertCustomTypeResult {
            success: false,
            custom_type: None,
            error: Some("类型名称不能为空".into()),
        };
    }
    if field_defs.is_empty() {
        return UpsertCustomTypeResult {
            success: false,
            custom_type: None,
            error: Some("至少需要一个字段".into()),
        };
    }
    // key 必填且唯一
    let mut seen_keys = std::collections::HashSet::new();
    for fd in &field_defs {
        if fd.key.trim().is_empty() {
            return UpsertCustomTypeResult {
                success: false,
                custom_type: None,
                error: Some("字段 key 不能为空".into()),
            };
        }
        if !seen_keys.insert(fd.key.clone()) {
            return UpsertCustomTypeResult {
                success: false,
                custom_type: None,
                error: Some(format!("字段 key 重复: {}", fd.key)),
            };
        }
    }

    let guard = state.vault.lock().unwrap();
    let vault = match guard.as_ref() {
        Some(v) => v,
        None => {
            return UpsertCustomTypeResult {
                success: false,
                custom_type: None,
                error: Some("vault is locked".into()),
            }
        }
    };

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);

    let ct = CustomType {
        id: req.id.clone(),
        name: req.name.trim().to_string(),
        icon: req.icon,
        color: req.color,
        field_defs,
        builtin: false,
        sort_order: req.sort_order,
        created_at: now,
        updated_at: now,
    };

    let result = if req.id.is_empty() {
        vault.create_custom_type(ct)
    } else {
        vault.update_custom_type(ct)
    };

    match result {
        Ok(ct) => UpsertCustomTypeResult {
            success: true,
            custom_type: Some(ct),
            error: None,
        },
        Err(e) => UpsertCustomTypeResult {
            success: false,
            custom_type: None,
            error: Some(e.to_string()),
        },
    }
}

/// 删除自定义类型。若仍有条目关联，后端返回错误。
#[derive(Serialize)]
pub struct DeleteCustomTypeResult {
    pub success: bool,
    pub error: Option<String>,
}

#[tauri::command]
pub fn delete_custom_type(
    id: String,
    state: State<'_, AppState>,
) -> DeleteCustomTypeResult {
    let guard = state.vault.lock().unwrap();
    let vault = match guard.as_ref() {
        Some(v) => v,
        None => {
            return DeleteCustomTypeResult {
                success: false,
                error: Some("vault is locked".into()),
            }
        }
    };
    match vault.delete_custom_type(&id) {
        Ok(()) => DeleteCustomTypeResult {
            success: true,
            error: None,
        },
        Err(e) => DeleteCustomTypeResult {
            success: false,
            error: Some(e.to_string()),
        },
    }
}

// ===== 诊断信息 =====

#[derive(Serialize)]
pub struct DiagnosticsInfo {
    /// 当前进程解析到的 vault.db 绝对路径
    pub vault_path: String,
    /// vault.db 文件是否存在
    pub vault_exists: bool,
    /// vault.db 文件大小（字节）
    pub vault_size: u64,
    /// 是否已解锁
    pub unlocked: bool,
    /// items 表条目数（未解锁时为 null）
    pub item_count: Option<i64>,
    /// 最近 5 条条目摘要（未解锁时为空）
    pub recent_items: Vec<RecentItemDiag>,
    /// PASSWD_DATA_DIR 环境变量当前值
    pub env_data_dir: Option<String>,
    /// 当前 EXE 路径
    pub exe_path: String,
    /// NM host .bat 文件路径
    pub nm_bat_path: String,
    /// .bat 文件是否存在
    pub nm_bat_exists: bool,
    /// .bat 文件内容（用于排查 PASSWD_DATA_DIR 是否正确写入）
    pub nm_bat_content: Option<String>,
}

#[derive(Serialize)]
pub struct RecentItemDiag {
    pub id: String,
    pub title: String,
    pub username: Option<String>,
    pub updated_at: i64,
}

/// 返回诊断信息（用于排查 NM host 与窗口模式 vault 路径不一致等问题）
#[tauri::command]
pub fn get_diagnostics(state: State<'_, AppState>) -> DiagnosticsInfo {
    let vault_path = state.vault_path.lock().unwrap().clone();
    let vault_exists = vault_path.exists();
    let vault_size = std::fs::metadata(&vault_path).map(|m| m.len()).unwrap_or(0);

    let env_data_dir = std::env::var("PASSWD_DATA_DIR").ok();
    let exe_path = std::env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();

    let data_dir = vault_path.parent().unwrap_or(std::path::Path::new("."));
    let nm_bat_path = data_dir.join("passwd-nm-host.bat");
    let nm_bat_exists = nm_bat_path.exists();
    let nm_bat_content = if nm_bat_exists {
        std::fs::read_to_string(&nm_bat_path).ok()
    } else {
        None
    };

    let guard = state.vault.lock().unwrap();
    let (unlocked, item_count, recent_items) = match guard.as_ref() {
        Some(vault) => {
            // 已解锁，可以查询
            let count: i64 = vault
                .conn()
                .query_row("SELECT COUNT(*) FROM items", [], |row| row.get(0))
                .unwrap_or(0);
            // 最近 5 条
            let mut stmt = vault
                .conn()
                .prepare(
                    "SELECT id, title, username, updated_at FROM items ORDER BY updated_at DESC LIMIT 5",
                )
                .ok();
            let recent = if let Some(ref mut s) = stmt {
                s.query_map([], |row| {
                    Ok(RecentItemDiag {
                        id: row.get(0)?,
                        title: row.get(1)?,
                        username: row.get(2)?,
                        updated_at: row.get(3)?,
                    })
                })
                .ok()
                .map(|iter| iter.filter_map(|r| r.ok()).collect())
                .unwrap_or_default()
            } else {
                vec![]
            };
            (true, Some(count), recent)
        }
        None => (false, None, vec![]),
    };

    DiagnosticsInfo {
        vault_path: vault_path.to_string_lossy().to_string(),
        vault_exists,
        vault_size,
        unlocked,
        item_count,
        recent_items,
        env_data_dir,
        exe_path,
        nm_bat_path: nm_bat_path.to_string_lossy().to_string(),
        nm_bat_exists,
        nm_bat_content,
    }
}

// ===== 安全中心：防护设置与主密码管理 =====

/// 防护设置项（与 device_meta 表的 key 对应）
/// - auto_lock_minutes: 0=关闭自动锁定，>0 表示闲置多少分钟后锁定
/// - brute_force_protection: "1"/"0"
/// - clipboard_auto_clear: "1"/"0"
/// - biometric_enabled: "1"/"0"
#[derive(Deserialize)]
pub struct ProtectionSettingInput {
    pub key: String,
    /// 字符串值（统一存储为字符串，与 device_meta 一致）
    pub value: String,
}

#[derive(Serialize)]
pub struct ProtectionSettingResult {
    pub success: bool,
    pub error: Option<String>,
}

/// 更新防护设置项（写入 device_meta）
#[tauri::command]
pub fn set_protection_setting(
    setting: ProtectionSettingInput,
    state: State<'_, AppState>,
) -> ProtectionSettingResult {
    // 白名单：仅允许这些 key 被前端修改
    const ALLOWED_KEYS: &[&str] = &[
        "auto_lock_minutes",
        "brute_force_protection",
        "clipboard_auto_clear",
        "biometric_enabled",
    ];
    if !ALLOWED_KEYS.contains(&setting.key.as_str()) {
        return ProtectionSettingResult {
            success: false,
            error: Some(format!("不允许修改的设置项: {}", setting.key)),
        };
    }

    let guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_ref() {
        match passwd_core::security::set_device_meta(vault.conn(), &setting.key, &setting.value) {
            Ok(()) => {
                // 暴力破解防护：同步写入旁路镜像文件（vault 锁定时也可读取）
                if setting.key == "brute_force_protection" {
                    let path = state.vault_path.lock().unwrap().clone();
                    let mirror = path.with_extension("protection.json");
                    let _ = std::fs::write(&mirror, &setting.value);
                }
                ProtectionSettingResult {
                    success: true,
                    error: None,
                }
            }
            Err(e) => ProtectionSettingResult {
                success: false,
                error: Some(e.to_string()),
            },
        }
    } else {
        ProtectionSettingResult {
            success: false,
            error: Some("vault is locked".into()),
        }
    }
}

/// 修改主密码
#[derive(Deserialize)]
pub struct ChangeMasterPasswordInput {
    pub old_password: String,
    pub new_password: String,
}

#[derive(Serialize)]
pub struct ChangeMasterPasswordResult {
    pub success: bool,
    pub error: Option<String>,
}

#[tauri::command]
pub fn change_master_password(
    input: ChangeMasterPasswordInput,
    state: State<'_, AppState>,
) -> ChangeMasterPasswordResult {
    let mut guard = state.vault.lock().unwrap();
    if let Some(vault) = guard.as_mut() {
        match vault.change_master_password(&input.old_password, &input.new_password) {
            Ok(()) => ChangeMasterPasswordResult {
                success: true,
                error: None,
            },
            Err(e) => ChangeMasterPasswordResult {
                success: false,
                error: Some(e.to_string()),
            },
        }
    } else {
        ChangeMasterPasswordResult {
            success: false,
            error: Some("vault is locked".into()),
        }
    }
}

/// 估算给定密码的强度信息（用于修改主密码时的实时反馈）
#[derive(Deserialize)]
pub struct EstimatePasswordInput {
    pub password: String,
}

#[derive(Serialize)]
pub struct PasswordStrengthInfo {
    /// 0-100
    pub score: u32,
    /// "weak" | "fair" | "good" | "strong"
    pub level: String,
    /// bits of entropy
    pub entropy_bits: f64,
    /// 估算破解时间（人类可读）
    pub estimated_crack_time: String,
    /// 问题标签列表
    pub issues: Vec<String>,
}

#[tauri::command]
pub fn estimate_password_strength(input: EstimatePasswordInput) -> PasswordStrengthInfo {
    use passwd_core::security::{calculate_entropy, estimate_crack_time, analyze_password};

    let entropy = calculate_entropy(&input.password);
    let crack_time = estimate_crack_time(entropy);
    let issues = analyze_password(&input.password);

    // 评分：基于熵值和 issue 数量
    let mut score = ((entropy / 100.0) * 100.0).min(100.0) as u32;
    // 每个 issue 扣 5 分
    score = score.saturating_sub((issues.len() as u32) * 5);

    let level = match score {
        s if s >= 80 => "strong",
        s if s >= 60 => "good",
        s if s >= 40 => "fair",
        _ => "weak",
    }
    .to_string();

    PasswordStrengthInfo {
        score,
        level,
        entropy_bits: (entropy * 10.0).round() / 10.0,
        estimated_crack_time: crack_time,
        issues,
    }
}
