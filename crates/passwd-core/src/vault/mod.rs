use crate::crypto::keyslot::{KeySlotCollection, Error as KeySlotError};
use crate::storage::{db::Database, item_repo, keyslot_repo};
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

    /// 更新条目
    pub fn update_item(&self, item: item_repo::Item) -> Result<(), VaultError> {
        let mut item = item;
        item.updated_at = now_ms();
        item_repo::update_item(self.db.conn(), &item, &self.master_key)?;
        Ok(())
    }

    /// 删除条目 (软删除)
    pub fn delete_item(&self, id: &str) -> Result<(), VaultError> {
        item_repo::delete_item(self.db.conn(), id)?;
        Ok(())
    }

    /// 修改主密码
    pub fn change_master_password(&mut self, old_password: &str, new_password: &str) -> Result<(), VaultError> {
        let mut collection = keyslot_repo::load_keyslots(self.db.conn())?;
        collection.change_master_password(old_password.as_bytes(), new_password.as_bytes())?;
        keyslot_repo::save_keyslots(self.db.conn(), &collection)?;
        // 主密钥 K 不变, self.master_key 无需更新
        Ok(())
    }

    /// 锁定 (销毁主密钥)
    pub fn lock(self) -> LockedVault {
        LockedVault { db: self.db }
        // master_key 在 drop 时被释放
    }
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
