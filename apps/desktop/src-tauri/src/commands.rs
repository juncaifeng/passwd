use passwd_core::vault::{self, Vault, LockedVault};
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
