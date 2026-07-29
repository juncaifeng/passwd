use crate::crypto::keyslot::{KeySlotCollection, Error as KeySlotError};
use crate::crypto::totp::{self, TotpConfig};
use crate::security;
use crate::storage::{db::Database, item_repo, keyslot_repo, totp_repo};
use crate::sync::{self, cloud::CloudStorage, SyncEngine, SyncStats};
use std::path::Path;

/// 已解锁的 Vault, 持有主密钥
pub struct Vault {
    db: Database,
    master_key: [u8; 32],
}

/// 锁定的 Vault, 未解密
pub struct LockedVault {
    db: Database,
}

impl LockedVault {
    /// 打开已有 vault 文件
    pub fn open(path: &Path) -> Result<Self, VaultError> {
        let db = Database::open(path)?;
        Ok(Self { db })
    }

    /// 用主密码解锁
    pub fn unlock_with_password(self, password: &str) -> Result<Vault, VaultError> {
        let collection = keyslot_repo::load_keyslots(self.db.conn())?;
        let master_key = collection.unlock_with_master_password(password.as_bytes())?;
        Ok(Vault { db: self.db, master_key })
    }

    /// 用助记词解锁
    pub fn unlock_with_mnemonic(self, mnemonic: &str) -> Result<Vault, VaultError> {
        let collection = keyslot_repo::load_keyslots(self.db.conn())?;
        let master_key = collection.unlock_with_mnemonic(mnemonic)?;
        Ok(Vault { db: self.db, master_key })
    }

    /// 检查是否已初始化 (有密钥槽)
    pub fn is_initialized(&self) -> bool {
        let count: i64 = self.db.conn()
            .query_row("SELECT COUNT(*) FROM key_slots WHERE enabled=1", [], |row| row.get(0))
            .unwrap_or(0);
        count > 0
    }
}

/// 创建新 vault 的结果
pub struct NewVault {
    pub vault: Vault,
    pub mnemonic: String,
}

/// 创建新 vault
pub fn create_vault(path: &Path, master_password: &str) -> Result<NewVault, VaultError> {
    let db = Database::open(path)?;
    let (collection, mnemonic) = KeySlotCollection::new_with_master_and_recovery(master_password.as_bytes())?;
    keyslot_repo::save_keyslots(db.conn(), &collection)?;
    let master_key = collection.unlock_with_master_password(master_password.as_bytes())?;
    // 记录主密码修改时间到 device_meta
    let now = now_ms().to_string();
    let _ = security::set_device_meta(db.conn(), "master_password_changed_at", &now);
    Ok(NewVault {
        vault: Vault { db, master_key },
        mnemonic,
    })
}

impl Vault {
    /// 添加密码条目
    pub fn add_item(&self, mut item: item_repo::Item) -> Result<String, VaultError> {
        if item.id.is_empty() {
            item.id = uuid::Uuid::now_v7().to_string();
        }
        let now = now_ms();
        if item.created_at == 0 { item.created_at = now; }
        if item.updated_at == 0 { item.updated_at = now; }
        item_repo::insert_item(self.db.conn(), &item, &self.master_key)?;
        // 同步：记录 upsert op（失败不影响主流程，仅记录日志）
        if let Err(e) = self.try_record_upsert(&item) {
            tracing::warn!("failed to record upsert op: {}", e);
        }
        Ok(item.id)
    }

    /// 获取密码条目 (解密)
    pub fn get_item(&self, id: &str) -> Result<Option<item_repo::Item>, VaultError> {
        Ok(item_repo::get_item_decrypted(self.db.conn(), id, &self.master_key)?)
    }

    /// 列出所有条目摘要
    pub fn list_items(&self) -> Result<Vec<item_repo::ItemSummary>, VaultError> {
        Ok(item_repo::list_items(self.db.conn())?)
    }

    /// 搜索条目
    pub fn search_items(&self, query: &str) -> Result<Vec<item_repo::ItemSummary>, VaultError> {
        Ok(item_repo::search_items(self.db.conn(), query)?)
    }

    /// 按 URL 模糊查询条目（用于浏览器插件自动填充）
    pub fn search_by_url(&self, url: &str) -> Result<Vec<item_repo::ItemSummary>, VaultError> {
        Ok(item_repo::search_by_url(self.db.conn(), url)?)
    }

