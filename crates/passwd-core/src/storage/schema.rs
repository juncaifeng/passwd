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
CREATE INDEX IF NOT EXISTS idx_items_updated ON items(updated_at);
CREATE INDEX IF NOT EXISTS idx_op_log_target ON op_log(target_type, target_id);
"#;
