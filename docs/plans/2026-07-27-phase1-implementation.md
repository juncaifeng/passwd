# Phase 1: 核心库 + 桌面端 MVP 实现计划

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 构建可独立使用的本地密码管理器桌面端，包含 Rust 加密核心库、SQLite 存储、React UI。

**Architecture:** Rust workspace 含 passwd-core 共享库（crypto/storage/vault 模块）+ Tauri v2 桌面应用。前端 React + TypeScript + Tailwind + Shadcn/UI。TDD 开发，每步可独立验证。

**Tech Stack:** Rust (argon2, chacha20poly1305, rusqlite, bip39, uuid), Tauri v2, React 18, TypeScript, Vite, Tailwind CSS, Shadcn/UI, Zustand

---

## Task 1: 初始化项目骨架

**Files:**
- Create: `Cargo.toml` (workspace 根)
- Create: `crates/passwd-core/Cargo.toml`
- Create: `crates/passwd-core/src/lib.rs`
- Create: `apps/desktop/package.json`
- Create: `pnpm-workspace.yaml`
- Create: `.gitignore`

**Step 1: 创建 Cargo workspace 根**

`Cargo.toml`:
```toml
[workspace]
members = ["crates/passwd-core", "apps/desktop/src-tauri"]
resolver = "2"

[workspace.package]
version = "0.1.0"
edition = "2021"
license = "MIT"
```

**Step 2: 创建 passwd-core crate 骨架**

`crates/passwd-core/Cargo.toml`:
```toml
[package]
name = "passwd-core"
version.workspace = true
edition.workspace = true

[dependencies]
argon2 = "0.5"
chacha20poly1305 = "0.10"
rand = "0.8"
rusqlite = { version = "0.31", features = ["bundled"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
uuid = { version = "1", features = ["v7"] }
bip39 = "2"
thiserror = "1"
tracing = "0.1"
```

`crates/passwd-core/src/lib.rs`:
```rust
pub mod crypto;
pub mod storage;
pub mod vault;
```

**Step 3: 创建 pnpm workspace**

`pnpm-workspace.yaml`:
```yaml
packages:
  - "apps/*"
  - "packages/*"
```

`apps/desktop/package.json`:
```json
{
  "name": "@passwd/desktop",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc && vite build",
    "preview": "vite preview",
    "tauri": "tauri"
  }
}
```

**Step 4: 创建 .gitignore**

```
/target
/node_modules
/dist
.DS_Store
*.log
.env
```

**Step 5: 验证 workspace 编译**

Run: `cargo check`
Expected: 编译通过（可能有 unused warning）

**Step 6: Commit**

```bash
git add -A
git commit -m "chore: init project skeleton with cargo workspace and pnpm monorepo"
```

---

## Task 2: Crypto 模块 - 密钥派生 (KDF)

**Files:**
- Create: `crates/passwd-core/src/crypto/mod.rs`
- Create: `crates/passwd-core/src/crypto/kdf.rs`

**Step 1: 写 KDF 测试**

`crates/passwd-core/src/crypto/mod.rs`:
```rust
pub mod kdf;
pub mod cipher;
pub mod keyslot;
```

`crates/passwd-core/src/crypto/kdf.rs`:
```rust
use argon2::{Argon2, Algorithm, Version, Params};
use rand::RngCore;

/// Argon2id 参数
pub const KDF_TIME_COST: u32 = 3;
pub const KDF_MEMORY_COST: u32 = 65536; // 64 MB
pub const KDF_PARALLELISM: u32 = 4;
pub const SALT_LEN: usize = 16;
pub const KEY_LEN: usize = 32; // 256-bit

/// KDF 参数, 可序列化存储
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct KdfParams {
    pub time_cost: u32,
    pub memory_cost: u32,
    pub parallelism: u32,
    pub salt: Vec<u8>,
}

impl Default for KdfParams {
    fn default() -> Self {
        let mut salt = vec![0u8; SALT_LEN];
        rand::thread_rng().fill_bytes(&mut salt);
        Self {
            time_cost: KDF_TIME_COST,
            memory_cost: KDF_MEMORY_COST,
            parallelism: KDF_PARALLELISM,
            salt,
        }
    }
}

/// 从密码派生 256-bit 密钥
pub fn derive_key(password: &[u8], params: &KdfParams) -> Result<[u8; KEY_LEN], argon2::Error> {
    let argon2 = Argon2::new(
        Algorithm::Argon2id,
        Version::V0x13,
        Params::new(params.memory_cost, params.time_cost, params.parallelism, Some(KEY_LEN))?,
    );
    let mut key = [0u8; KEY_LEN];
    argon2.hash_password_into(password, &params.salt, &mut key)?;
    Ok(key)
}

/// 生成随机 salt
pub fn generate_salt() -> Vec<u8> {
    let mut salt = vec![0u8; SALT_LEN];
    rand::thread_rng().fill_bytes(&mut salt);
    salt
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_derive_key_deterministic() {
        let params = KdfParams {
            time_cost: 1,
            memory_cost: 4096,
            parallelism: 1,
            salt: vec![0u8; SALT_LEN],
        };
        let key1 = derive_key(b"password123", &params).unwrap();
        let key2 = derive_key(b"password123", &params).unwrap();
        assert_eq!(key1, key2);
    }

    #[test]
    fn test_different_passwords_different_keys() {
        let params = KdfParams {
            time_cost: 1,
            memory_cost: 4096,
            parallelism: 1,
            salt: vec![0u8; SALT_LEN],
        };
        let key1 = derive_key(b"password123", &params).unwrap();
        let key2 = derive_key(b"password456", &params).unwrap();
        assert_ne!(key1, key2);
    }

    #[test]
    fn test_different_salts_different_keys() {
        let mut salt1 = vec![0u8; SALT_LEN];
        let mut salt2 = vec![0u8; SALT_LEN];
        salt2[0] = 1;
        let params1 = KdfParams { time_cost: 1, memory_cost: 4096, parallelism: 1, salt: salt1 };
        let params2 = KdfParams { time_cost: 1, memory_cost: 4096, parallelism: 1, salt: salt2 };
        let key1 = derive_key(b"password123", &params1).unwrap();
        let key2 = derive_key(b"password123", &params2).unwrap();
        assert_ne!(key1, key2);
    }
}
```

**Step 2: 运行测试**

Run: `cargo test -p passwd-core crypto::kdf`
Expected: 3 tests passed

**Step 3: Commit**

```bash
git add crates/passwd-core/src/crypto/
git commit -m "feat(core): add Argon2id key derivation module with tests"
```

---

## Task 3: Crypto 模块 - 对称加密 (Cipher)

**Files:**
- Create: `crates/passwd-core/src/crypto/cipher.rs`

**Step 1: 写加密/解密模块**

`crates/passwd-core/src/crypto/cipher.rs`:
```rust
use chacha20poly1305::{
    ChaCha20Poly1305, KeyInit, Nonce, aead::{Aead, OsRng, AeadCore},
};
use rand::RngCore;

pub const NONCE_LEN: usize = 12; // 96-bit nonce for ChaCha20-Poly1305
pub const TAG_LEN: usize = 16;   // Poly1305 auth tag

/// 加密结果: nonce + ciphertext (含 auth tag)
pub fn encrypt(key: &[u8; 32], plaintext: &[u8]) -> Result<Vec<u8>, chacha20poly1305::Error> {
    let cipher = ChaCha20Poly1305::new(key.into());
    let nonce = ChaCha20Poly1305::generate_nonce(&mut OsRng);
    let ciphertext = cipher.encrypt(&nonce, plaintext)?;
    // 输出格式: nonce(12B) || ciphertext
    let mut result = Vec::with_capacity(NONCE_LEN + ciphertext.len());
    result.extend_from_slice(&nonce);
    result.extend_from_slice(&ciphertext);
    Ok(result)
}

/// 解密: 输入为 nonce + ciphertext
pub fn decrypt(key: &[u8; 32], data: &[u8]) -> Result<Vec<u8>, chacha20poly1305::Error> {
    if data.len() < NONCE_LEN {
        return Err(chacha20poly1305::Error);
    }
    let (nonce_bytes, ciphertext) = data.split_at(NONCE_LEN);
    let nonce = Nonce::from_slice(nonce_bytes);
    let cipher = ChaCha20Poly1305::new(key.into());
    cipher.decrypt(nonce, ciphertext)
}

/// 生成随机 256-bit 密钥
pub fn generate_key() -> [u8; 32] {
    let mut key = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut key);
    key
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_encrypt_decrypt_roundtrip() {
        let key = generate_key();
        let plaintext = b"hello world this is a secret password";
        let encrypted = encrypt(&key, plaintext).unwrap();
        let decrypted = decrypt(&key, &encrypted).unwrap();
        assert_eq!(decrypted, plaintext);
    }

    #[test]
    fn test_encrypt_different_each_time() {
        let key = generate_key();
        let plaintext = b"same plaintext";
        let enc1 = encrypt(&key, plaintext).unwrap();
        let enc2 = encrypt(&key, plaintext).unwrap();
        // nonce 不同, 密文不同
        assert_ne!(enc1, enc2);
        // 但都能解密
        assert_eq!(decrypt(&key, &enc1).unwrap(), plaintext);
        assert_eq!(decrypt(&key, &enc2).unwrap(), plaintext);
    }

    #[test]
    fn test_decrypt_with_wrong_key_fails() {
        let key1 = generate_key();
        let key2 = generate_key();
        let encrypted = encrypt(&key1, b"secret").unwrap();
        assert!(decrypt(&key2, &encrypted).is_err());
    }

    #[test]
    fn test_tampered_ciphertext_fails() {
        let key = generate_key();
        let mut encrypted = encrypt(&key, b"secret").unwrap();
        // 篡改密文最后一个字节
        let last = encrypted.len() - 1;
        encrypted[last] ^= 0xff;
        assert!(decrypt(&key, &encrypted).is_err());
    }
}
```

