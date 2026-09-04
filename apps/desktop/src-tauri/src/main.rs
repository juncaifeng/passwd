#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager,
};
use commands::AppState;
use passwd_core::native_messaging::{self, NmState};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

fn resolve_vault_path() -> std::path::PathBuf {
    // 优先使用环境变量 PASSWD_DATA_DIR，其次使用用户数据目录，最后回退到项目内 .data 目录
    if let Ok(dir) = std::env::var("PASSWD_DATA_DIR") {
        return std::path::PathBuf::from(dir).join("vault.db");
    }
    match dirs::data_dir() {
        Some(d) => d.join("passwd").join("vault.db"),
        None => std::path::PathBuf::from(".data").join("vault.db"),
    }
}

/// 同步配置文件路径（与 vault.db 同目录）
/// 配置不加密，但不含主密钥（敏感字段是云端账号密码/令牌，无法本地安全存储）
fn resolve_sync_config_path() -> std::path::PathBuf {
    resolve_vault_path()
        .parent()
        .unwrap_or(std::path::Path::new("."))
        .join("sync_config.json")
}

/// 关闭行为配置文件路径（与 vault.db 同目录）
fn resolve_close_behavior_path() -> std::path::PathBuf {
    resolve_vault_path()
        .parent()
        .unwrap_or(std::path::Path::new("."))
        .join("close_behavior.json")
}

/// 获取 vault.db 及其 WAL 文件的最新修改时间
/// WAL 模式下，写入可能先到 -wal 文件，需要同时监视
fn get_vault_mtime(path: &std::path::Path) -> Option<SystemTime> {
    let mut latest = std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()?;

    // 检查 vault.db-wal 文件
    let wal_path = path.with_extension("db-wal");
    if let Ok(meta) = std::fs::metadata(&wal_path) {
        if let Ok(mtime) = meta.modified() {
            if mtime > latest {
                latest = mtime;
            }
        }
    }
    // 检查 vault.db-shm 文件（共享内存，也可能变化）
    let shm_path = path.with_extension("db-shm");
    if let Ok(meta) = std::fs::metadata(&shm_path) {
        if let Ok(mtime) = meta.modified() {
            if mtime > latest {
                latest = mtime;
            }
        }
    }
    Some(latest)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();

    // --native-messaging 模式：不显示窗口，仅运行 stdio 消息循环
    if args.iter().any(|a| a == "--native-messaging") {
        run_native_messaging_mode();
        return;
    }

    // 正常 Tauri 窗口模式
    run_window_mode();
}

fn run_native_messaging_mode() {
    let vault_path = resolve_vault_path();
    std::fs::create_dir_all(vault_path.parent().unwrap()).ok();
    let state = Arc::new(NmState::new(vault_path));

    // 启动会话过期清理线程（每 60 秒清理一次过期会话）
    {
        let state_clone = Arc::clone(&state);
        std::thread::spawn(move || {
            loop {
                std::thread::sleep(Duration::from_secs(60));
                state_clone.sessions.evict_expired_now();
            }
        });
    }

    // 进入 stdio 消息循环（阻塞）
    native_messaging::run_loop(state);
}

