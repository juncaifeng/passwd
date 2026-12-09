//! Passwd 桌面端 —— Rune 版最小脚手架。
//!
//! 目的：在不改动现有 Tauri 桌面端（`apps/desktop`）的前提下，验证预发布的
//! Rune（GPU 渲染的 Rust UI 框架）能否与本仓库的 `passwd-core` 一起通过编译。
//!
//! - 窗口模式：`rune::run(AppSpec::new(..))`，只读展示本地 vault 状态，不做任何写操作。
//! - `--native-messaging`：与现有 Tauri 版一致，走 `passwd_core::native_messaging`
//!   的 stdio 消息循环，不创建窗口，供浏览器扩展（apps/extension）连接。
//!
//! 约束：Rune 要求帧循环里不做文件 I/O，因此 vault 状态只在状态构造时读一次。

#![forbid(unsafe_code)]

use std::path::PathBuf;
use std::sync::Arc;

use passwd_core::native_messaging::{self, NmState};
use passwd_core::vault::LockedVault;
use rune::tok::{self, type_};
use rune::{AppSpec, Cx, El, col, text};

/// 与 `apps/desktop/src-tauri/src/main.rs` 相同的 vault 路径解析顺序：
/// `PASSWD_DATA_DIR` → 系统数据目录 → 仓库内 `.data`。
fn resolve_vault_path() -> PathBuf {
    if let Ok(dir) = std::env::var("PASSWD_DATA_DIR") {
        return PathBuf::from(dir).join("vault.db");
    }
    match dirs::data_dir() {
        Some(d) => d.join("passwd").join("vault.db"),
        None => PathBuf::from(".data").join("vault.db"),
    }
}

struct State {
    vault_path: PathBuf,
    initialized: bool,
}

impl State {
    fn new() -> Self {
        let vault_path = resolve_vault_path();
        // 启动时读一次；LockedVault::open 只读打开 SQLite，句柄随即释放。
        let initialized = LockedVault::open(&vault_path)
            .map(|locked| locked.is_initialized())
            .unwrap_or(false);
        Self {
            vault_path,
            initialized,
        }
    }
}

fn view(s: &State, _: &mut Cx<State>) -> El {
    let t = tok::theme(true);
    let path_line = format!("vault: {}", s.vault_path.display());
    let status_line = if s.initialized {
        "状态: 已初始化"
    } else {
        "状态: 未初始化"
    };

    col()
        .w_full()
        .h_full()
        .center()
        .gap(12.0)
        .fill(t.bg)
        .child(text("Passwd · Rune 脚手架").font(type_::TITLE).color(t.text))
        .child(text(path_line.as_str()).color(t.text))
        .child(text(status_line).color(t.text))
}

fn main() {
    let args: Vec<String> = std::env::args().collect();

    // Native Messaging host 模式：不创建窗口，仅跑 stdio 消息循环。
    if args.iter().any(|a| a == "--native-messaging") {
        let vault_path = resolve_vault_path();
        if let Some(parent) = vault_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        native_messaging::run_loop(Arc::new(NmState::new(vault_path)));
        return;
    }

    let spec = AppSpec::new("Passwd", (960.0, 640.0), State::new, view);
    rune::run(spec);
}