**Step 2: 运行测试**

Run: `cargo test -p passwd-core crypto::cipher`
Expected: 4 tests passed

**Step 3: Commit**

```bash
git add crates/passwd-core/src/crypto/cipher.rs
git commit -m "feat(core): add ChaCha20-Poly1305 encrypt/decrypt with tests"
```

---

## Task 4: Crypto 模块 - 多密钥槽 (KeySlot)

**Files:**
- Create: `crates/passwd-core/src/crypto/keyslot.rs`

**Step 1: 写密钥槽模块**

`crates/passwd-core/src/crypto/keyslot.rs`:
```rust
use crate::crypto::{cipher, kdf};
use serde::{Deserialize, Serialize};

/// 密钥槽类型
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SlotType {
    MasterPassword = 0,
    RecoveryKey = 1,
    PhoneKey = 2,
}

/// 密钥槽: 存储用 KEK 加密后的主密钥 K
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeySlot {
    pub slot_type: SlotType,
    pub encrypted_master_key: Vec<u8>, // cipher::encrypt(K, KEK) 的输出
    pub kdf_params: kdf::KdfParams,
}

/// 密钥槽集合 (一个 vault 的所有密钥槽)
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct KeySlotCollection {
    pub slots: Vec<KeySlot>,
}

impl KeySlotCollection {
    /// 创建新的 vault: 生成主密钥 K, 用主密码创建第一个密钥槽
    pub fn new_with_master_password(master_password: &[u8]) -> Result<Self, Error> {
        let master_key = cipher::generate_key();
        let kdf_params = kdf::KdfParams::default();
        let kek = kdf::derive_key(master_password, &kdf_params)?;
        let encrypted_master_key = cipher::encrypt(&kek, &master_key)?;

        Ok(Self {
            slots: vec![KeySlot {
                slot_type: SlotType::MasterPassword,
                encrypted_master_key,
                kdf_params,
            }],
        })
    }

    /// 用主密码解锁: 返回主密钥 K
    pub fn unlock_with_master_password(&self, password: &[u8]) -> Result<[u8; 32], Error> {
        let slot = self.slots.iter()
            .find(|s| s.slot_type == SlotType::MasterPassword)
            .ok_or(Error::SlotNotFound)?;

        let kek = kdf::derive_key(password, &slot.kdf_params)?;
        let master_key = cipher::decrypt(&kek, &slot.encrypted_master_key)?;
        if master_key.len() != 32 {
            return Err(Error::InvalidKeyLength);
        }
        let mut key = [0u8; 32];
        key.copy_from_slice(&master_key);
        Ok(key)
    }

    /// 添加恢复密钥槽 (用已有主密钥 K 解锁后调用)
    pub fn add_recovery_slot(&mut self, master_key: &[u8; 32], recovery_key: &[u8; 32]) -> Result<(), Error> {
        let kdf_params = kdf::KdfParams::default();
        let kek = kdf::derive_key(recovery_key, &kdf_params)?;
        let encrypted_master_key = cipher::encrypt(&kek, master_key)?;
        self.slots.push(KeySlot {
            slot_type: SlotType::RecoveryKey,
            encrypted_master_key,
            kdf_params,
        });
        Ok(())
    }

    /// 用恢复密钥解锁
    pub fn unlock_with_recovery_key(&self, recovery_key: &[u8; 32]) -> Result<[u8; 32], Error> {
        let slot = self.slots.iter()
            .find(|s| s.slot_type == SlotType::RecoveryKey)
            .ok_or(Error::SlotNotFound)?;

        let kek = kdf::derive_key(recovery_key, &slot.kdf_params)?;
        let master_key = cipher::decrypt(&kek, &slot.encrypted_master_key)?;
        if master_key.len() != 32 {
            return Err(Error::InvalidKeyLength);
        }
        let mut key = [0u8; 32];
        key.copy_from_slice(&master_key);
        Ok(key)
    }

    /// 修改主密码: 重新加密主密钥
    pub fn change_master_password(&mut self, old_password: &[u8], new_password: &[u8]) -> Result<(), Error> {
        let master_key = self.unlock_with_master_password(old_password)?;
        let kdf_params = kdf::KdfParams::default();
        let kek = kdf::derive_key(new_password, &kdf_params)?;
        let encrypted_master_key = cipher::encrypt(&kek, &master_key)?;

        // 替换主密码槽
        if let Some(slot) = self.slots.iter_mut().find(|s| s.slot_type == SlotType::MasterPassword) {
            slot.encrypted_master_key = encrypted_master_key;
            slot.kdf_params = kdf_params;
        }
        Ok(())
    }
}

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("key slot not found")]
    SlotNotFound,
    #[error("invalid key length")]
    InvalidKeyLength,
    #[error("KDF error: {0}")]
    Kdf(#[from] argon2::Error),
    #[error("cipher error")]
    Cipher,
}

impl From<chacha20poly1305::Error> for Error {
    fn from(_: chacha20poly1305::Error) -> Self {
        Error::Cipher
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_create_and_unlock() {
        let collection = KeySlotCollection::new_with_master_password(b"my-password").unwrap();
        let master_key = collection.unlock_with_master_password(b"my-password").unwrap();
        assert_eq!(master_key.len(), 32);
    }

    #[test]
    fn test_wrong_password_fails() {
        let collection = KeySlotCollection::new_with_master_password(b"correct-password").unwrap();
        assert!(collection.unlock_with_master_password(b"wrong-password").is_err());
    }

    #[test]
    fn test_add_recovery_and_unlock() {
        let mut collection = KeySlotCollection::new_with_master_password(b"my-password").unwrap();
        let master_key = collection.unlock_with_master_password(b"my-password").unwrap();
        let recovery_key = cipher::generate_key();
        collection.add_recovery_slot(&master_key, &recovery_key).unwrap();

        // 用恢复密钥解锁
        let master_key_2 = collection.unlock_with_recovery_key(&recovery_key).unwrap();
        assert_eq!(master_key, master_key_2);
    }

    #[test]
    fn test_change_master_password() {
        let mut collection = KeySlotCollection::new_with_master_password(b"old-password").unwrap();
        let original_key = collection.unlock_with_master_password(b"old-password").unwrap();

        collection.change_master_password(b"old-password", b"new-password").unwrap();

        // 旧密码失败
        assert!(collection.unlock_with_master_password(b"old-password").is_err());
        // 新密码成功
        let new_key = collection.unlock_with_master_password(b"new-password").unwrap();
        // 主密钥 K 不变
        assert_eq!(original_key, new_key);
    }
}
```

**Step 2: 运行测试**

Run: `cargo test -p passwd-core crypto::keyslot`
Expected: 4 tests passed

**Step 3: Commit**

```bash
git add crates/passwd-core/src/crypto/keyslot.rs
git commit -m "feat(core): add multi-keyslot with master password and recovery key support"
```

---

