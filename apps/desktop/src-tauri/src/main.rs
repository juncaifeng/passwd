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