    /// 获取数据库连接引用（供 native messaging 等内部模块使用）
    pub fn conn(&self) -> &rusqlite::Connection {
        self.db.conn()
    }

    /// 主密钥引用（供 native messaging 解密使用）
    pub fn master_key(&self) -> &[u8; 32] {
        &self.master_key
    }

    /// 更新条目
    pub fn update_item(&self, item: item_repo::Item) -> Result<(), VaultError> {
        let mut item = item;
        item.updated_at = now_ms();
        item_repo::update_item(self.db.conn(), &item, &self.master_key)?;
        // 同步：记录 upsert op
        if let Err(e) = self.try_record_upsert(&item) {
            tracing::warn!("failed to record upsert op: {}", e);
        }
        Ok(())
    }

    /// 删除条目 (软删除)
    pub fn delete_item(&self, id: &str) -> Result<(), VaultError> {
        let deleted_at = now_ms();
        item_repo::delete_item(self.db.conn(), id)?;
        // 同步：记录 delete op
        if let Err(e) = self.try_record_delete(id, deleted_at) {
            tracing::warn!("failed to record delete op: {}", e);
        }
        Ok(())
    }

    /// 修改主密码
    pub fn change_master_password(&mut self, old_password: &str, new_password: &str) -> Result<(), VaultError> {
        let mut collection = keyslot_repo::load_keyslots(self.db.conn())?;
        collection.change_master_password(old_password.as_bytes(), new_password.as_bytes())?;
        keyslot_repo::save_keyslots(self.db.conn(), &collection)?;
        // 更新主密码修改时间到 device_meta
        let now = now_ms().to_string();
        let _ = security::set_device_meta(self.db.conn(), "master_password_changed_at", &now);
        // 主密钥 K 不变, self.master_key 无需更新
        Ok(())
    }

    /// 执行安全审计
    pub fn security_audit(&self) -> Result<security::SecurityAuditReport, VaultError> {
        Ok(security::audit(&self.db, &self.master_key)?)
    }

    /// 锁定 (销毁主密钥)
    pub fn lock(self) -> LockedVault {
        LockedVault { db: self.db }
        // master_key 在 drop 时被释放
    }

    // ===== 同步相关 =====