## Task 5: Crypto 模块 - BIP39 恢复密钥

**Files:**
- Modify: `crates/passwd-core/src/crypto/keyslot.rs`
- Create: `crates/passwd-core/src/crypto/mnemonic.rs`

**Step 1: 写 BIP39 助记词模块**

`crates/passwd-core/src/crypto/mod.rs` (追加):
```rust
pub mod mnemonic;
```

`crates/passwd-core/src/crypto/mnemonic.rs`:
```rust
use bip39::{Mnemonic, Language};

/// 生成 24 词 BIP39 助记词 (256-bit entropy)
pub fn generate_mnemonic() -> Result<Mnemonic, bip39::Error> {
    Mnemonic::generate(24, Language::English)
}

/// 从助记词派生 256-bit 密钥
pub fn mnemonic_to_key(mnemonic: &Mnemonic) -> [u8; 32] {
    let seed = mnemonic.to_seed("");
    let mut key = [0u8; 32];
    key.copy_from_slice(&seed[..32]);
    key
}

/// 从助记词字符串解析
pub fn parse_mnemonic(s: &str) -> Result<Mnemonic, bip39::Error> {
    Mnemonic::parse_in_normalized(Language::English, s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_generate_and_parse_roundtrip() {
        let mnemonic = generate_mnemonic().unwrap();
        let words = mnemonic.to_string();
        let parsed = parse_mnemonic(&words).unwrap();
        assert_eq!(mnemonic.to_seed(""), parsed.to_seed(""));
    }

    #[test]
    fn test_mnemonic_to_key_deterministic() {
        let mnemonic = generate_mnemonic().unwrap();
        let key1 = mnemonic_to_key(&mnemonic);
        let key2 = mnemonic_to_key(&mnemonic);
        assert_eq!(key1, key2);
    }

    #[test]
    fn test_24_words() {
        let mnemonic = generate_mnemonic().unwrap();
        let word_count = mnemonic.to_string().split_whitespace().count();
        assert_eq!(word_count, 24);
    }
}
```

**Step 2: 在 keyslot.rs 中添加便捷方法**

在 `keyslot.rs` 顶部添加:
```rust
use crate::crypto::mnemonic;
```

在 `impl KeySlotCollection` 中添加:
```rust
/// 创建新 vault, 同时生成主密码槽和恢复密钥(助记词)槽
/// 返回 (collection, mnemonic_string)
pub fn new_with_master_and_recovery(master_password: &[u8]) -> Result<(Self, String), Error> {
    let master_key = cipher::generate_key();

    // 主密码槽
    let kdf_params = kdf::KdfParams::default();
    let kek = kdf::derive_key(master_password, &kdf_params)?;
    let encrypted_master_key = cipher::encrypt(&kek, &master_key)?;

    // 恢复密钥槽
    let mnemonic = mnemonic::generate_mnemonic().map_err(|_| Error::MnemonicGeneration)?;
    let recovery_key = mnemonic::mnemonic_to_key(&mnemonic);
    let recovery_kdf_params = kdf::KdfParams::default();
    let recovery_kek = kdf::derive_key(&recovery_key, &recovery_kdf_params)?;
    let recovery_encrypted_master_key = cipher::encrypt(&recovery_kek, &master_key)?;

    let collection = Self {
        slots: vec![
            KeySlot {
                slot_type: SlotType::MasterPassword,
                encrypted_master_key,
                kdf_params,
            },
            KeySlot {
                slot_type: SlotType::RecoveryKey,
                encrypted_master_key: recovery_encrypted_master_key,
                kdf_params: recovery_kdf_params,
            },
        ],
    };

    Ok((collection, mnemonic.to_string()))
}

/// 用助记词解锁
pub fn unlock_with_mnemonic(&self, mnemonic_str: &str) -> Result<[u8; 32], Error> {
    let mnemonic = mnemonic::parse_mnemonic(mnemonic_str).map_err(|_| Error::InvalidMnemonic)?;
    let recovery_key = mnemonic::mnemonic_to_key(&mnemonic);
    self.unlock_with_recovery_key(&recovery_key)
}
```

在 `Error` enum 中添加:
```rust
#[error("mnemonic generation failed")]
MnemonicGeneration,
#[error("invalid mnemonic")]
InvalidMnemonic,
```

**Step 3: 运行测试**

Run: `cargo test -p passwd-core crypto`
Expected: all tests passed

**Step 4: Commit**

```bash
git add crates/passwd-core/src/crypto/
git commit -m "feat(core): add BIP39 mnemonic recovery key generation and unlock"
```

---

## Task 6: Storage 模块 - SQLite Schema 与初始化

**Files:**
- Create: `crates/passwd-core/src/storage/mod.rs`
- Create: `crates/passwd-core/src/storage/schema.rs`
- Create: `crates/passwd-core/src/storage/db.rs`

**Step 1: 写 schema 和数据库初始化**

`crates/passwd-core/src/storage/mod.rs`:
```rust
pub mod schema;
pub mod db;
pub mod op_log;
```

`crates/passwd-core/src/storage/schema.rs`:
```rust
pub const SCHEMA_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS items (
    id            TEXT PRIMARY KEY,
    title         TEXT NOT NULL,
    url           TEXT,
    username      TEXT,
    password      BLOB,
    notes         BLOB,
    totp_secret   BLOB,
    custom_fields BLOB,
    category_id   TEXT,
    icon          TEXT,
    favorite      INTEGER DEFAULT 0,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    deleted_at    INTEGER,
    version       INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS categories (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    icon        TEXT,
    sort_order  INTEGER DEFAULT 0,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    deleted_at  INTEGER
);

CREATE TABLE IF NOT EXISTS key_slots (
    slot_id     INTEGER PRIMARY KEY,
    slot_type   INTEGER NOT NULL,
    encrypted_k BLOB NOT NULL,
    salt        BLOB NOT NULL,
    kdf_params  TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    enabled     INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS sync_state (
    provider       TEXT PRIMARY KEY,
    last_synced_op INTEGER,
    last_synced_at INTEGER,
    config         TEXT
);

CREATE TABLE IF NOT EXISTS op_log (
    seq          INTEGER PRIMARY KEY AUTOINCREMENT,
    op_id        TEXT NOT NULL UNIQUE,
    op_type      TEXT NOT NULL,
    target_type  TEXT NOT NULL,
    target_id    TEXT,
    timestamp    INTEGER NOT NULL,
    device_id    TEXT NOT NULL,
    payload_hash TEXT,
    synced       INTEGER DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_items_category ON items(category_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_items_updated ON items(updated_at) DESC;
CREATE INDEX IF NOT EXISTS idx_op_log_target ON op_log(target_type, target_id);
"#;
```

`crates/passwd-core/src/storage/db.rs`:
```rust
use rusqlite::{Connection, params};
use std::path::Path;
use crate::storage::schema;

pub struct Database {
    conn: Connection,
}

impl Database {
    /// 打开或创建数据库
    pub fn open(path: &Path) -> Result<Self, rusqlite::Error> {
        let conn = Connection::open(path)?;
        conn.execute_batch("PRAGMA journal_mode=WAL;")?;
        conn.execute_batch("PRAGMA foreign_keys=ON;")?;
        conn.execute_batch(schema::SCHEMA_SQL)?;
        Ok(Self { conn })
    }

    /// 内存数据库 (测试用)
    #[cfg(test)]
    pub fn in_memory() -> Result<Self, rusqlite::Error> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(schema::SCHEMA_SQL)?;
        Ok(Self { conn })
    }

    pub fn conn(&self) -> &Connection {
        &self.conn
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_open_in_memory() {
        let db = Database::in_memory().unwrap();
        // 验证表存在
        let count: i64 = db.conn()
            .query_row("SELECT COUNT(*) FROM items", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 0);
    }

    #[test]
    fn test_open_file() {
        let path = std::env::temp_dir().join("passwd_test.db");
        let db = Database::open(&path).unwrap();
        let count: i64 = db.conn()
            .query_row("SELECT COUNT(*) FROM categories", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 0);
        drop(db);
        std::fs::remove_file(&path).ok();
    }
}
```

**Step 2: 运行测试**

Run: `cargo test -p passwd-core storage`
Expected: 2 tests passed

**Step 3: Commit**

```bash
git add crates/passwd-core/src/storage/
git commit -m "feat(core): add SQLite schema and database initialization"
```

---

## Task 7: Storage 模块 - 密码条目 CRUD

