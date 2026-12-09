//! Passwd 桌面端 —— Rune 版脚手架（B3：输入框解锁 + 后台持有 Vault）。
//!
//! 目标：在不改动现有 Tauri 桌面端（`apps/desktop`）的前提下，验证
//! Rune（GPU 渲染的 Rust UI 框架）+ `rune-kit` 组件库 + `passwd-core`
//! 能一起编译、链接、headless 渲染，并跑通「输入主密码 → 后台解锁 → 条目列表」。
//!
//! - 窗口模式：`rune::run(AppSpec{ setup, poll, .. })`。
//! - `--native-messaging`：与现有 Tauri 版一致，走 `passwd_core::native_messaging`
//!   的 stdio 消息循环，不创建窗口，供浏览器扩展（apps/extension）连接。
//!
//! 约束（Rune 的硬要求）：帧循环里不做文件 I/O，也不阻塞 UI 线程。所以
//! 打开/解锁/读取全部在 `rune::task::spawn` 的后台线程做，结果经
//! `Arc<Mutex<Option<Msg>>>` 交给 `poll`；事件处理器只改内存状态。
//! 解锁后的 `Vault`（含主密钥）留在后台可访问的 `Arc<Mutex<Option<Vault>>>` 里，
//! 后续刷新不必再解锁；锁定时置 None，Vault 随之 drop（主密钥销毁）。
//!
//! `PASSWD_SYNC_LOAD=1`（仅 CI headless 冒烟用）：在 `init` 里同步解锁并加载。
//! 原因：`--snap` 是单帧快照（固定虚拟时钟），后台线程 + waker + poll 可能
//! 赶不上。init 不在帧循环里，同步 I/O 是允许的。

#![forbid(unsafe_code)]

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use passwd_core::native_messaging::{self, NmState};
use passwd_core::storage::item_repo::ItemSummary;
use passwd_core::vault::{LockedVault, Vault};
use rune::tok::{self, radius, type_};
use rune::{AppSpec, Cx, El, ScrollSpec, TextEdit, Tx, col, row, text};
use rune_kit::{Button, Field, Kit, TextInput, root};

/// 等价于 `rune_core::Waker`：后台线程把数据放好后调用它唤醒 UI。
type Waker = Arc<dyn Fn() + Send + Sync>;

/// 后台线程 → UI 的消息。
enum Msg {
    Loaded { items: Vec<ItemSummary> },
    Failed(String),
}

/// 已解锁的 Vault 的共享槽：后台线程写入，锁定时清空。
type VaultSlot = Arc<Mutex<Option<Vault>>>;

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
    unlocked: bool,
    busy: bool,
    /// 主密码输入框的编辑模型（`TextEdit::text` 是公开字段）。
    password_edit: TextEdit,
    vault: VaultSlot,
    /// 后台线程写、`poll` 读。
    inbox: Arc<Mutex<Option<Msg>>>,
    waker: Option<Waker>,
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
                "请输入主密码解锁".to_string()
            } else {
                "密码库未初始化".to_string()
            },
            items: Vec::new(),
            unlocked: false,
            busy: false,
            password_edit: TextEdit::new(""),
            vault: Arc::new(Mutex::new(None)),
            inbox: Arc::new(Mutex::new(None)),
            waker: None,
        };

        if std::env::var("PASSWD_SYNC_LOAD").is_ok() {
            // CI headless 冒烟：同步解锁（密码来自 PASSWD_MASTER_PASSWORD）。
            let password = std::env::var("PASSWD_MASTER_PASSWORD").unwrap_or_default();
            match unlock_and_load(&state.vault_path, &password, &state.vault) {
                Msg::Loaded { items } => {
                    state.status = format!("已解锁，共 {} 条", items.len());
                    state.items = items;
                    state.unlocked = true;
                }
                Msg::Failed(reason) => state.status = reason,
            }
        }

        state
    }

    /// 取输入框里的主密码，交给后台线程解锁；提交后立刻抹掉输入框内容。
    fn submit_password(&mut self) {
        if self.busy {
            return;
        }
        let password = self.password_edit.text.clone();
        // replace_text 会 wipe 旧分配，避免旧密码留在输入框的缓冲区里。
        self.password_edit.replace_text("");
        if password.is_empty() {
            self.status = "请输入主密码".to_string();
            return;
        }
        let Some(waker) = self.waker.clone() else {
            return;
        };
        self.busy = true;
        self.status = "正在解锁…".to_string();
        let path = self.vault_path.clone();
        let vault = Arc::clone(&self.vault);
        let inbox = Arc::clone(&self.inbox);
        let _ = rune::task::spawn("passwd-unlock", move || {
            let msg = unlock_and_load(&path, &password, &vault);
            if let Ok(mut slot) = inbox.lock() {
                *slot = Some(msg);
            }
            waker();
        });
    }

    /// 已解锁时重新读取条目（复用后台持有的 Vault，不再需要密码）。
    fn refresh(&mut self) {
        if self.busy {
            return;
        }
        let Some(waker) = self.waker.clone() else {
            return;
        };
        self.busy = true;
        self.status = "正在读取…".to_string();
        let vault = Arc::clone(&self.vault);
        let inbox = Arc::clone(&self.inbox);
        let _ = rune::task::spawn("passwd-refresh", move || {
            let msg = reload(&vault);
            if let Ok(mut slot) = inbox.lock() {
                *slot = Some(msg);
            }
            waker();
        });
    }

    /// 锁定：丢弃 Vault（主密钥随结构体销毁），清空列表。
    fn lock(&mut self) {
        if let Ok(mut slot) = self.vault.lock() {
            *slot = None;
        }
        self.items.clear();
        self.unlocked = false;
        self.busy = false;
        self.status = "已锁定，请输入主密码解锁".to_string();
    }
}