    /// 构造同步引擎（每次操作时构造，因为 SyncEngine 借用 conn/master_key）
    pub fn sync_engine(&self) -> Result<SyncEngine<'_>, VaultError> {
        Ok(SyncEngine::new(self.db.conn(), &self.master_key)?)
    }

    /// 执行云同步：下载 → 应用 → 合并 → 上传
    pub fn sync_with_cloud(&self, storage: &dyn CloudStorage) -> Result<SyncStats, VaultError> {
        let engine = self.sync_engine()?;
        Ok(engine.sync_with_cloud(storage)?)
    }

    /// 获取本地未同步 op 数量
    pub fn unsynced_count(&self) -> Result<usize, VaultError> {
        let engine = self.sync_engine()?;
        Ok(engine.get_unsynced_ops()?.len())
    }

    /// 重建 op_log：为 items 表中尚未有 op 记录的条目补齐 upsert op
    ///
    /// 适用场景：旧版数据库在引入同步功能前创建，items 有数据但 op_log 为空，
    /// 导致首次同步"待同步:0条"。调用本方法后，所有 items 都会有对应的 op_log
    /// 记录，下次同步即可全量上传到云端。
    ///
    /// 返回：本次重建新增的 op 数量
    pub fn rebuild_op_log(&self) -> Result<usize, VaultError> {
        let engine = self.sync_engine()?;
        Ok(engine.rebuild_op_log_from_items()?)
    }

    /// 获取同步状态（最后同步时间、最后同步 op 序号）
    pub fn get_sync_state(&self, provider: &str) -> Result<Option<SyncStateInfo>, VaultError> {
        let engine = self.sync_engine()?;
        let state = engine.get_sync_state(provider)?;
        Ok(state.map(|s| SyncStateInfo {
            provider: s.provider,
            last_synced_op: s.last_synced_op,
            last_synced_at: s.last_synced_at,
        }))
    }

    /// 内部：记录 upsert op（仅日志级别错误，不向上抛）
    fn try_record_upsert(&self, item: &item_repo::Item) -> Result<(), VaultError> {
        let engine = self.sync_engine()?;
        engine.record_upsert(item)?;
        Ok(())
    }

    /// 内部：记录 delete op
    fn try_record_delete(&self, item_id: &str, ts: i64) -> Result<(), VaultError> {
        let engine = self.sync_engine()?;
        engine.record_delete(item_id, ts)?;
        Ok(())
    }

    // ===== TOTP 验证码管理 =====

    /// 添加 TOTP 条目
    pub fn add_totp(&self, mut entry: totp_repo::TotpEntry) -> Result<String, VaultError> {
        if entry.id.is_empty() {
            entry.id = uuid::Uuid::now_v7().to_string();
        }
        let now = now_ms();
        if entry.created_at == 0 { entry.created_at = now; }
        if entry.updated_at == 0 { entry.updated_at = now; }
        totp_repo::insert_totp(self.db.conn(), &entry, &self.master_key)?;
        Ok(entry.id)
    }

    /// 获取 TOTP 条目（解密 secret）
    pub fn get_totp(&self, id: &str) -> Result<Option<totp_repo::TotpEntry>, VaultError> {
        Ok(totp_repo::get_totp(self.db.conn(), id, &self.master_key)?)
    }

    /// 列出所有 TOTP 条目（摘要，不含 secret）
    pub fn list_totp(&self) -> Result<Vec<totp_repo::TotpEntrySummary>, VaultError> {
        Ok(totp_repo::list_totp(self.db.conn())?)
    }

    /// 搜索 TOTP 条目
    pub fn search_totp(&self, query: &str) -> Result<Vec<totp_repo::TotpEntrySummary>, VaultError> {
        Ok(totp_repo::search_totp(self.db.conn(), query)?)
    }

    /// 更新 TOTP 条目
    pub fn update_totp(&self, mut entry: totp_repo::TotpEntry) -> Result<(), VaultError> {
        entry.updated_at = now_ms();
        totp_repo::update_totp(self.db.conn(), &entry, &self.master_key)?;
        Ok(())
    }

    /// 删除 TOTP 条目（软删除）
    pub fn delete_totp(&self, id: &str) -> Result<(), VaultError> {
        totp_repo::delete_totp(self.db.conn(), id)?;
        Ok(())
    }

    /// 记录 TOTP 最近使用
    pub fn touch_totp_used(&self, id: &str, url: Option<&str>) -> Result<(), VaultError> {
        totp_repo::touch_used(self.db.conn(), id, url)?;
        Ok(())
    }

    /// 生成当前 TOTP 验证码（不记录使用）
    pub fn generate_totp_code(&self, id: &str) -> Result<TotpCodeResult, VaultError> {
        let entry = totp_repo::get_totp(self.db.conn(), id, &self.master_key)?
            .ok_or(VaultError::TotpNotFound)?;
        let config = TotpConfig {
            issuer: entry.issuer.clone(),
            account: entry.account.clone(),
            secret: entry.secret.clone(),
            algorithm: entry.algorithm,
            digits: entry.digits,
            period: entry.period,
        };
        let code = totp::generate_totp(&config, 0)
            .map_err(|e| VaultError::TotpGen(e.to_string()))?;
        Ok(TotpCodeResult {
            code: code.code,
            remaining_seconds: code.remaining_seconds,
            current_period: code.current_period,
            period: entry.period,
            digits: entry.digits,
        })
    }

    /// 解析 otpauth URI 为 TOTP 条目（不存储）
    pub fn parse_totp_uri(uri: &str) -> Result<totp_repo::TotpEntry, VaultError> {
        let config = totp::parse_otpauth_uri(uri)
            .map_err(|e| VaultError::TotpGen(e.to_string()))?;
        let now = now_ms();
        Ok(totp_repo::TotpEntry {
            id: String::new(),
            issuer: config.issuer,
            account: config.account,
            secret: config.secret,
            algorithm: config.algorithm,
            digits: config.digits,
            period: config.period,
            icon_color: None,
            icon_initial: None,
            favorite: false,
            created_at: now,
            updated_at: now,
            last_used_at: None,
            last_used_url: None,
        })
    }
}

/// TOTP 生成结果（前端展示用）
#[derive(Debug, Clone, serde::Serialize)]
pub struct TotpCodeResult {
    pub code: String,
    pub remaining_seconds: u32,
    pub current_period: u64,
    pub period: u32,
    pub digits: u32,
}

/// 同步状态信息（前端展示用）
#[derive(Debug, Clone, serde::Serialize)]
pub struct SyncStateInfo {
    pub provider: String,
    pub last_synced_op: i64,
    pub last_synced_at: i64,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64
}