**Files:**
- Create: `crates/passwd-core/src/storage/item_repo.rs`
- Modify: `crates/passwd-core/src/storage/mod.rs`

**Step 1: 写 Item 数据结构和 CRUD**

`crates/passwd-core/src/storage/mod.rs` (追加):
```rust
pub mod item_repo;
```

`crates/passwd-core/src/storage/item_repo.rs`:
```rust
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use crate::crypto::cipher;

/// 密码条目 (明文结构, 敏感字段加密后存入 DB)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Item {
    pub id: String,
    pub title: String,
    pub url: Option<String>,
    pub username: Option<String>,
    pub password: Option<String>,      // 明文, 存储前加密
    pub notes: Option<String>,         // 明文, 存储前加密
    pub totp_secret: Option<String>,   // 明文, 存储前加密
    pub custom_fields: Option<serde_json::Value>,
    pub category_id: Option<String>,
    pub icon: Option<String>,
    pub favorite: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

/// 从数据库读取的条目 (敏感字段仍为加密 BLOB)
pub struct EncryptedItemRow {
    pub id: String,
    pub title: String,
    pub url: Option<String>,
    pub username: Option<String>,
    pub password: Option<Vec<u8>>,
    pub notes: Option<Vec<u8>>,
    pub totp_secret: Option<Vec<u8>>,
    pub custom_fields: Option<Vec<u8>>,
    pub category_id: Option<String>,
    pub icon: Option<String>,
    pub favorite: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

pub fn insert_item(conn: &Connection, item: &Item, master_key: &[u8; 32]) -> Result<(), Error> {
    let enc_password = item.password.as_ref()
        .map(|p| cipher::encrypt(master_key, p.as_bytes()))
        .transpose()?;
    let enc_notes = item.notes.as_ref()
        .map(|n| cipher::encrypt(master_key, n.as_bytes()))
        .transpose()?;
    let enc_totp = item.totp_secret.as_ref()
        .map(|t| cipher::encrypt(master_key, t.as_bytes()))
        .transpose()?;
    let enc_custom = item.custom_fields.as_ref()
        .map(|c| cipher::encrypt(master_key, serde_json::to_vec(c).unwrap().as_slice()))
        .transpose()?;

    conn.execute(
        "INSERT INTO items (id, title, url, username, password, notes, totp_secret, custom_fields, category_id, icon, favorite, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            item.id, item.title, item.url, item.username,
            enc_password, enc_notes, enc_totp, enc_custom,
            item.category_id, item.icon, item.favorite as i32,
            item.created_at, item.updated_at,
        ],
    )?;
    Ok(())
}

pub fn get_item_decrypted(conn: &Connection, id: &str, master_key: &[u8; 32]) -> Result<Option<Item>, Error> {
    let row = get_item_encrypted(conn, id)?;
    match row {
        Some(r) => Ok(Some(decrypt_item(r, master_key)?)),
        None => Ok(None),
    }
}

pub fn get_item_encrypted(conn: &Connection, id: &str) -> Result<Option<EncryptedItemRow>, Error> {
    let mut stmt = conn.prepare(
        "SELECT id, title, url, username, password, notes, totp_secret, custom_fields, category_id, icon, favorite, created_at, updated_at
         FROM items WHERE id = ?1 AND deleted_at IS NULL"
    )?;
    let mut rows = stmt.query(params![id])?;
    if let Some(row) = rows.next()? {
        Ok(Some(EncryptedItemRow {
            id: row.get(0)?,
            title: row.get(1)?,
            url: row.get(2)?,
            username: row.get(3)?,
            password: row.get(4)?,
            notes: row.get(5)?,
            totp_secret: row.get(6)?,
            custom_fields: row.get(7)?,
            category_id: row.get(8)?,
            icon: row.get(9)?,
            favorite: row.get::<_, i32>(10)? != 0,
            created_at: row.get(11)?,
            updated_at: row.get(12)?,
        }))
    } else {
        Ok(None)
    }
}

/// 列出所有条目 (不含敏感字段, 用于列表展示)
pub fn list_items(conn: &Connection) -> Result<Vec<ItemSummary>, Error> {
    let mut stmt = conn.prepare(
        "SELECT id, title, url, username, icon, favorite, updated_at
         FROM items WHERE deleted_at IS NULL ORDER BY updated_at DESC"
    )?;
    let items = stmt.query_map([], |row| {
        Ok(ItemSummary {
            id: row.get(0)?,
            title: row.get(1)?,
            url: row.get(2)?,
            username: row.get(3)?,
            icon: row.get(4)?,
            favorite: row.get::<_, i32>(5)? != 0,
            updated_at: row.get(6)?,
        })
    })?;
    let mut result = Vec::new();
    for item in items {
        result.push(item?);
    }
    Ok(result)
}

pub fn update_item(conn: &Connection, item: &Item, master_key: &[u8; 32]) -> Result<(), Error> {
    let enc_password = item.password.as_ref()
        .map(|p| cipher::encrypt(master_key, p.as_bytes()))
        .transpose()?;
    let enc_notes = item.notes.as_ref()
        .map(|n| cipher::encrypt(master_key, n.as_bytes()))
        .transpose()?;
    let enc_totp = item.totp_secret.as_ref()
        .map(|t| cipher::encrypt(master_key, t.as_bytes()))
        .transpose()?;
    let enc_custom = item.custom_fields.as_ref()
        .map(|c| cipher::encrypt(master_key, serde_json::to_vec(c).unwrap().as_slice()))
        .transpose()?;

    conn.execute(
        "UPDATE items SET title=?2, url=?3, username=?4, password=?5, notes=?6, totp_secret=?7, custom_fields=?8, category_id=?9, icon=?10, favorite=?11, updated_at=?12
         WHERE id=?1",
        params![
            item.id, item.title, item.url, item.username,
            enc_password, enc_notes, enc_totp, enc_custom,
            item.category_id, item.icon, item.favorite as i32,
            item.updated_at,
        ],
    )?;
    Ok(())
}

pub fn delete_item(conn: &Connection, id: &str) -> Result<(), Error> {
    let now = chrono_now_ms();
    conn.execute("UPDATE items SET deleted_at=?2 WHERE id=?1", params![id, now])?;
    Ok(())
}

pub fn search_items(conn: &Connection, query: &str) -> Result<Vec<ItemSummary>, Error> {
    let pattern = format!("%{}%", query);
    let mut stmt = conn.prepare(
        "SELECT id, title, url, username, icon, favorite, updated_at
         FROM items WHERE deleted_at IS NULL AND (title LIKE ?1 OR url LIKE ?1 OR username LIKE ?1)
         ORDER BY updated_at DESC"
    )?;
    let items = stmt.query_map(params![pattern], |row| {
        Ok(ItemSummary {
            id: row.get(0)?,
            title: row.get(1)?,
            url: row.get(2)?,
            username: row.get(3)?,
            icon: row.get(4)?,
            favorite: row.get::<_, i32>(5)? != 0,
            updated_at: row.get(6)?,
        })
    })?;
    let mut result = Vec::new();
    for item in items {
        result.push(item?);
    }
    Ok(result)
}

/// 列表展示用的摘要 (不含敏感字段)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ItemSummary {
    pub id: String,
    pub title: String,
    pub url: Option<String>,
    pub username: Option<String>,
    pub icon: Option<String>,
    pub favorite: bool,
    pub updated_at: i64,
}

fn decrypt_item(row: EncryptedItemRow, master_key: &[u8; 32]) -> Result<Item, Error> {
    let password = row.password
        .map(|p| cipher::decrypt(master_key, &p))
        .transpose()?
        .map(|b| String::from_utf8(b).unwrap_or_default());
    let notes = row.notes
        .map(|n| cipher::decrypt(master_key, &n))
        .transpose()?
        .map(|b| String::from_utf8(b).unwrap_or_default());
    let totp_secret = row.totp_secret
        .map(|t| cipher::decrypt(master_key, &t))
        .transpose()?
        .map(|b| String::from_utf8(b).unwrap_or_default());
    let custom_fields = row.custom_fields
        .map(|c| cipher::decrypt(master_key, &c))
        .transpose()?
        .and_then(|b| serde_json::from_slice(&b).ok());

    Ok(Item {
        id: row.id,
        title: row.title,
        url: row.url,
        username: row.username,
        password,
        notes,
        totp_secret,
        custom_fields,
        category_id: row.category_id,
        icon: row.icon,
        favorite: row.favorite,
        created_at: row.created_at,
        updated_at: row.updated_at,
    })
}

fn chrono_now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64
}

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("cipher error")]
    Cipher,
    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),
}

impl From<chacha20poly1305::Error> for Error {
    fn from(_: chacha20poly1305::Error) -> Self {
        Error::Cipher
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::db::Database;

    fn test_db() -> Database {
        Database::in_memory().unwrap()
    }

    fn test_key() -> [u8; 32] {
        crate::crypto::cipher::generate_key()
    }

    #[test]
    fn test_insert_and_get() {
        let db = test_db();
        let key = test_key();
        let item = Item {
            id: "test-1".into(),
            title: "GitHub".into(),
            url: Some("https://github.com".into()),
            username: Some("user@example.com".into()),
            password: Some("super-secret".into()),
            notes: Some("work account".into()),
            totp_secret: None,
            custom_fields: None,
            category_id: None,
            icon: None,
            favorite: false,
            created_at: 1000,
            updated_at: 1000,
        };
        insert_item(db.conn(), &item, &key).unwrap();

        let fetched = get_item_decrypted(db.conn(), "test-1", &key).unwrap().unwrap();
        assert_eq!(fetched.title, "GitHub");
        assert_eq!(fetched.password, Some("super-secret".into()));
        assert_eq!(fetched.notes, Some("work account".into()));
    }

    #[test]
    fn test_list_items() {
        let db = test_db();
        let key = test_key();
        for i in 0..3 {
            let item = Item {
                id: format!("item-{i}"),
                title: format!("Item {i}"),
                url: None,
                username: None,
                password: Some(format!("pass{i}")),
                notes: None,
                totp_secret: None,
                custom_fields: None,
                category_id: None,
                icon: None,
                favorite: i == 0,
                created_at: i,
                updated_at: i,
            };
            insert_item(db.conn(), &item, &key).unwrap();
        }

        let list = list_items(db.conn()).unwrap();
        assert_eq!(list.len(), 3);
        // 最新的在前
        assert_eq!(list[0].id, "item-2");
    }

    #[test]
    fn test_update_item() {
        let db = test_db();
        let key = test_key();
        let item = Item {
            id: "test-1".into(),
            title: "Old".into(),
            url: None, username: None,
            password: Some("old-pass".into()),
            notes: None, totp_secret: None, custom_fields: None,
            category_id: None, icon: None, favorite: false,
            created_at: 1000, updated_at: 1000,
        };
        insert_item(db.conn(), &item, &key).unwrap();

        let mut updated = item.clone();
        updated.title = "New".into();
        updated.password = Some("new-pass".into());
        updated.updated_at = 2000;
        update_item(db.conn(), &updated, &key).unwrap();

        let fetched = get_item_decrypted(db.conn(), "test-1", &key).unwrap().unwrap();
        assert_eq!(fetched.title, "New");
        assert_eq!(fetched.password, Some("new-pass".into()));
    }

    #[test]
    fn test_delete_item() {
        let db = test_db();
        let key = test_key();
        let item = Item {
            id: "test-1".into(),
            title: "Test".into(),
            url: None, username: None,
            password: Some("pass".into()),
            notes: None, totp_secret: None, custom_fields: None,
            category_id: None, icon: None, favorite: false,
            created_at: 1000, updated_at: 1000,
        };
        insert_item(db.conn(), &item, &key).unwrap();
        delete_item(db.conn(), "test-1").unwrap();

        let fetched = get_item_decrypted(db.conn(), "test-1", &key).unwrap();
        assert!(fetched.is_none());
    }

    #[test]
    fn test_search_items() {
        let db = test_db();
        let key = test_key();
        let items = ["GitHub", "GitLab", "Twitter"];
        for (i, title) in items.iter().enumerate() {
            let item = Item {
                id: format!("item-{i}"),
                title: title.to_string(),
                url: Some(format!("https://{}.com", title.to_lowercase())),
                username: None,
                password: Some("pass".into()),
                notes: None, totp_secret: None, custom_fields: None,
                category_id: None, icon: None, favorite: false,
                created_at: i as i64, updated_at: i as i64,
            };
            insert_item(db.conn(), &item, &key).unwrap();
        }

        let results = search_items(db.conn(), "git").unwrap();
        assert_eq!(results.len(), 2);
    }
}
```

