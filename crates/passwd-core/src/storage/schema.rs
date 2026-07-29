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

-- 操作日志：append-only，用于多端同步
-- 每条 op 记录一次对 items 的变更（upsert / delete）
-- payload 字段存储加密后的 Item 完整快照（ChaCha20-Poly1305 + 独立 nonce）
CREATE TABLE IF NOT EXISTS op_log (
    seq          INTEGER PRIMARY KEY AUTOINCREMENT,
    op_id        TEXT NOT NULL UNIQUE,        -- UUID v7，全局唯一
    op_type      TEXT NOT NULL,                -- "upsert" | "delete"
    target_type  TEXT NOT NULL,                -- "item" | "category"（当前仅 item）
    target_id    TEXT NOT NULL,                -- items.id
    timestamp    INTEGER NOT NULL,             -- 操作发生的 epoch ms
    device_id    TEXT NOT NULL,                -- 发起操作的设备 ID
    payload      BLOB,                         -- 加密的 Item 快照（delete 时为 NULL）
    payload_hash TEXT,                          -- payload 的 SHA-256（用于去重/校验）
    synced       INTEGER DEFAULT 0             -- 0=未推送, 1=已推送
);

CREATE INDEX IF NOT EXISTS idx_items_category ON items(category_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_items_updated ON items(updated_at);
CREATE INDEX IF NOT EXISTS idx_op_log_target ON op_log(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_op_log_synced ON op_log(synced) WHERE synced = 0;
CREATE INDEX IF NOT EXISTS idx_op_log_timestamp ON op_log(timestamp);

-- 设备元信息表
CREATE TABLE IF NOT EXISTS device_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- TOTP 验证码条目表（独立的 MFA 验证码管理）
-- 与 items.totp_secret 区分：items.totp_secret 是与登录密码绑定的 TOTP，
-- totp_entries 是独立的验证码管理（类似 Google Authenticator）
CREATE TABLE IF NOT EXISTS totp_entries (
    id            TEXT PRIMARY KEY,
    issuer        TEXT NOT NULL,             -- 发行方（如 "GitHub"）
    account       TEXT NOT NULL,             -- 账户名（如 "user@example.com"）
    secret        BLOB NOT NULL,             -- 加密的 Base32 secret
    algorithm     TEXT NOT NULL,             -- "SHA1" / "SHA256" / "SHA512"
    digits        INTEGER NOT NULL,          -- 通常 6 或 8
    period        INTEGER NOT NULL,          -- 通常 30 秒
    icon_color    TEXT,                      -- 显示颜色（issuer 推导或用户指定）
    icon_initial  TEXT,                      -- 显示首字母（中英文皆可）
    favorite      INTEGER DEFAULT 0,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    last_used_at  INTEGER,                   -- 最近使用时间（epoch ms）
    last_used_url TEXT,                      -- 最近使用 URL（如自动填充时记录）
    deleted_at    INTEGER
);

CREATE INDEX IF NOT EXISTS idx_totp_issuer ON totp_entries(issuer) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_totp_updated ON totp_entries(updated_at);
"#;