#[derive(Debug, thiserror::Error)]
pub enum VaultError {
    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("key slot error: {0}")]
    KeySlot(#[from] KeySlotError),
    #[error("item error: {0}")]
    Item(#[from] item_repo::Error),
    #[error("keyslot repo error: {0}")]
    KeyslotRepo(#[from] keyslot_repo::Error),
    #[error("sync error: {0}")]
    Sync(#[from] sync::SyncError),
    #[error("security audit error: {0}")]
    Security(#[from] security::Error),
    #[error("TOTP repository error: {0}")]
    TotpRepo(#[from] totp_repo::Error),
    #[error("TOTP entry not found")]
    TotpNotFound,
    #[error("TOTP generation failed: {0}")]
    TotpGen(String),
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::NamedTempFile;

    #[test]
    fn test_create_and_unlock_vault() {
        let tmp = NamedTempFile::new().unwrap();
        let password = "my-master-password";

        let created = create_vault(tmp.path(), password).unwrap();
        assert!(!created.mnemonic.is_empty());
        let word_count = created.mnemonic.split_whitespace().count();
        assert_eq!(word_count, 24);

        // 添加条目
        let item = item_repo::Item {
            id: String::new(),
            title: "Test Site".into(),
            url: Some("https://test.com".into()),
            username: Some("user".into()),
            password: Some("secret123".into()),
            notes: None,
            totp_secret: None,
            custom_fields: None,
            category_id: None,
            icon: None,
            favorite: false,
            created_at: 0,
            updated_at: 0,
        };
        let item_id = created.vault.add_item(item).unwrap();

        // 锁定
        let locked = created.vault.lock();

        // 用主密码解锁
        let unlocked = locked.unlock_with_password(password).unwrap();
        let item = unlocked.get_item(&item_id).unwrap().unwrap();
        assert_eq!(item.title, "Test Site");
        assert_eq!(item.password, Some("secret123".into()));
    }

    #[test]
    fn test_full_crud_flow() {
        let tmp = NamedTempFile::new().unwrap();
        let created = create_vault(tmp.path(), "password").unwrap();
        let vault = created.vault;

        // Create
        let item = item_repo::Item {
            id: String::new(),
            title: "GitHub".into(),
            url: Some("https://github.com".into()),
            username: Some("user@github.com".into()),
            password: Some("gh-password".into()),
            notes: Some("personal account".into()),
            totp_secret: None,
            custom_fields: None,
            category_id: None,
            icon: None,
            favorite: false,
            created_at: 0,
            updated_at: 0,
        };
        let id = vault.add_item(item).unwrap();

        // Read
        let item = vault.get_item(&id).unwrap().unwrap();
        assert_eq!(item.title, "GitHub");

        // List
        let list = vault.list_items().unwrap();
        assert_eq!(list.len(), 1);

        // Update
        let mut item = item;
        item.title = "GitHub Inc".into();
        vault.update_item(item).unwrap();
        let updated = vault.get_item(&id).unwrap().unwrap();
        assert_eq!(updated.title, "GitHub Inc");

        // Search
        let results = vault.search_items("github").unwrap();
        assert_eq!(results.len(), 1);

        // Delete
        vault.delete_item(&id).unwrap();
        assert!(vault.get_item(&id).unwrap().is_none());
        let list = vault.list_items().unwrap();
        assert_eq!(list.len(), 0);
    }

    #[test]
    fn test_change_master_password() {
        let tmp = NamedTempFile::new().unwrap();
        let created = create_vault(tmp.path(), "old-password").unwrap();
        let mut vault = created.vault;

        // 添加条目
        let item = item_repo::Item {
            id: String::new(),
            title: "Test".into(),
            url: None, username: None,
            password: Some("secret".into()),
            notes: None, totp_secret: None, custom_fields: None,
            category_id: None, icon: None, favorite: false,
            created_at: 0, updated_at: 0,
        };
        let id = vault.add_item(item).unwrap();

        // 改密码
        vault.change_master_password("old-password", "new-password").unwrap();

        // 锁定后用新密码解锁
        let locked = vault.lock();
        let unlocked = locked.unlock_with_password("new-password").unwrap();
        let item = unlocked.get_item(&id).unwrap().unwrap();
        assert_eq!(item.password, Some("secret".into()));
    }
}