**Step 2: 运行测试**

Run: `cargo test -p passwd-core storage::item_repo`
Expected: 5 tests passed

**Step 3: Commit**

```bash
git add crates/passwd-core/src/storage/
git commit -m "feat(core): add item CRUD with field-level encryption"
```

---

## Task 8: Storage 模块 - 密钥槽持久化

**Files:**
- Create: `crates/passwd-core/src/storage/keyslot_repo.rs`
- Modify: `crates/passwd-core/src/storage/mod.rs`

**Step 1: 写密钥槽持久化**

`crates/passwd-core/src/storage/mod.rs` (追加):
```rust
pub mod keyslot_repo;
```

`crates/passwd-core/src/storage/keyslot_repo.rs`:
```rust
use rusqlite::{params, Connection};
use crate::crypto::{cipher, kdf, keyslot::{KeySlotCollection, KeySlot, SlotType}};

pub fn save_keyslots(conn: &Connection, collection: &KeySlotCollection) -> Result<(), Error> {
    // 清空旧密钥槽
    conn.execute("DELETE FROM key_slots", [])?;
    let now = now_ms();
    for (i, slot) in collection.slots.iter().enumerate() {
        conn.execute(
            "INSERT INTO key_slots (slot_id, slot_type, encrypted_k, salt, kdf_params, created_at, enabled)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1)",
            params![
                i as i32,
                slot.slot_type as i32,
                slot.encrypted_master_key,
                slot.kdf_params.salt,
                serde_json::to_string(&slot.kdf_params)?,
                now,
            ],
        )?;
    }
    Ok(())
}

pub fn load_keyslots(conn: &Connection) -> Result<KeySlotCollection, Error> {
    let mut stmt = conn.prepare(
        "SELECT slot_type, encrypted_k, salt, kdf_params FROM key_slots WHERE enabled=1 ORDER BY slot_id"
    )?;
    let slots = stmt.query_map([], |row| {
        let slot_type_int: i32 = row.get(0)?;
        let slot_type = match slot_type_int {
            0 => SlotType::MasterPassword,
            1 => SlotType::RecoveryKey,
            2 => SlotType::PhoneKey,
            _ => SlotType::MasterPassword,
        };
        let encrypted_master_key: Vec<u8> = row.get(1)?;
        let salt: Vec<u8> = row.get(2)?;
        let kdf_params_str: String = row.get(3)?;
        let kdf_params: kdf::KdfParams = serde_json::from_str(&kdf_params_str).unwrap_or_default();
        Ok(KeySlot {
            slot_type,
            encrypted_master_key,
            kdf_params,
        })
    })?;

    let mut collection = KeySlotCollection::default();
    for slot in slots {
        collection.slots.push(slot?);
    }
    Ok(collection)
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64
}

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::db::Database;

    #[test]
    fn test_save_and_load_keyslots() {
        let db = Database::in_memory().unwrap();
        let collection = KeySlotCollection::new_with_master_password(b"test-password").unwrap();

        save_keyslots(db.conn(), &collection).unwrap();
        let loaded = load_keyslots(db.conn()).unwrap();

        assert_eq!(loaded.slots.len(), 1);
        let key = loaded.unlock_with_master_password(b"test-password").unwrap();
        assert_eq!(key.len(), 32);
    }

    #[test]
    fn test_save_and_load_with_recovery() {
        let db = Database::in_memory().unwrap();
        let (collection, mnemonic) = KeySlotCollection::new_with_master_and_recovery(b"test-password").unwrap();

        save_keyslots(db.conn(), &collection).unwrap();
        let loaded = load_keyslots(db.conn()).unwrap();

        assert_eq!(loaded.slots.len(), 2);
        // 主密码解锁
        let key1 = loaded.unlock_with_master_password(b"test-password").unwrap();
        // 助记词解锁
        let key2 = loaded.unlock_with_mnemonic(&mnemonic).unwrap();
        assert_eq!(key1, key2);
    }
}
```

**Step 2: 运行测试**

Run: `cargo test -p passwd-core storage::keyslot_repo`
Expected: 2 tests passed

**Step 3: Commit**