fn run_window_mode() {
    let vault_path = resolve_vault_path();
    std::fs::create_dir_all(vault_path.parent().unwrap()).ok();

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(AppState {
            vault: Mutex::new(None),
            vault_path: Mutex::new(vault_path),
            sync_config_path: Mutex::new(resolve_sync_config_path()),
            close_behavior_path: Mutex::new(resolve_close_behavior_path()),
        })
        .invoke_handler(tauri::generate_handler![
            commands::create_vault,
            commands::restore_from_cloud,
            commands::unlock_with_password,
            commands::unlock_with_mnemonic,
            commands::is_vault_initialized,
            commands::lock,
            commands::is_unlocked,
            commands::add_item,
            commands::list_items,
            commands::get_vault_revision,
            commands::get_item,
            commands::search_items,
            commands::delete_item,
            commands::update_item,
            commands::move_item_to_folder,
            commands::set_item_tags,
            commands::add_quick_note,
            commands::list_categories,
            commands::create_category,
            commands::update_category,
            commands::delete_category,
            commands::generate_password,
            commands::get_native_messaging_host_info,
            commands::register_native_messaging_host,
            commands::unregister_native_messaging_host,
            commands::configure_sync_provider,
            commands::test_sync_connection,
            commands::run_sync_now,
            commands::get_sync_status,
            commands::get_sync_config,
            commands::clear_sync_config,
            commands::reset_vault,
            commands::get_diagnostics,
            commands::get_close_behavior,
            commands::set_close_behavior,
            commands::quit_app,
            commands::security_audit,
            // TOTP 验证码管理
            commands::add_totp,
            commands::list_totp,
            commands::get_totp,
            commands::search_totp,
            commands::update_totp,
            commands::delete_totp,
            commands::generate_totp_code,
            commands::touch_totp_used,
            commands::parse_totp_uri,
            // 自定义密码类型（M1+M2 最小可用）
            commands::list_custom_types,
            commands::get_custom_type,
            commands::upsert_custom_type,
            commands::delete_custom_type,
            // 安全中心：防护设置与主密码管理
            commands::set_protection_setting,
            commands::change_master_password,
            commands::estimate_password_strength,
            commands::get_lockout_status,
        ])
        .setup(|app| {
            #[cfg(debug_assertions)]
            {
                let window = app.get_webview_window("main").unwrap();
                window.open_devtools();
            }

            // ===== 系统托盘菜单 =====
            let show_item = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
            let lock_item = MenuItem::with_id(app, "lock", "锁定密码库", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出 Passwd", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &lock_item, &quit_item])?;

            let app_handle_for_tray = app.handle().clone();
            TrayIconBuilder::with_id("main-tray")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Passwd 密码管理")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |_tray, event| {
                    let app = app_handle_for_tray.clone();
                    match event.id().as_ref() {
                        "show" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                            }
                        }
                        "lock" => {
                            // 锁定：通过事件通知前端调用 lock 命令，确保状态清理
                            let _ = app.emit("tray-lock-requested", ());
                        }
                        "quit" => {
                            app.exit(0);
                        }
                        _ => {}
                    }
                })
                .on_tray_icon_event(move |tray, event| {
                    // 左键单击切换窗口显示
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(window) = app.get_webview_window("main") {
                            if window.is_visible().unwrap_or(false) {
                                let _ = window.hide();
                            } else {
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                            }
                        }
                    }
                })
                .build(app)?;

            // ===== vault.db 文件监视线程 =====
            // 当 NM host 进程或其他进程修改 vault.db 时，通过 Tauri event 通知前端刷新
            let app_handle = app.handle().clone();
            let watch_path = resolve_vault_path();
            std::thread::spawn(move || {
                let mut last_mtime = get_vault_mtime(&watch_path);
                // 首次记录当前 mtime，避免启动时就触发
                loop {
                    std::thread::sleep(Duration::from_secs(2));
                    let current_mtime = match get_vault_mtime(&watch_path) {
                        Some(t) => t,
                        None => continue,
                    };
                    if Some(current_mtime) != last_mtime {
                        last_mtime = Some(current_mtime);
                        // 外部进程（NM host 等）写入了 vault.db：
                        // 先清空后端解密 LRU 缓存（防止 get_item 读到过期明文），
                        // 再通知前端刷新列表（前端会先比对 revision 决定是否重拉）
                        let state = app_handle.state::<AppState>();
                        if let Some(vault) = state.vault.lock().unwrap().as_ref() {
                            vault.clear_item_cache();
                        }
                        let _ = app_handle.emit("vault-changed", ());
                    }
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            // 关闭按钮点击：根据 close_behavior 决定行为
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let state: tauri::State<AppState> = app.state();
                let path = state.close_behavior_path.lock().unwrap().clone();
                let behavior = commands::load_close_behavior(&path);

                match behavior.mode.as_str() {
                    "tray" => {
                        // 直接最小化到托盘
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    "exit" => {
                        // 默认关闭（什么都不做）
                    }
                    _ => {
                        // "ask" 或未设置：阻止关闭，让前端弹对话框
                        api.prevent_close();
                        let _ = window.emit("show-close-dialog", ());
                    }
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
