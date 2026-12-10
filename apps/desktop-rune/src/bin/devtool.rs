//! 开发辅助 CLI：给 CI 冒烟造数据用，不属于产品功能。
//!
//! 用法：
//!   devtool init <主密码>                   创建 vault 并打印恢复助记词
//!   devtool add  <主密码> <标题> [用户名]   解锁并新增一条登录条目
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
            let notes = args.get(5).map(|s| s.replace("\\n", "\n"));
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
                url: None,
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
        _ => {
            eprintln!("用法: devtool init <主密码> | devtool add <主密码> <标题> [用户名]");
            std::process::exit(2);
        }
    }
}