```bash
git add crates/passwd-core/src/storage/
git commit -m "feat(core): add keyslot persistence to SQLite"
```

---

## Task 9: Vault 模块 - 高层 API

**Files:**
- Create: `crates/passwd-core/src/vault/mod.rs`

**Step 1: 写 Vault 高层 API**

`crates/passwd-core/src/vault/mod.rs`:
```rust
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

        // 用助记词解锁
        let locked2 = unlocked.lock();
        // 注意: 这里需要用原始 mnemonic
        // 实际使用中 mnemonic 由用户保存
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
```

注意: `Cargo.toml` 需要添加 `tempfile` dev-dependency:
```toml
[dev-dependencies]
tempfile = "3"
```

**Step 2: 运行测试**

Run: `cargo test -p passwd-core vault`
Expected: 3 tests passed

**Step 3: Commit**

```bash
git add crates/passwd-core/
git commit -m "feat(core): add Vault high-level API with create/unlock/CRUD"
```

---

## Task 10: Tauri 桌面端初始化

**Files:**
- Create: `apps/desktop/src-tauri/Cargo.toml`
- Create: `apps/desktop/src-tauri/tauri.conf.json`
- Create: `apps/desktop/src-tauri/src/main.rs`
- Create: `apps/desktop/src-tauri/build.rs`
- Create: `apps/desktop/src-tauri/icons/` (icon files)
- Create: `apps/desktop/index.html`
- Create: `apps/desktop/src/main.tsx`
- Create: `apps/desktop/src/App.tsx`
- Create: `apps/desktop/vite.config.ts`
- Create: `apps/desktop/tsconfig.json`
- Create: `apps/desktop/tailwind.config.js`
- Create: `apps/desktop/postcss.config.js`

**Step 1: 初始化 Tauri 项目**

Run:
```powershell
cd e:\git\paswd\apps\desktop
pnpm add -D @tauri-apps/cli@^2 vite @vitejs/plugin-react typescript
pnpm add @tauri-apps/api@^2 react react-dom
pnpm add -D @types/react @types/react-dom tailwindcss postcss autoprefixer
```

**Step 2: 配置 Vite + TypeScript + Tailwind**

`apps/desktop/vite.config.ts`:
```typescript
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  build: {
    target: "chrome105",
    minify: !process.env.TAURI_DEBUG ? "esbuild" : false,
    sourcemap: !!process.env.TAURI_DEBUG,
  },
});
```

`apps/desktop/tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2021",
    "useDefineForClassFields": true,
    "lib": ["ES2021", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "skipLibCheck": true,
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "noEmit": true,
    "jsx": "react-jsx",
    "strict": true,
    "baseUrl": ".",
    "paths": { "@/*": ["./src/*"] }
  },
  "include": ["src"]
}
```

`apps/desktop/tailwind.config.js`:
```javascript
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: { extend: {} },
  plugins: [],
};
```

`apps/desktop/postcss.config.js`:
```javascript
export default {
  plugins: { tailwindcss: {}, autoprefixer: {} },
};
```

`apps/desktop/index.html`:
```html
<!DOCTYPE html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Passwd</title>
  </head>
  <body class="bg-zinc-900 text-zinc-100">
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

`apps/desktop/src/main.tsx`:
```typescript
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
```

`apps/desktop/src/styles.css`:
```css
@tailwind base;
@tailwind components;
@tailwind utilities;
```

`apps/desktop/src/App.tsx`:
```typescript
function App() {
  return (
    <div className="flex h-screen items-center justify-center">
      <h1 className="text-2xl font-bold">Passwd</h1>
    </div>
  );
}

export default App;
```

**Step 3: 配置 Tauri**

`apps/desktop/src-tauri/Cargo.toml`:
```toml
[package]
name = "passwd-desktop"
version.workspace = true
edition.workspace = true

[build-dependencies]
tauri-build = { version = "2", features = [] }

[dependencies]
tauri = { version = "2", features = [] }
tauri-plugin-shell = "2"
serde = { version = "1", features = ["derive"] }
serde_json = "1"
passwd-core = { path = "../../../crates/passwd-core" }

[features]
custom-protocol = ["tauri/custom-protocol"]
```

`apps/desktop/src-tauri/build.rs`:
```rust
fn main() {
    tauri_build::build()
}
```

`apps/desktop/src-tauri/tauri.conf.json`:
```json
{
  "$schema": "https://schema.tauri.app/config/2",
  "productName": "Passwd",
  "version": "0.1.0",
  "identifier": "com.passwd.app",
  "build": {
    "frontendDist": "../dist",
    "devUrl": "http://localhost:1420",
    "beforeDevCommand": "pnpm dev",
    "beforeBuildCommand": "pnpm build"
  },
  "app": {
    "windows": [
      {
        "title": "Passwd",
        "width": 900,
        "height": 600,
        "resizable": true,
        "minWidth": 700,
        "minHeight": 500
      }
    ],
    "security": {
      "csp": null
    }
  },
  "bundle": {
    "active": true,
    "targets": ["msi"],
    "icon": [
      "icons/32x32.png",
      "icons/128x128.png",
      "icons/128x128@2x.png",
      "icons/icon.ico"
    ]
  }
}
```

`apps/desktop/src-tauri/src/main.rs`:
```rust
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
```

**Step 4: 生成图标**

Run:
```powershell
cd e:\git\paswd\apps\desktop
pnpm tauri icon --help
```
如果没有图标源文件，先用 Tauri 默认图标占位。后续替换。

**Step 5: 验证 Tauri dev 能启动**

Run:
```powershell
cd e:\git\paswd\apps\desktop
$env:Path = "E:\mingw64\bin;C:\Program Files (x86)\WiX Toolset v3.14\bin;D:\skillhub\skillhub\tools\node-v20.18.1-win-x64;C:\Windows\System32;C:\Windows;" + $env:Path
pnpm tauri dev
```
Expected: 窗口打开, 显示 "Passwd" 标题

**Step 6: Commit**

```bash
git add apps/desktop/
git commit -m "feat(desktop): init Tauri v2 + React + Tailwind project"
```

---

## Task 11: Tauri IPC 命令 - Vault 操作

**Files:**
- Modify: `apps/desktop/src-tauri/src/main.rs`
- Create: `apps/desktop/src-tauri/src/commands.rs`

**Step 1: 写 Tauri IPC 命令**

`apps/desktop/src-tauri/src/commands.rs`:
```rust
use passwd_core::vault::{self, Vault, LockedVault, VaultError};
use passwd_core::storage::item_repo::{Item, ItemSummary};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::State;

pub struct AppState {
    pub vault: Mutex<Option<Vault>>,
    pub vault_path: Mutex<std::path::PathBuf>,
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
}

#[tauri::command]
pub fn unlock_with_password(
    password: String,
    state: State<'_, AppState>,
) -> UnlockResult {
    let path = state.vault_path.lock().unwrap().clone();
    let locked = match LockedVault::open(&path) {
        Ok(v) => v,
        Err(e) => return UnlockResult { success: false, error: Some(e.to_string()) },
    };
    match locked.unlock_with_password(&password) {
        Ok(v) => {
            *state.vault.lock().unwrap() = Some(v);
            UnlockResult { success: true, error: None }
        }
        Err(e) => UnlockResult { success: false, error: Some(e.to_string()) },
    }
}