/// 后台：打开 → 解锁 → 读条目 → 把 Vault 存进共享槽。
fn unlock_and_load(path: &Path, password: &str, vault_slot: &VaultSlot) -> Msg {
    let locked = match LockedVault::open(path) {
        Ok(locked) => locked,
        Err(e) => return Msg::Failed(format!("打开密码库失败: {e}")),
    };
    if !locked.is_initialized() {
        return Msg::Failed("密码库未初始化".to_string());
    }
    let vault = match locked.unlock_with_password(password) {
        Ok(vault) => vault,
        Err(_) => return Msg::Failed("主密码错误".to_string()),
    };
    let items = match vault.list_items() {
        Ok(items) => items,
        Err(e) => return Msg::Failed(format!("读取条目失败: {e}")),
    };
    if let Ok(mut slot) = vault_slot.lock() {
        *slot = Some(vault);
    }
    Msg::Loaded { items }
}

/// 后台：用已解锁的 Vault 重新读条目。
fn reload(vault_slot: &VaultSlot) -> Msg {
    let Ok(guard) = vault_slot.lock() else {
        return Msg::Failed("密码库忙".to_string());
    };
    let Some(vault) = guard.as_ref() else {
        return Msg::Failed("尚未解锁".to_string());
    };
    match vault.list_items() {
        Ok(items) => Msg::Loaded { items },
        Err(e) => Msg::Failed(format!("读取条目失败: {e}")),
    }
}

/// 启动时调用一次：只保存 waker，等用户解锁后再发起后台任务。
fn setup(s: &mut State, waker: Waker) {
    s.waker = Some(waker);
}

/// 每帧开头调用：把后台结果落地到 state。返回 true 表示界面需要重画。
fn poll(s: &mut State, _t: f64, _tx: &mut Tx) -> bool {
    let Ok(mut slot) = s.inbox.lock() else {
        return false;
    };
    let Some(msg) = slot.take() else {
        return false;
    };
    s.busy = false;
    match msg {
        Msg::Loaded { items } => {
            s.status = format!("已解锁，共 {} 条", items.len());
            s.items = items;
            s.unlocked = true;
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

    let mut body = col()
        .w_full()
        .h_full()
        .padding(24.0)
        .gap(12.0)
        .fill(t.bg)
        .child(text("Passwd · Rune 脚手架").font(type_::TITLE).color(t.text))
        .child(text(s.status.as_str()).color(t.text))
        .child(path_field);

    if s.unlocked {
        let refresh = Button::new(if s.busy { "读取中…" } else { "重新读取" })
            .on_press(|s: &mut State| s.refresh())
            .build(&k);
        let lock = Button::new("锁定")
            .on_press(|s: &mut State| s.lock())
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

        body = body
            .child(row().gap(8.0).child(refresh).child(lock))
            // 条目多时滚动；shrink + min_h(0) 让它在外层 flex 列里正确收缩。
            .child(list.scroll(ScrollSpec::default()).shrink().min_h(0.0));
    } else {
        let input = TextInput::new(&s.password_edit)
            .secure()
            .placeholder("主密码")
            .on_edit(|s: &mut State| &mut s.password_edit)
            .on_submit(|s: &mut State, _tx: &mut Tx| s.submit_password())
            .build(&k);
        let unlock = Button::new(if s.busy { "解锁中…" } else { "解锁" })
            .on_press(|s: &mut State| s.submit_password())
            .build(&k);

        body = body.child(input).child(unlock);
    }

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
