//! 开发辅助 CLI：给 CI 冒烟造数据用，不属于产品功能。
//!
//! 用法：
//!   devtool init <主密码>                   创建 vault 并打印恢复助记词
//!   devtool add  <主密码> <标题> [用户名] [备注] [网址]   解锁并新增一条登录条目
//!   devtool seed-favicon <host> <png>      把图标写进 vault 同级的 favicons 缓存
//!
//! vault 路径解析与主程序一致（`PASSWD_DATA_DIR` → 系统数据目录 → `.data`）。

#![forbid(unsafe_code)]

use std::path::PathBuf;

use passwd_core::storage::item_repo::Item;
use passwd_core::vault::{self, LockedVault};

fn resolve_vault_path() -> PathBuf {
    if let Ok(dir) = std::env::var("PASSWD_DATA_DIR") {
        return PathBuf::from(dir).join("vault.db");
    }
    match dirs::data_dir() {
        Some(d) => d.join("passwd").join("vault.db"),
        None => PathBuf::from(".data").join("vault.db"),
    }
}

fn fail(what: &str, e: impl std::fmt::Display) -> ! {
    eprintln!("{what}: {e}");
    std::process::exit(1);
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let path = resolve_vault_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    match args.get(1).map(String::as_str) {
        Some("init") => {
            let Some(password) = args.get(2) else {
                eprintln!("用法: devtool init <主密码>");
                std::process::exit(2);
            };
            match vault::create_vault(&path, password) {
                Ok(created) => println!("mnemonic: {}", created.mnemonic),
                Err(e) => fail("创建失败", e),
            }
        }
        Some("add") => {
            let (Some(password), Some(title)) = (args.get(2), args.get(3)) else {
                eprintln!("用法: devtool add <主密码> <标题> [用户名]");
                std::process::exit(2);
            };
            let username = args.get(4).cloned();
            let notes = args
                .get(5)
                .map(|s| s.replace("\\n", "\n"))
                .filter(|s| !s.is_empty());
            let url = args.get(6).cloned();
            let locked = match LockedVault::open(&path) {
                Ok(locked) => locked,
                Err(e) => fail("打开失败", e),
            };
            let vault = match locked.unlock_with_password(password) {
                Ok(vault) => vault,
                Err(e) => fail("解锁失败", e),
            };
            let item = Item {
                id: String::new(),
                title: title.clone(),
                url,
                username,
                password: None,
                notes,
                totp_secret: None,
                custom_fields: None,
                category_id: Some("login".to_string()),
                type_id: None,
                folder_id: None,
                tags: None,
                icon: None,
                favorite: false,
                created_at: 0,
                updated_at: 0,
            };
            match vault.add_item(item) {
                Ok(id) => println!("added: {id}"),
                Err(e) => fail("新增失败", e),
            }
        }
        Some("seed-favicon") => {
            let (Some(host), Some(file)) = (args.get(2), args.get(3)) else {
                eprintln!("用法: devtool seed-favicon <host> <png路径>");
                std::process::exit(2);
            };
            let bytes = match std::fs::read(file) {
                Ok(bytes) => bytes,
                Err(e) => fail("读取图标失败", e),
            };
            let dir = path
                .parent()
                .unwrap_or_else(|| std::path::Path::new("."))
                .join("favicons");
            if let Err(e) = std::fs::create_dir_all(&dir) {
                fail("创建 favicon 缓存目录失败", e);
            }
            let target = dir.join(format!("{host}.bin"));
            if let Err(e) = std::fs::write(&target, &bytes) {
                fail("写入 favicon 缓存失败", e);
            }
            println!("seeded: {} ({} bytes)", target.display(), bytes.len());
        }
        Some("add-typed") => {
            let (Some(password), Some(title), Some(type_id)) =
                (args.get(2), args.get(3), args.get(4))
            else {
                eprintln!("用法: devtool add-typed <主密码> <标题> <类型ID> [k=v;k=v]");
                std::process::exit(2);
            };
            let pairs = args.get(5).cloned().unwrap_or_default();
            let locked = match LockedVault::open(&path) {
                Ok(locked) => locked,
                Err(e) => fail("打开失败", e),
            };
            let vault = match locked.unlock_with_password(password) {
                Ok(vault) => vault,
                Err(e) => fail("解锁失败", e),
            };
            let mut map = serde_json::Map::new();
            for pair in pairs.split(';') {
                if let Some((k, v)) = pair.split_once('=') {
                    let (k, v) = (k.trim(), v.trim());
                    if !k.is_empty() && !v.is_empty() {
                        map.insert(k.to_string(), serde_json::Value::String(v.to_string()));
                    }
                }
            }
            let api_key = map
                .get("api_key")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let category = match type_id.as_str() {
                "api_token" => "api_token",
                "login" => "login",
                _ => "custom",
            };
            let item = Item {
                id: String::new(),
                title: title.clone(),
                url: map
                    .get("base_url")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
                username: None,
                password: api_key,
                notes: None,
                totp_secret: None,
                custom_fields: if map.is_empty() {
                    None
                } else {
                    Some(serde_json::Value::Object(map))
                },
                category_id: Some(category.to_string()),
                type_id: Some(type_id.clone()),
                folder_id: None,
                tags: None,
                icon: None,
                favorite: false,
                created_at: 0,
                updated_at: 0,
            };
            match vault.add_item(item) {
                Ok(id) => println!("added: {id}"),
                Err(e) => fail("新增失败", e),
            }
        }
        _ => {
            eprintln!("用法: devtool init <主密码> | devtool add <主密码> <标题> [用户名] | devtool add-typed <主密码> <标题> <类型ID> [k=v;k=v]");
            std::process::exit(2);
        }
    }
}