#[tauri::command]
pub fn unlock_with_mnemonic(
    mnemonic: String,
    state: State<'_, AppState>,
) -> UnlockResult {
    let path = state.vault_path.lock().unwrap().clone();
    let locked = match LockedVault::open(&path) {
        Ok(v) => v,
        Err(e) => return UnlockResult { success: false, error: Some(e.to_string()) },
    };
    match locked.unlock_with_mnemonic(&mnemonic) {
        Ok(v) => {
            *state.vault.lock().unwrap() = Some(v);
            UnlockResult { success: true, error: None }
        }
        Err(e) => UnlockResult { success: false, error: Some(e.to_string()) },
    }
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
            custom_fields: None,
            category_id: None,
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
```

**Step 2: 修改 main.rs 注册命令**

`apps/desktop/src-tauri/src/main.rs`:
```rust
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;

use commands::AppState;
use std::sync::Mutex;

fn main() {
    let vault_path = dirs::data_dir()
        .unwrap_or(std::path::PathBuf::from("."))
        .join("passwd")
        .join("vault.db");
    std::fs::create_dir_all(vault_path.parent().unwrap()).ok();

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(AppState {
            vault: Mutex::new(None),
            vault_path: Mutex::new(vault_path),
        })
        .invoke_handler(tauri::generate_handler![
            commands::create_vault,
            commands::unlock_with_password,
            commands::unlock_with_mnemonic,
            commands::is_vault_initialized,
            commands::lock,
            commands::is_unlocked,
            commands::add_item,
            commands::list_items,
            commands::get_item,
            commands::search_items,
            commands::delete_item,
            commands::update_item,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
```

注意: 需要在 `src-tauri/Cargo.toml` 中添加 `dirs` 依赖:
```toml
dirs = "5"
```

**Step 3: 验证编译**

Run: `cargo check`
Expected: 编译通过

**Step 4: Commit**

```bash
git add apps/desktop/src-tauri/
git commit -m "feat(desktop): add Tauri IPC commands for vault operations"
```

---

## Task 12: 前端 - 设置/解锁页

**Files:**
- Create: `apps/desktop/src/lib/tauri.ts`
- Create: `apps/desktop/src/stores/vault.ts`
- Create: `apps/desktop/src/pages/Setup.tsx`
- Create: `apps/desktop/src/pages/Unlock.tsx`

**Step 1: Tauri API 封装**

`apps/desktop/src/lib/tauri.ts`:
```typescript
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

export const api = {
  createVault: (password: string) => invoke<CreateVaultResult>("create_vault", { password }),
  unlockWithPassword: (password: string) => invoke<UnlockResult>("unlock_with_password", { password }),
  unlockWithMnemonic: (mnemonic: string) => invoke<UnlockResult>("unlock_with_mnemonic", { mnemonic }),
  isVaultInitialized: () => invoke<boolean>("is_vault_initialized"),
  lock: () => invoke<void>("lock"),
  isUnlocked: () => invoke<boolean>("is_unlocked"),
  addItem: (req: AddItemRequest) => invoke<{ success: boolean; id: string | null; error: string | null }>("add_item", { req }),
  listItems: () => invoke<ItemSummary[]>("list_items"),
  getItem: (id: string) => invoke<Item | null>("get_item", { id }),
  searchItems: (query: string) => invoke<ItemSummary[]>("search_items", { query }),
  deleteItem: (id: string) => invoke<boolean>("delete_item", { id }),
  updateItem: (item: Item) => invoke<boolean>("update_item", { item }),
};
```

**Step 2: Zustand store**

`apps/desktop/src/stores/vault.ts`:
```typescript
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
```

Run: `pnpm add zustand`

**Step 3: Setup 页 (首次创建 vault)**

`apps/desktop/src/pages/Setup.tsx`:
```typescript
import { useState } from "react";
import { useVault } from "../stores/vault";

export function Setup() {
  const createVault = useVault((s) => s.createVault);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [mnemonic, setMnemonic] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("主密码至少 8 位");
      return;
    }
    if (password !== confirm) {
      setError("两次输入不一致");
      return;
    }
    const m = await createVault(password);
    if (m) {
      setMnemonic(m);
    } else {
      setError("创建失败");
    }
  };

  if (mnemonic) {
    return (
      <div className="flex h-screen items-center justify-center p-8">
        <div className="w-full max-w-2xl space-y-6">
          <div>
            <h2 className="text-xl font-bold text-amber-400">保存恢复密钥</h2>
            <p className="mt-2 text-sm text-zinc-400">
              这是你的 24 词恢复密钥。忘记主密码时可用它解锁。请离线保存，不会再次显示。
            </p>
          </div>
          <div className="rounded-lg border border-zinc-700 bg-zinc-800 p-4">
            <p className="font-mono text-sm leading-relaxed">{mnemonic}</p>
          </div>
          <div className="flex gap-3">
            <button
              onClick={() => { navigator.clipboard.writeText(mnemonic); setCopied(true); }}
              className="rounded bg-zinc-700 px-4 py-2 text-sm hover:bg-zinc-600"
            >
              {copied ? "已复制" : "复制"}
            </button>
            <button
              onClick={() => { window.location.reload(); }}
              className="rounded bg-blue-600 px-4 py-2 text-sm hover:bg-blue-500"
            >
              我已保存，进入应用
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen items-center justify-center p-8">
      <form onSubmit={handleSubmit} className="w-full max-w-sm space-y-4">
        <h1 className="text-2xl font-bold">创建密码库</h1>
        <p className="text-sm text-zinc-400">设置主密码，用于加密你的所有密码。</p>
        <div>
          <label className="mb-1 block text-sm text-zinc-400">主密码</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 outline-none focus:border-blue-500"
            autoFocus
          />
        </div>
        <div>
          <label className="mb-1 block text-sm text-zinc-400">确认主密码</label>
          <input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 outline-none focus:border-blue-500"
          />
        </div>
        {error && <p className="text-sm text-red-400">{error}</p>}
        <button type="submit" className="w-full rounded bg-blue-600 px-4 py-2 font-medium hover:bg-blue-500">
          创建
        </button>
      </form>
    </div>
  );
}
```

**Step 4: Unlock 页**

`apps/desktop/src/pages/Unlock.tsx`:
```typescript
import { useState } from "react";
import { useVault } from "../stores/vault";

export function Unlock() {
  const unlock = useVault((s) => s.unlock);
  const unlockWithMnemonic = useVault((s) => s.unlockWithMnemonic);
  const [mode, setMode] = useState<"password" | "mnemonic">("password");
  const [password, setPassword] = useState("");
  const [mnemonic, setMnemonic] = useState("");
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const ok = mode === "password"
      ? await unlock(password)
      : await unlockWithMnemonic(mnemonic);
    if (!ok) setError(mode === "password" ? "主密码错误" : "恢复密钥无效");
  };

  return (
    <div className="flex h-screen items-center justify-center p-8">
      <form onSubmit={handleSubmit} className="w-full max-w-sm space-y-4">
        <h1 className="text-2xl font-bold">解锁密码库</h1>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setMode("password")}
            className={`flex-1 rounded px-3 py-1.5 text-sm ${mode === "password" ? "bg-zinc-700" : "bg-zinc-800 text-zinc-400"}`}
          >
            主密码
          </button>
          <button
            type="button"
            onClick={() => setMode("mnemonic")}
            className={`flex-1 rounded px-3 py-1.5 text-sm ${mode === "mnemonic" ? "bg-zinc-700" : "bg-zinc-800 text-zinc-400"}`}
          >
            恢复密钥
          </button>
        </div>
        {mode === "password" ? (
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="主密码"
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 outline-none focus:border-blue-500"
            autoFocus
          />
        ) : (
          <textarea
            value={mnemonic}
            onChange={(e) => setMnemonic(e.target.value)}
            placeholder="输入 24 词恢复密钥..."
            rows={4}
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 font-mono text-sm outline-none focus:border-blue-500"
            autoFocus
          />
        )}
        {error && <p className="text-sm text-red-400">{error}</p>}
        <button type="submit" className="w-full rounded bg-blue-600 px-4 py-2 font-medium hover:bg-blue-500">
          解锁
        </button>
      </form>
    </div>
  );
}
```

**Step 5: Commit**

```bash
git add apps/desktop/src/
git commit -m "feat(desktop): add setup and unlock pages with vault store"
```

---

## Task 13: 前端 - 密码列表与编辑器

**Files:**
- Create: `apps/desktop/src/pages/Main.tsx`
- Create: `apps/desktop/src/components/ItemEditor.tsx`
- Create: `apps/desktop/src/components/ItemListItem.tsx`

**Step 1: ItemListItem 组件**

`apps/desktop/src/components/ItemListItem.tsx`:
```typescript
import { type ItemSummary } from "../lib/tauri";

interface Props {
  item: ItemSummary;
  onClick: () => void;
}

export function ItemListItem({ item, onClick }: Props) {
  const domain = item.url ? (() => {
    try { return new URL(item.url).hostname; } catch { return item.url; }
  })() : "";

  return (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-zinc-800"
    >
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-zinc-700 text-sm font-medium uppercase">
        {item.title[0] || "?"}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-medium">{item.title}</span>
          {item.favorite && <span className="text-amber-400">★</span>}
        </div>
        <div className="truncate text-sm text-zinc-500">{item.username || domain}</div>
      </div>
    </button>
  );
}
```

**Step 2: ItemEditor 组件**

`apps/desktop/src/components/ItemEditor.tsx`:
```typescript
import { useState, useEffect } from "react";
import { api, type Item } from "../lib/tauri";
import { useVault } from "../stores/vault";

interface Props {
  itemId: string | null;
  onClose: () => void;
}

export function ItemEditor({ itemId, onClose }: Props) {
  const refreshItems = useVault((s) => s.refreshItems);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [notes, setNotes] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (itemId) {
      api.getItem(itemId).then((item) => {
        if (item) {
          setTitle(item.title);
          setUrl(item.url || "");
          setUsername(item.username || "");
          setPassword(item.password || "");
          setNotes(item.notes || "");
        }
      });
    } else {
      setTitle(""); setUrl(""); setUsername(""); setPassword(""); setNotes("");
    }
  }, [itemId]);

  const handleSave = async () => {
    setLoading(true);
    if (itemId) {
      await api.updateItem({
        id: itemId, title, url: url || null, username: username || null,
        password: password || null, notes: notes || null, totp_secret: null,
        custom_fields: null, category_id: null, icon: null, favorite: false,
        created_at: 0, updated_at: 0,
      });
    } else {
      await api.addItem({ title, url: url || undefined, username: username || undefined, password: password || undefined, notes: notes || undefined });
    }
    await refreshItems();
    setLoading(false);
    onClose();
  };

  const handleDelete = async () => {
    if (itemId && confirm("确认删除？")) {
      await api.deleteItem(itemId);
      await refreshItems();
      onClose();
    }
  };

  const generatePassword = () => {
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*";
    let p = "";
    for (let i = 0; i < 20; i++) p += chars[Math.floor(Math.random() * chars.length)];
    setPassword(p);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-zinc-800 p-4">
        <h2 className="text-lg font-medium">{itemId ? "编辑" : "新建"}</h2>
        <button onClick={onClose} className="text-zinc-500 hover:text-zinc-300">✕</button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <div>
          <label className="mb-1 block text-sm text-zinc-400">标题</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 outline-none focus:border-blue-500" />
        </div>
        <div>
          <label className="mb-1 block text-sm text-zinc-400">网址</label>
          <input value={url} onChange={(e) => setUrl(e.target.value)}
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 outline-none focus:border-blue-500" />
        </div>
        <div>
          <label className="mb-1 block text-sm text-zinc-400">用户名</label>
          <input value={username} onChange={(e) => setUsername(e.target.value)}
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 outline-none focus:border-blue-500" />
        </div>
        <div>
          <label className="mb-1 block text-sm text-zinc-400">密码</label>
          <div className="flex gap-2">
            <input
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="flex-1 rounded border border-zinc-700 bg-zinc-800 px-3 py-2 outline-none focus:border-blue-500"
            />
            <button onClick={() => setShowPassword(!showPassword)}
              className="rounded bg-zinc-700 px-3 py-2 text-sm hover:bg-zinc-600">
              {showPassword ? "隐藏" : "显示"}
            </button>
            <button onClick={generatePassword}
              className="rounded bg-zinc-700 px-3 py-2 text-sm hover:bg-zinc-600">
              生成
            </button>
          </div>
        </div>
        <div>
          <label className="mb-1 block text-sm text-zinc-400">备注</label>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4}
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-2 outline-none focus:border-blue-500" />
        </div>
      </div>
      <div className="flex justify-between border-t border-zinc-800 p-4">
        {itemId ? (
          <button onClick={handleDelete} className="rounded bg-red-900 px-4 py-2 text-sm text-red-300 hover:bg-red-800">
            删除
          </button>
        ) : <div />}
        <button onClick={handleSave} disabled={loading || !title}
          className="rounded bg-blue-600 px-6 py-2 font-medium hover:bg-blue-500 disabled:opacity-50">
          保存
        </button>
      </div>
    </div>
  );
}
```

**Step 3: Main 页 (列表 + 编辑器)**

`apps/desktop/src/pages/Main.tsx`:
```typescript
import { useState } from "react";
import { useVault } from "../stores/vault";
import { ItemListItem } from "../components/ItemListItem";
import { ItemEditor } from "../components/ItemEditor";

