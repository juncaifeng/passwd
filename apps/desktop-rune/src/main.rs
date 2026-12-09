//! Passwd 桌面端 —— Rune 版脚手架（B2：接入真实 vault 数据）。
//!
//! 目标：在不改动现有 Tauri 桌面端（`apps/desktop`）的前提下，验证
//! Rune（GPU 渲染的 Rust UI 框架）+ `rune-kit` 组件库 + `passwd-core`
//! 能一起编译、链接、headless 渲染，并把真实条目列表画出来。
//!
//! - 窗口模式：`rune::run(AppSpec{ setup, poll, .. })`。
//! - `--native-messaging`：与现有 Tauri 版一致，走 `passwd_core::native_messaging`
//!   的 stdio 消息循环，不创建窗口，供浏览器扩展（apps/extension）连接。
//!
//! 约束（Rune 的硬要求）：帧循环里不做文件 I/O。所以 vault 的打开/解锁/读取
//! 全部在 `rune::task::spawn` 的后台线程里做，结果经 `Arc<Mutex<Option<Msg>>>`
//! 交给 `poll`；事件处理器只改内存状态。
//!
//! 主密码目前从环境变量 `PASSWD_MASTER_PASSWORD` 读取（B2 只验证数据通路；
//! 输入框解锁在 B3 用 `rune_kit::TextInput` 做）。
//!
//! `PASSWD_SYNC_LOAD=1`（仅 CI headless 冒烟用）：在 `init` 里同步加载一次。
//! 原因：`--snap` 是单帧快照（固定虚拟时钟），后台线程 + waker + poll 可能
//! 赶不上，截图会停在"正在读取…"。init 不在帧循环里，同步 I/O 是允许的。

#![forbid(unsafe_code)]

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use passwd_core::native_messaging::{self, NmState};
use passwd_core::storage::item_repo::ItemSummary;
use passwd_core::vault::LockedVault;
use rune::tok::{self, radius, type_};
use rune::{AppSpec, Cx, El, ScrollSpec, Tx, col, row, text};
use rune_kit::{Button, Field, Kit, root};

/// 等价于 `rune_core::Waker`：后台线程把数据放好后调用它唤醒 UI。
type Waker = Arc<dyn Fn() + Send + Sync>;

/// 后台线程 → UI 的消息。
enum Msg {
    Loaded { items: Vec<ItemSummary> },
    Failed(String),
}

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
    status: String,
    items: Vec<ItemSummary>,
    /// 后台线程写、`poll` 读。
    inbox: Arc<Mutex<Option<Msg>>>,
    waker: Option<Waker>,
    /// init 已同步加载过（headless 冒烟），不再发起后台加载。
    sync_loaded: bool,
}

impl State {
    fn new() -> Self {
        let vault_path = resolve_vault_path();
        // 启动时读一次（init 不在帧循环里）。
        let initialized = LockedVault::open(&vault_path)
            .map(|locked| locked.is_initialized())
            .unwrap_or(false);

        let mut state = Self {
            vault_path,
            status: if initialized {
                "已初始化，正在读取条目…".to_string()
            } else {
                "密码库未初始化".to_string()
            },
            items: Vec::new(),
            inbox: Arc::new(Mutex::new(None)),
            waker: None,
            sync_loaded: false,
        };

        if std::env::var("PASSWD_SYNC_LOAD").is_ok() {
            let password = std::env::var("PASSWD_MASTER_PASSWORD").ok();
            match load_items(&state.vault_path, password.as_deref()) {
                Msg::Loaded { items } => {
                    state.status = format!("已解锁，共 {} 条", items.len());
                    state.items = items;
                }
                Msg::Failed(reason) => state.status = reason,
            }
            state.sync_loaded = true;
        }

        state
    }

