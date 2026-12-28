//! 环境变量管理（独立实体）：项目 → 环境 → 变量。
//!
//! - 每个变量的值单独用主密钥加密（ChaCha20-Poly1305），与密码字段同一加密强度。
//! - 键名遵循 POSIX 环境变量命名；Windows 不区分大小写，同名（忽略大小写）按更新处理。
//! - 不写 op_log：本版本环境变量是本机数据，不随云同步；避免旧客户端解析未知 target_type 失败。
//! - `.env` 解析/导出、Shell 片段生成放在本模块，便于 CLI / Tauri / 扩展复用。

use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::crypto::cipher;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("cipher error")]
    Cipher,
    #[error("invalid environment key: {0}")]
    InvalidKey(String),
    #[error("environment project name cannot be empty")]
    EmptyProjectName,
    #[error("environment set name cannot be empty")]
    EmptySetName,
    #[error("environment project not found: {0}")]
    ProjectNotFound(String),
    #[error("environment set not found: {0}")]
    SetNotFound(String),
    #[error("environment variable not found: {0}")]
    VarNotFound(String),
    #[error("duplicate environment key: {0}")]
    DuplicateKey(String),
    #[error("corrupt environment data: {0}")]
    Corrupt(String),
}

impl From<chacha20poly1305::Error> for Error {
    fn from(_: chacha20poly1305::Error) -> Self {
        Error::Cipher
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvProject {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub icon: Option<String>,
    pub sort_order: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvSet {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub sort_order: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

/// 明文只在内存中；不实现 Serialize，避免误把明文写进日志/同步 payload。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnvVar {
    pub id: String,
    pub set_id: String,
    pub key: String,
    pub value: String,
    pub is_secret: bool,
    pub note: Option<String>,
    pub sort_order: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ImportSummary {
    pub added: usize,
    pub updated: usize,
    pub skipped: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShellKind {
    PowerShell,
    Bash,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 校验环境变量键名：字母或下划线开头，后续字母/数字/下划线，最长 128。
pub fn validate_env_key(key: &str) -> Result<String, Error> {
    let key = key.trim();
    if key.is_empty() {
        return Err(Error::InvalidKey("不能为空".into()));
    }
    if key.len() > 128 {
        return Err(Error::InvalidKey("长度超过 128".into()));
    }
    let mut chars = key.chars();
    let first = chars.next().unwrap();
    if !(first.is_ascii_alphabetic() || first == '_') {
        return Err(Error::InvalidKey(format!("{key}: 必须以字母或下划线开头")));
    }
    if !chars.all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err(Error::InvalidKey(format!("{key}: 只能包含字母、数字、下划线")));
    }
    Ok(key.to_string())
}

// ===== 项目 =====

pub fn list_projects(conn: &Connection) -> Result<Vec<EnvProject>, Error> {
    let mut stmt = conn.prepare(
        "SELECT id, name, description, icon, sort_order, created_at, updated_at
         FROM env_projects WHERE deleted_at IS NULL
         ORDER BY sort_order ASC, created_at ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(EnvProject {
            id: r.get(0)?,
            name: r.get(1)?,
            description: r.get(2)?,
            icon: r.get(3)?,
            sort_order: r.get(4)?,
            created_at: r.get(5)?,
            updated_at: r.get(6)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn get_project(conn: &Connection, id: &str) -> Result<Option<EnvProject>, Error> {
    Ok(conn
        .query_row(
            "SELECT id, name, description, icon, sort_order, created_at, updated_at
             FROM env_projects WHERE id = ?1 AND deleted_at IS NULL",
            params![id],
            |r| {
                Ok(EnvProject {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    description: r.get(2)?,
                    icon: r.get(3)?,
                    sort_order: r.get(4)?,
                    created_at: r.get(5)?,
                    updated_at: r.get(6)?,
                })
            },
        )
        .optional()?)
}

pub fn create_project(
    conn: &Connection,
    name: &str,
    description: Option<&str>,
) -> Result<EnvProject, Error> {
    let name = name.trim();
    if name.is_empty() {
        return Err(Error::EmptyProjectName);
    }
    let now = now_ms();
    let sort_order: i64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM env_projects WHERE deleted_at IS NULL",
        [],
        |r| r.get(0),
    )?;
    let project = EnvProject {
        id: uuid::Uuid::now_v7().to_string(),
        name: name.to_string(),
        description: description
            .map(|d| d.trim())
            .filter(|d| !d.is_empty())
            .map(|d| d.to_string()),
        icon: None,
        sort_order,
        created_at: now,
        updated_at: now,
    };
    conn.execute(
        "INSERT INTO env_projects (id, name, description, icon, sort_order, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            project.id,
            project.name,
            project.description,
            project.icon,
            project.sort_order,
            project.created_at,
            project.updated_at
        ],
    )?;
    Ok(project)
}

pub fn delete_project(conn: &Connection, id: &str, ts: i64) -> Result<(), Error> {
    if get_project(conn, id)?.is_none() {
        return Err(Error::ProjectNotFound(id.to_string()));
    }
    conn.execute(
        "UPDATE env_vars SET deleted_at = ?2
         WHERE deleted_at IS NULL
           AND set_id IN (SELECT id FROM env_sets WHERE project_id = ?1)",
        params![id, ts],
    )?;
    conn.execute(
        "UPDATE env_sets SET deleted_at = ?2 WHERE project_id = ?1 AND deleted_at IS NULL",
        params![id, ts],
    )?;
    conn.execute(
        "UPDATE env_projects SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
        params![id, ts],
    )?;
    Ok(())
}

// ===== 环境 =====

pub fn list_sets(conn: &Connection, project_id: &str) -> Result<Vec<EnvSet>, Error> {
    let mut stmt = conn.prepare(
        "SELECT id, project_id, name, sort_order, created_at, updated_at
         FROM env_sets WHERE project_id = ?1 AND deleted_at IS NULL
         ORDER BY sort_order ASC, created_at ASC",
    )?;
    let rows = stmt.query_map(params![project_id], |r| {
        Ok(EnvSet {
            id: r.get(0)?,
            project_id: r.get(1)?,
            name: r.get(2)?,
            sort_order: r.get(3)?,
            created_at: r.get(4)?,
            updated_at: r.get(5)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn get_set(conn: &Connection, id: &str) -> Result<Option<EnvSet>, Error> {
    Ok(conn
        .query_row(
            "SELECT id, project_id, name, sort_order, created_at, updated_at
             FROM env_sets WHERE id = ?1 AND deleted_at IS NULL",
            params![id],
            |r| {
                Ok(EnvSet {
                    id: r.get(0)?,
                    project_id: r.get(1)?,
                    name: r.get(2)?,
                    sort_order: r.get(3)?,
                    created_at: r.get(4)?,
                    updated_at: r.get(5)?,
                })
            },
        )
        .optional()?)
}

pub fn create_set(conn: &Connection, project_id: &str, name: &str) -> Result<EnvSet, Error> {
    let name = name.trim();
    if name.is_empty() {
        return Err(Error::EmptySetName);
    }
    if get_project(conn, project_id)?.is_none() {
        return Err(Error::ProjectNotFound(project_id.to_string()));
    }
    let now = now_ms();
    let sort_order: i64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM env_sets WHERE project_id = ?1 AND deleted_at IS NULL",
        params![project_id],
        |r| r.get(0),
    )?;
    let set = EnvSet {
        id: uuid::Uuid::now_v7().to_string(),
        project_id: project_id.to_string(),
        name: name.to_string(),
        sort_order,
        created_at: now,
        updated_at: now,
    };
    conn.execute(
        "INSERT INTO env_sets (id, project_id, name, sort_order, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            set.id,
            set.project_id,
            set.name,
            set.sort_order,
            set.created_at,
            set.updated_at
        ],
    )?;
    Ok(set)
}

pub fn delete_set(conn: &Connection, id: &str, ts: i64) -> Result<(), Error> {
    if get_set(conn, id)?.is_none() {
        return Err(Error::SetNotFound(id.to_string()));
    }
    conn.execute(
        "UPDATE env_vars SET deleted_at = ?2 WHERE set_id = ?1 AND deleted_at IS NULL",
        params![id, ts],
    )?;
    conn.execute(
        "UPDATE env_sets SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
        params![id, ts],
    )?;
    Ok(())
}

// ===== 变量 =====

struct RawVar {
    id: String,
    set_id: String,
    key: String,
    ciphertext: Vec<u8>,
    is_secret: bool,
    note: Option<String>,
    sort_order: i64,
    created_at: i64,
    updated_at: i64,
}

fn decrypt_raw(raw: RawVar, master_key: &[u8; 32]) -> Result<EnvVar, Error> {
    let plain = cipher::decrypt(master_key, &raw.ciphertext)?;
    let value = String::from_utf8(plain).map_err(|e| Error::Corrupt(e.to_string()))?;
    Ok(EnvVar {
        id: raw.id,
        set_id: raw.set_id,
        key: raw.key,
        value,
        is_secret: raw.is_secret,
        note: raw.note,
        sort_order: raw.sort_order,
        created_at: raw.created_at,
        updated_at: raw.updated_at,
    })
}

fn raw_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<RawVar> {
    Ok(RawVar {
        id: row.get(0)?,
        set_id: row.get(1)?,
        key: row.get(2)?,
        ciphertext: row.get(3)?,
        is_secret: row.get::<_, i64>(4)? != 0,
        note: row.get(5)?,
        sort_order: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}

pub fn list_vars(conn: &Connection, master_key: &[u8; 32], set_id: &str) -> Result<Vec<EnvVar>, Error> {
    let mut stmt = conn.prepare(
        "SELECT id, set_id, key, value, is_secret, note, sort_order, created_at, updated_at
         FROM env_vars WHERE set_id = ?1 AND deleted_at IS NULL
         ORDER BY sort_order ASC, key COLLATE NOCASE ASC",
    )?;
    let rows = stmt.query_map(params![set_id], raw_from_row)?;
    let mut out = Vec::new();
    for row in rows {
        out.push(decrypt_raw(row?, master_key)?);
    }
    Ok(out)
}

pub fn get_var(conn: &Connection, master_key: &[u8; 32], id: &str) -> Result<Option<EnvVar>, Error> {
    let raw = conn
        .query_row(
            "SELECT id, set_id, key, value, is_secret, note, sort_order, created_at, updated_at
             FROM env_vars WHERE id = ?1 AND deleted_at IS NULL",
            params![id],
            raw_from_row,
        )
        .optional()?;
    match raw {
        Some(r) => Ok(Some(decrypt_raw(r, master_key)?)),
        None => Ok(None),
    }
}

/// 新增或更新变量（按 set_id + key 忽略大小写）。返回 (变量, 是否新增)。
pub fn upsert_var(
    conn: &Connection,
    master_key: &[u8; 32],
    set_id: &str,
    key: &str,
    value: &str,
    is_secret: bool,
    note: Option<&str>,
) -> Result<(EnvVar, bool), Error> {
    let key = validate_env_key(key)?;
    if get_set(conn, set_id)?.is_none() {
        return Err(Error::SetNotFound(set_id.to_string()));
    }
    let now = now_ms();
    let existing: Option<(String, Option<String>)> = conn
        .query_row(
            "SELECT id, note FROM env_vars
             WHERE set_id = ?1 AND key = ?2 COLLATE NOCASE AND deleted_at IS NULL",
            params![set_id, key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let ciphertext = cipher::encrypt(master_key, value.as_bytes())?;
    if let Some((id, old_note)) = existing {
        let note_val = match note {
            Some(n) => {
                let n = n.trim();
                if n.is_empty() { None } else { Some(n.to_string()) }
            }
            None => old_note,
        };
        conn.execute(
            "UPDATE env_vars SET value = ?1, is_secret = ?2, note = ?3, updated_at = ?4 WHERE id = ?5",
            params![ciphertext, is_secret as i32, note_val, now, id],
        )?;
        let var = get_var(conn, master_key, &id)?
            .ok_or_else(|| Error::Corrupt("变量更新后读取失败".into()))?;
        Ok((var, false))
    } else {
        let sort_order: i64 = conn.query_row(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM env_vars WHERE set_id = ?1 AND deleted_at IS NULL",
            params![set_id],
            |r| r.get(0),
        )?;
        let id = uuid::Uuid::now_v7().to_string();
        let note_val = note
            .map(|n| n.trim())
            .filter(|n| !n.is_empty())
            .map(|n| n.to_string());
        conn.execute(
            "INSERT INTO env_vars (id, set_id, key, value, is_secret, note, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)",
            params![id, set_id, key, ciphertext, is_secret as i32, note_val, sort_order, now],
        )?;
        let var = get_var(conn, master_key, &id)?
            .ok_or_else(|| Error::Corrupt("变量新增后读取失败".into()))?;
        Ok((var, true))
    }
}

/// 按 id 更新变量（允许改 key；与其他变量重名时报错）。
pub fn update_var(
    conn: &Connection,
    master_key: &[u8; 32],
    id: &str,
    key: &str,
    value: &str,
    is_secret: bool,
    note: Option<&str>,
) -> Result<EnvVar, Error> {
    let current = get_var(conn, master_key, id)?.ok_or_else(|| Error::VarNotFound(id.to_string()))?;
    let key = validate_env_key(key)?;
    let conflict: Option<String> = conn
        .query_row(
            "SELECT id FROM env_vars
             WHERE set_id = ?1 AND key = ?2 COLLATE NOCASE AND deleted_at IS NULL AND id <> ?3",
            params![current.set_id, key, id],
            |r| r.get(0),
        )
        .optional()?;
    if conflict.is_some() {
        return Err(Error::DuplicateKey(key));
    }
    let ciphertext = cipher::encrypt(master_key, value.as_bytes())?;
    let note_val = note
        .map(|n| n.trim())
        .filter(|n| !n.is_empty())
        .map(|n| n.to_string());
    conn.execute(
        "UPDATE env_vars SET key = ?1, value = ?2, is_secret = ?3, note = ?4, updated_at = ?5 WHERE id = ?6",
        params![key, ciphertext, is_secret as i32, note_val, now_ms(), id],
    )?;
    get_var(conn, master_key, id)?.ok_or_else(|| Error::Corrupt("变量更新后读取失败".into()))
}

pub fn delete_var(conn: &Connection, id: &str) -> Result<(), Error> {
    let changed = conn.execute(
        "UPDATE env_vars SET deleted_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
        params![id, now_ms()],
    )?;
    if changed == 0 {
        return Err(Error::VarNotFound(id.to_string()));
    }
    Ok(())
}

/// 批量导入 `.env` 文本；同名 key 更新，其余新增。默认全部按密钥处理（调用方可在编辑器里改成普通）。
pub fn import_dotenv(
    conn: &Connection,
    master_key: &[u8; 32],
    set_id: &str,
    text: &str,
    secret_default: bool,
) -> Result<ImportSummary, Error> {
    if get_set(conn, set_id)?.is_none() {
        return Err(Error::SetNotFound(set_id.to_string()));
    }
    let (entries, errors) = parse_dotenv(text);
    let mut summary = ImportSummary {
        added: 0,
        updated: 0,
        skipped: errors,
    };
    for (key, value) in entries {
        match upsert_var(conn, master_key, set_id, &key, &value, secret_default, None) {
            Ok((_, true)) => summary.added += 1,
            Ok((_, false)) => summary.updated += 1,
            Err(e) => summary.skipped.push(format!("{key}: {e}")),
        }
    }
    Ok(summary)
}

// ===== .env 解析 / 渲染 =====

/// 解析 `.env` 文本：支持 `export `、`#` 注释、单/双引号、双引号内 `\n \r \t \" \\`。
/// 返回 (键值对, 解析错误列表)。
pub fn parse_dotenv(text: &str) -> (Vec<(String, String)>, Vec<String>) {
    let mut out = Vec::new();
    let mut errors = Vec::new();
    for (idx, raw) in text.lines().enumerate() {
        let line_no = idx + 1;
        let mut line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some(rest) = line.strip_prefix("export ") {
            line = rest.trim_start();
        }
        let Some((k, v)) = line.split_once('=') else {
            errors.push(format!("第 {line_no} 行缺少 ="));
            continue;
        };
        let key = k.trim();
        if let Err(e) = validate_env_key(key) {
            errors.push(format!("第 {line_no} 行: {e}"));
            continue;
        }
        let raw_v = v.trim();
        let parsed = if let Some(inner) = raw_v.strip_prefix('"') {
            match parse_double_quoted(inner) {
                Some((val, rest)) => {
                    let rest = rest.trim();
                    if !rest.is_empty() && !rest.starts_with('#') {
                        errors.push(format!("第 {line_no} 行: 引号后有多余内容"));
                        continue;
                    }
                    val
                }
                None => {
                    errors.push(format!("第 {line_no} 行: 双引号未闭合"));
                    continue;
                }
            }
        } else if let Some(inner) = raw_v.strip_prefix('\'') {
            match inner.find('\'') {
                Some(end) => {
                    let rest = inner[end + 1..].trim();
                    if !rest.is_empty() && !rest.starts_with('#') {
                        errors.push(format!("第 {line_no} 行: 引号后有多余内容"));
                        continue;
                    }
                    inner[..end].to_string()
                }
                None => {
                    errors.push(format!("第 {line_no} 行: 单引号未闭合"));
                    continue;
                }
            }
        } else {
            let cut = raw_v
                .find(" #")
                .or_else(|| raw_v.find("\t#"))
                .map(|i| &raw_v[..i])
                .unwrap_or(raw_v);
            cut.trim().to_string()
        };
        out.push((key.to_string(), parsed));
    }
    (out, errors)
}

fn parse_double_quoted(inner: &str) -> Option<(String, &str)> {
    let mut val = String::new();
    let mut chars = inner.char_indices();
    while let Some((i, c)) = chars.next() {
        match c {
            '\\' => {
                let (_, esc) = chars.next()?;
                match esc {
                    'n' => val.push('\n'),
                    'r' => val.push('\r'),
                    't' => val.push('\t'),
                    '"' => val.push('"'),
                    '\\' => val.push('\\'),
                    other => {
                        val.push('\\');
                        val.push(other);
                    }
                }
            }
            '"' => return Some((val, &inner[i + 1..])),
            other => val.push(other),
        }
    }
    None
}

pub fn render_dotenv(vars: &[EnvVar], include_secrets: bool) -> String {
    let mut out = String::new();
    for v in vars {
        out.push_str(&v.key);
        out.push('=');
        if v.is_secret && !include_secrets {
            // 掩码保持裸值，便于肉眼确认哪些是密钥。
            out.push_str("********");
        } else {
            out.push_str(&quote_dotenv(&v.value));
        }
        out.push('\n');
    }
    out
}

fn quote_dotenv(v: &str) -> String {
    if v.is_empty() {
        return String::new();
    }
    let plain = v.chars().all(|c| {
        c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | '/' | ':' | '@' | '+' | ',' | '=' | '%' | '^')
    });
    if plain {
        return v.to_string();
    }
    let mut s = String::from("\"");
    for c in v.chars() {
        match c {
            '\\' => s.push_str("\\\\"),
            '"' => s.push_str("\\\""),
            '\n' => s.push_str("\\n"),
            '\r' => s.push_str("\\r"),
            '\t' => s.push_str("\\t"),
            other => s.push(other),
        }
    }
    s.push('"');
    s
}

/// 生成可直接粘贴到现有终端的 shell 片段。
pub fn render_shell_snippet(vars: &[EnvVar], shell: ShellKind) -> String {
    let mut out = String::new();
    for v in vars {
        match shell {
            ShellKind::PowerShell => {
                out.push_str(&format!("$env:{} = '{}'\n", v.key, v.value.replace('\'', "''")));
            }
            ShellKind::Bash => {
                out.push_str(&format!("export {}='{}'\n", v.key, v.value.replace('\'', "'\\''")));
            }
        }
    }
    out
}

/// 返回 (key, value) 列表，供应用通过子进程 env 注入到新终端。
pub fn terminal_env(vars: &[EnvVar]) -> Vec<(String, String)> {
    vars.iter().map(|v| (v.key.clone(), v.value.clone())).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::db::Database;

    fn var(key: &str, value: &str, is_secret: bool) -> EnvVar {
        EnvVar {
            id: "v".into(),
            set_id: "s".into(),
            key: key.into(),
            value: value.into(),
            is_secret,
            note: None,
            sort_order: 0,
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn validate_keys() {
        assert_eq!(validate_env_key(" API_KEY ").unwrap(), "API_KEY");
        assert!(validate_env_key("_private1").is_ok());
        assert!(validate_env_key("").is_err());
        assert!(validate_env_key("1ABC").is_err());
        assert!(validate_env_key("BAD-KEY").is_err());
        assert!(validate_env_key("A B").is_err());
    }

    #[test]
    fn dotenv_parse_supports_quotes_and_export() {
        let text = r#"
# comment
export API_URL=https://example.com/path?x=1 # inline comment
SECRET='a b#c'
JSON="line1\nline2 \"quoted\""
EMPTY=
"#;
        let (entries, errors) = parse_dotenv(text);
        assert!(errors.is_empty(), "{errors:?}");
        assert_eq!(
            entries,
            vec![
                ("API_URL".to_string(), "https://example.com/path?x=1".to_string()),
                ("SECRET".to_string(), "a b#c".to_string()),
                ("JSON".to_string(), "line1\nline2 \"quoted\"".to_string()),
                ("EMPTY".to_string(), String::new()),
            ]
        );
    }

    #[test]
    fn dotenv_parse_reports_bad_lines() {
        let (entries, errors) = parse_dotenv("GOOD=1\nNO_EQUALS\n1BAD=x\nBROKEN=\"abc\n");
        assert_eq!(entries, vec![("GOOD".to_string(), "1".to_string())]);
        assert_eq!(errors.len(), 3, "{errors:?}");
    }

    #[test]
    fn dotenv_render_masks_secrets_and_roundtrips() {
        let vars = vec![
            var("API_BASE", "https://api.example.com", false),
            var("API_TOKEN", "sk-secret-123", true),
            var("WEIRD", "a b\"c\n", false),
        ];
        let masked = render_dotenv(&vars, false);
        assert!(masked.contains("API_TOKEN=********"));
        assert!(!masked.contains("sk-secret-123"));
        let plain = render_dotenv(&vars, true);
        let (parsed, errors) = parse_dotenv(&plain);
        assert!(errors.is_empty(), "{errors:?}");
        let pairs: Vec<(String, String)> = parsed;
        assert_eq!(pairs[0], ("API_BASE".into(), "https://api.example.com".into()));
        assert_eq!(pairs[1], ("API_TOKEN".into(), "sk-secret-123".into()));
        assert_eq!(pairs[2], ("WEIRD".into(), "a b\"c\n".into()));
    }

    #[test]
    fn shell_snippet_escapes_quotes() {
        let vars = vec![var("TOKEN", "a'b", true)];
        let ps = render_shell_snippet(&vars, ShellKind::PowerShell);
        assert_eq!(ps, "$env:TOKEN = 'a''b'\n");
        let bash = render_shell_snippet(&vars, ShellKind::Bash);
        assert_eq!(bash, "export TOKEN='a'\\''b'\n");
    }

    #[test]
    fn crud_encrypts_at_rest_and_cascades() {
        let db = Database::in_memory().unwrap();
        let conn = db.conn();
        let key = cipher::generate_key();

        let project = create_project(conn, "demo", Some("desc")).unwrap();
        let set = create_set(conn, &project.id, "dev").unwrap();

        let (v1, created) = upsert_var(conn, &key, &set.id, "DATABASE_URL", "postgres://u:p@h/db", false, Some("local")).unwrap();
        assert!(created);
        assert_eq!(v1.value, "postgres://u:p@h/db");

        // 密文落库：原始 BLOB 不包含明文。
        let raw: Vec<u8> = conn
            .query_row("SELECT value FROM env_vars WHERE id = ?1", params![v1.id], |r| r.get(0))
            .unwrap();
        assert!(!raw.windows(b"postgres://".len()).any(|w| w == b"postgres://"));

        // 同名（大小写不同）视为更新，不新增。
        let (v2, created2) = upsert_var(conn, &key, &set.id, "database_url", "postgres://u:p@h/db2", false, None).unwrap();
        assert!(!created2);
        assert_eq!(v2.id, v1.id);
        assert_eq!(v2.value, "postgres://u:p@h/db2");
        assert_eq!(v2.note.as_deref(), Some("local"));

        // 改名冲突。
        let (v3, _) = upsert_var(conn, &key, &set.id, "API_TOKEN", "sk-1", true, None).unwrap();
        assert!(matches!(
            update_var(conn, &key, &v3.id, "DATABASE_URL", "x", true, None),
            Err(Error::DuplicateKey(_))
        ));
        let renamed = update_var(conn, &key, &v3.id, "OPENAI_TOKEN", "sk-2", true, Some("prod")).unwrap();
        assert_eq!(renamed.key, "OPENAI_TOKEN");

        // 导入：更新 1 个 + 新增 1 个 + 跳过非法行。
        let summary = import_dotenv(conn, &key, &set.id, "database_url=pg://x\nNEW_KEY=hello\nBAD LINE", true).unwrap();
        assert_eq!(summary.added, 1);
        assert_eq!(summary.updated, 1);
        assert_eq!(summary.skipped.len(), 1);

        let all = list_vars(conn, &key, &set.id).unwrap();
        assert_eq!(all.len(), 3);

        // 导出掩码不泄露密钥值。
        let masked = render_dotenv(&all, false);
        assert!(!masked.contains("sk-2"));
        assert!(!masked.contains("pg://x"));

        // 删除变量。
        delete_var(conn, &renamed.id).unwrap();
        assert!(get_var(conn, &key, &renamed.id).unwrap().is_none());

        // 删除项目级联：set 与 vars 全部软删。
        delete_project(conn, &project.id, 123).unwrap();
        assert!(list_projects(conn).unwrap().is_empty());
        assert!(list_sets(conn, &project.id).unwrap().is_empty());
        assert!(list_vars(conn, &key, &set.id).unwrap().is_empty());
    }
}