export function Main() {
  const items = useVault((s) => s.items);
  const refreshItems = useVault((s) => s.refreshItems);
  const lock = useVault((s) => s.lock);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const handleSearch = (q: string) => {
    setQuery(q);
    // 搜索通过 store 或直接调 api
    import("../lib/tauri").then(({ api }) => {
      if (q) api.searchItems(q).then(useVault.setState.bind(null));
      else refreshItems();
    });
  };

  return (
    <div className="flex h-screen">
      {/* 侧边栏 */}
      <div className="flex w-80 flex-col border-r border-zinc-800">
        <div className="space-y-2 border-b border-zinc-800 p-3">
          <input
            value={query}
            onChange={(e) => handleSearch(e.target.value)}
            placeholder="搜索..."
            className="w-full rounded border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-sm outline-none focus:border-blue-500"
          />
          <button
            onClick={() => { setSelectedId(null); setEditing(true); }}
            className="w-full rounded bg-blue-600 px-3 py-1.5 text-sm font-medium hover:bg-blue-500"
          >
            + 新建密码
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {items.map((item) => (
            <ItemListItem key={item.id} item={item} onClick={() => { setSelectedId(item.id); setEditing(true); }} />
          ))}
          {items.length === 0 && (
            <p className="p-4 text-center text-sm text-zinc-600">暂无密码条目</p>
          )}
        </div>
        <div className="border-t border-zinc-800 p-3">
          <button onClick={lock} className="w-full rounded bg-zinc-800 px-3 py-1.5 text-sm hover:bg-zinc-700">
            锁定
          </button>
        </div>
      </div>
      {/* 编辑器区 */}
      <div className="flex-1">
        {editing ? (
          <ItemEditor itemId={selectedId} onClose={() => setEditing(false)} />
        ) : (
          <div className="flex h-full items-center justify-center text-zinc-600">
            选择或新建密码条目
          </div>
        )}
      </div>
    </div>
  );
}
```

**Step 4: 更新 App.tsx 路由**

`apps/desktop/src/App.tsx`:
```typescript
import { useEffect } from "react";
import { useVault } from "./stores/vault";
import { Setup } from "./pages/Setup";
import { Unlock } from "./pages/Unlock";
import { Main } from "./pages/Main";

function App() {
  const appState = useVault((s) => s.appState);
  const init = useVault((s) => s.init);

  useEffect(() => { init(); }, []);

  switch (appState.phase) {
    case "loading": return <div className="flex h-screen items-center justify-center text-zinc-500">加载中...</div>;
    case "setup": return <Setup />;
    case "unlock": return <Unlock />;
    case "unlocked": return <Main />;
  }
}

export default App;
```

**Step 5: 验证 dev 启动**

Run: `pnpm tauri dev`
Expected: 窗口打开，首次显示创建页，创建后显示主界面

**Step 6: Commit**

```bash
git add apps/desktop/src/
git commit -m "feat(desktop): add main UI with item list and editor"
```

---

## Task 14: 端到端集成验证

**Step 1: 启动 dev 环境验证完整流程**

Run:
```powershell
cd e:\git\paswd\apps\desktop
$env:Path = "E:\mingw64\bin;C:\Program Files (x86)\WiX Toolset v3.14\bin;D:\skillhub\skillhub\tools\node-v20.18.1-win-x64;C:\Windows\System32;C:\Windows;" + $env:Path
pnpm tauri dev
```

验证清单:
- [ ] 首次启动显示"创建密码库"页面
- [ ] 输入主密码创建成功, 显示 24 词助记词
- [ ] 保存助记词后进入主界面
- [ ] 点击"新建密码"创建条目
- [ ] 列表显示创建的条目
- [ ] 点击条目编辑, 修改后保存
- [ ] 搜索功能正常
- [ ] 删除条目正常
- [ ] 点击"锁定"回到解锁页
- [ ] 用主密码解锁正常
- [ ] 用助记词解锁正常

**Step 2: Commit**

```bash
git add -A
git commit -m "test: verify end-to-end vault create/unlock/CRUD flow"
```

---

## 后续 Phase 预览

- **Phase 2**: 同步引擎 (op_log, WebDAV, Gitee API, 冲突合并)
- **Phase 3**: 浏览器插件 (WXT + MV3 + Native Messaging)
- **Phase 4**: 安卓端 (Tauri Android + AutofillService)
- **Phase 5**: 高级功能 (TOTP, 密码强度, 导入导出)