    /// 在后台线程打开 vault、解锁、读取条目；完成后写 inbox 并唤醒 UI。
    fn start_load(&mut self) {
        if self.sync_loaded {
            return;
        }
        let Some(waker) = self.waker.clone() else {
            return;
        };
        let path = self.vault_path.clone();
        let inbox = Arc::clone(&self.inbox);
        let password = std::env::var("PASSWD_MASTER_PASSWORD").ok();
        let _ = rune::task::spawn("passwd-load-items", move || {
            let msg = load_items(&path, password.as_deref());
            if let Ok(mut slot) = inbox.lock() {
                *slot = Some(msg);
            }
            waker();
        });
    }
}

fn load_items(path: &Path, password: Option<&str>) -> Msg {
    let locked = match LockedVault::open(path) {
        Ok(locked) => locked,
        Err(e) => return Msg::Failed(format!("打开密码库失败: {e}")),
    };
    if !locked.is_initialized() {
        return Msg::Failed("密码库未初始化".to_string());
    }
    let Some(password) = password else {
        return Msg::Failed("未提供主密码（环境变量 PASSWD_MASTER_PASSWORD）".to_string());
    };
    let vault = match locked.unlock_with_password(password) {
        Ok(vault) => vault,
        Err(_) => return Msg::Failed("主密码错误".to_string()),
    };
    match vault.list_items() {
        Ok(items) => Msg::Loaded { items },
        Err(e) => Msg::Failed(format!("读取条目失败: {e}")),
    }
}

/// 启动时调用一次：拿到 waker 并发起首次后台加载。
fn setup(s: &mut State, waker: Waker) {
    s.waker = Some(waker);
    s.start_load();
}

/// 每帧开头调用：把后台结果落地到 state。返回 true 表示界面需要重画。
fn poll(s: &mut State, _t: f64, _tx: &mut Tx) -> bool {
    let Ok(mut slot) = s.inbox.lock() else {
        return false;
    };
    let Some(msg) = slot.take() else {
        return false;
    };
    match msg {
        Msg::Loaded { items } => {
            s.status = format!("已解锁，共 {} 条", items.len());
            s.items = items;
        }
        Msg::Failed(reason) => {
            s.status = reason;
            s.items.clear();
        }
    }
    true
}

fn view(s: &State, cx: &mut Cx<State>) -> El {
    let dark = cx.system_dark();
    let t = tok::theme(dark);
    let k = Kit::neutral(dark);

    let path_line = s.vault_path.display().to_string();
    let path_field = Field::new()
        .label("vault 路径")
        .control(text(path_line.as_str()).color(t.text))
        .build(&k);

    let reload = Button::new("重新读取")
        .on_press(|s: &mut State| {
            s.status = "正在读取…".to_string();
            s.start_load();
        })
        .build(&k);

    let mut list = col().key("items").gap(4.0);
    for item in &s.items {
        let sub = item.username.clone().unwrap_or_else(|| "—".to_string());
        list = list.child(
            row()
                .key(format!("item-{}", item.id))
                .h(40.0)
                .px(12.0)
                .gap(12.0)
                .center_y()
                .radius(radius::SM)
                .fill(t.card)
                .child(text(item.title.as_str()).font(type_::BODY).color(t.text).grow(1.0))
                .child(text(sub.as_str()).font(type_::LABEL).color(t.text_secondary)),
        );
    }

    let body = col()
        .w_full()
        .h_full()
        .padding(24.0)
        .gap(12.0)
        .fill(t.bg)
        .child(text("Passwd · Rune 脚手架").font(type_::TITLE).color(t.text))
        .child(text(s.status.as_str()).color(t.text))
        .child(path_field)
        .child(reload)
        // 条目多时滚动；shrink + min_h(0) 让它在外层 flex 列里正确收缩。
        .child(list.scroll(ScrollSpec::default()).shrink().min_h(0.0));

    // rune-kit 的浮层（Dialog/Menu/Select/Toast…）要挂在 root 上才不会被裁剪；
    // 现在没有浮层，传空列表。
    root(body, Vec::<El>::new())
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

    let spec = AppSpec::<State> {
        setup: Some(setup),
        poll: Some(poll),
        ..AppSpec::new("Passwd", (960.0, 640.0), State::new, view)
    };
    rune::run(spec);
}
