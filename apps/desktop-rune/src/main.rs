//! Passwd 桌面端 —— Rune 版（功能脚手架 + 原生风格 UI）。
//!
//! 目标：在不改动现有 Tauri 桌面端（apps/desktop）的前提下，验证
//! Rune（GPU 渲染的 Rust UI 框架）+ rune-kit 组件库 + passwd-core
//! 能一起编译、链接、headless 渲染，并跑通解锁、条目列表、详情、右键菜单。
//!
//! - 窗口模式：rune::App::new(spec).keep_running().on_close_request(..).run()，
//!   配系统托盘（显示 / 锁定 / 退出），关闭按钮隐藏窗口而不是退出进程。
//! - --native-messaging：与现有 Tauri 版一致，走 passwd_core::native_messaging
//!   的 stdio 消息循环，不创建窗口，供浏览器扩展（apps/extension）连接。
//!
//! 约束（Rune 的硬要求）：帧循环里不做文件 I/O，也不阻塞 UI 线程。所以
//! 打开/解锁/读取/删除全部在后台线程做，结果经 Arc<Mutex<Option<Msg>>> 交给 poll；
//! 事件处理器只改内存状态。解锁后的 Vault（含主密钥）留在
//! Arc<Mutex<Option<Vault>>> 里，后续刷新/详情不必再解锁；锁定时置 None。
//!
//! PASSWD_SYNC_LOAD=1（仅 CI headless 冒烟用）：在 init 里同步解锁并加载。
//! PASSWD_HEADLESS=1（仅 CI）：走 rune::run，不建托盘、不 keep_running。

#![forbid(unsafe_code)]

mod nm;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use passwd_core::native_messaging::{self, NmState};
use passwd_core::storage::item_repo::{Item, ItemSummary};
use passwd_core::vault::{LockedVault, Vault};
use rune::tok::{self, type_, Theme};
use rune::{
    App, AppSpec, CloseResponse, Cx, El, PointerPress, ScrollSpec, TextEdit, Tray, TrayEvent,
    TrayIcon, TrayItem, TraySpec, Tx, col, el, row, text,
};
use rune_kit::{Button, Kit, MenuItem, TextInput, context_menu, root};

/// 等价于 rune_core::Waker：后台线程把数据放好后调用它唤醒 UI。
type Waker = Arc<dyn Fn() + Send + Sync>;

/// 后台线程 → UI 的消息。
enum Msg {
    Loaded { items: Vec<ItemSummary> },
    Failed(String),
    /// 只更新状态文本，不动列表（详情/删除失败用）。
    Error(String),
    /// Native Messaging host 注册结果。
    Nm(String),
    /// 选中条目的解密详情。
    Detail(Item),
    /// 条目已删除（id）。
    Deleted(String),
}

/// 已解锁的 Vault 的共享槽：后台线程写入，锁定时清空。
type VaultSlot = Arc<Mutex<Option<Vault>>>;

/// 与 apps/desktop/src-tauri/src/main.rs 相同的 vault 路径解析顺序：
/// PASSWD_DATA_DIR → 系统数据目录 → 仓库内 .data。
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
    /// 主密码输入框的编辑模型（TextEdit::text 是公开字段）。
    password_edit: TextEdit,
    vault: VaultSlot,
    /// 后台线程写、poll 读。
    inbox: Arc<Mutex<Option<Msg>>>,
    waker: Option<Waker>,
    /// 监视线程置位：vault.db 被别的进程（NM host 等）改过。
    external_change: Arc<AtomicBool>,
    /// 浏览器扩展 ID 输入框（Native Messaging host 注册用）。
    ext_id_edit: TextEdit,
    /// Native Messaging host 注册结果。
    nm_status: String,
    /// 当前选中的条目 id。
    selected: Option<String>,
    /// 选中条目的解密详情。
    detail: Option<Item>,
    /// 右键菜单：目标条目 id 与弹出点。
    menu_item: Option<String>,
    menu_point: Option<PointerPress>,
}

impl State {
    fn new() -> Self {
        let vault_path = resolve_vault_path();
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
            external_change: Arc::new(AtomicBool::new(false)),
            ext_id_edit: TextEdit::new(""),
            nm_status: String::new(),
            selected: None,
            detail: None,
            menu_item: None,
            menu_point: None,
        };

        if std::env::var("PASSWD_SYNC_LOAD").is_ok() {
            // CI headless 冒烟：同步解锁（密码来自 PASSWD_MASTER_PASSWORD）。
            let password = std::env::var("PASSWD_MASTER_PASSWORD").unwrap_or_default();
            match unlock_and_load(&state.vault_path, &password, &state.vault) {
                Msg::Loaded { items } => {
                    state.status = format!("已解锁，共 {} 条", items.len());
                    state.items = items;
                    state.unlocked = true;
                    // CI 冒烟：自动选中第一条，让截图能看到详情面板。
                    if std::env::var("PASSWD_SELECT_FIRST").is_ok() {
                        if let Some(first) = state.items.first() {
                            let id = first.id.clone();
                            state.selected = Some(id.clone());
                            let detail = load_detail(&state.vault, &id);
                            if let Msg::Detail(item) = detail {
                                state.detail = Some(item);
                            }
                        }
                    }
                }
                Msg::Failed(reason) | Msg::Error(reason) => state.status = reason,
                Msg::Nm(text) => state.nm_status = text,
                Msg::Detail(_) | Msg::Deleted(_) => {}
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

    /// 已解锁时重新读取条目（复用后台持有的 Vault）。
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
        self.selected = None;
        self.detail = None;
        self.menu_item = None;
        self.menu_point = None;
        self.status = "已锁定，请输入主密码解锁".to_string();
    }

    /// 选中条目：后台解密详情（password/notes 是加密列）。
    fn select(&mut self, id: String) {
        self.selected = Some(id.clone());
        self.detail = None;
        self.close_menu();
        let Some(waker) = self.waker.clone() else {
            return;
        };
        let vault = Arc::clone(&self.vault);
        let inbox = Arc::clone(&self.inbox);
        let _ = rune::task::spawn("passwd-detail", move || {
            let msg = load_detail(&vault, &id);
            if let Ok(mut slot) = inbox.lock() {
                *slot = Some(msg);
            }
            waker();
        });
    }

    /// 删除条目：后台执行。
    fn delete(&mut self, id: String) {
        self.close_menu();
        let Some(waker) = self.waker.clone() else {
            return;
        };
        let vault = Arc::clone(&self.vault);
        let inbox = Arc::clone(&self.inbox);
        let _ = rune::task::spawn("passwd-delete", move || {
            let msg = remove_item(&vault, &id);
            if let Ok(mut slot) = inbox.lock() {
                *slot = Some(msg);
            }
            waker();
        });
    }

    fn close_menu(&mut self) {
        self.menu_item = None;
        self.menu_point = None;
    }

    /// 注册 Native Messaging host：写 .bat + JSON + Windows 注册表。
    fn register_nm_host(&mut self) {
        let ids: Vec<String> = self
            .ext_id_edit
            .text
            .split(',')
            .map(|id| id.trim().to_string())
            .filter(|id| !id.is_empty())
            .collect();
        if ids.is_empty() {
            self.nm_status = "请先填写扩展 ID".to_string();
            return;
        }
        let Some(waker) = self.waker.clone() else {
            return;
        };
        let data_dir = self
            .vault_path
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| PathBuf::from("."));
        let inbox = Arc::clone(&self.inbox);
        let _ = rune::task::spawn("passwd-nm-register", move || {
            let msg = match std::env::current_exe() {
                Ok(exe) => match nm::register(&data_dir, &exe, &ids, true, true) {
                    Ok(json) => Msg::Nm(format!("已注册：{}", json.display())),
                    Err(e) => Msg::Nm(format!("注册失败：{e}")),
                },
                Err(e) => Msg::Nm(format!("无法获取 EXE 路径：{e}")),
            };
            if let Ok(mut slot) = inbox.lock() {
                *slot = Some(msg);
            }
            waker();
        });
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
        return Msg::Error("密码库忙".to_string());
    };
    let Some(vault) = guard.as_ref() else {
        return Msg::Error("尚未解锁".to_string());
    };
    match vault.list_items() {
        Ok(items) => Msg::Loaded { items },
        Err(e) => Msg::Error(format!("读取条目失败: {e}")),
    }
}

/// 后台：读一条条目的解密详情。
fn load_detail(vault_slot: &VaultSlot, id: &str) -> Msg {
    let Ok(guard) = vault_slot.lock() else {
        return Msg::Error("密码库忙".to_string());
    };
    let Some(vault) = guard.as_ref() else {
        return Msg::Error("尚未解锁".to_string());
    };
    match vault.get_item(id) {
        Ok(Some(item)) => Msg::Detail(item),
        Ok(None) => Msg::Error("条目不存在".to_string()),
        Err(e) => Msg::Error(format!("读取详情失败: {e}")),
    }
}

/// 后台：删除条目。
fn remove_item(vault_slot: &VaultSlot, id: &str) -> Msg {
    let Ok(guard) = vault_slot.lock() else {
        return Msg::Error("密码库忙".to_string());
    };
    let Some(vault) = guard.as_ref() else {
        return Msg::Error("尚未解锁".to_string());
    };
    match vault.delete_item(id) {
        Ok(()) => Msg::Deleted(id.to_string()),
        Err(e) => Msg::Error(format!("删除失败: {e}")),
    }
}

/// vault.db 及其 WAL/SHM 的最新修改时间。
fn vault_mtime(path: &Path) -> Option<std::time::SystemTime> {
    let mut latest = std::fs::metadata(path).and_then(|m| m.modified()).ok()?;
    for suffix in ["db-wal", "db-shm"] {
        if let Ok(meta) = std::fs::metadata(path.with_extension(suffix)) {
            if let Ok(time) = meta.modified() {
                if time > latest {
                    latest = time;
                }
            }
        }
    }
    Some(latest)
}

/// 专用线程轮询 vault.db 的 mtime（对齐 Tauri 版的 2 秒轮询）。
fn spawn_vault_watcher(path: PathBuf, flag: Arc<AtomicBool>, waker: Waker) {
    let spawned = std::thread::Builder::new()
        .name("passwd-vault-watch".to_string())
        .spawn(move || {
            let mut last = vault_mtime(&path);
            loop {
                std::thread::sleep(Duration::from_secs(2));
                let current = vault_mtime(&path);
                if current != last {
                    last = current;
                    flag.store(true, Ordering::SeqCst);
                    waker();
                }
            }
        });
    if let Err(e) = spawned {
        eprintln!("vault watcher not started: {e}");
    }
}

/// 启动时调用一次：保存 waker，并启动 vault.db 监视线程。
fn setup(s: &mut State, waker: Waker) {
    spawn_vault_watcher(
        s.vault_path.clone(),
        Arc::clone(&s.external_change),
        waker.clone(),
    );
    s.waker = Some(waker);
}

/// 每帧开头调用：把后台结果落地到 state。返回 true 表示界面需要重画。
fn poll(s: &mut State, _t: f64, _tx: &mut Tx) -> bool {
    let mut changed = false;

    if s.external_change.swap(false, Ordering::SeqCst) && s.unlocked && !s.busy {
        s.refresh();
        changed = true;
    }

    let Ok(mut slot) = s.inbox.lock() else {
        return changed;
    };
    let Some(msg) = slot.take() else {
        return changed;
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
        Msg::Error(reason) => s.status = reason,
        Msg::Nm(text) => s.nm_status = text,
        Msg::Detail(item) => s.detail = Some(item),
        Msg::Deleted(id) => {
            s.items.retain(|item| item.id != id);
            if s.selected.as_deref() == Some(id.as_str()) {
                s.selected = None;
                s.detail = None;
            }
            s.status = format!("已删除，共 {} 条", s.items.len());
        }
    }
    true
}

fn view(s: &State, cx: &mut Cx<State>) -> El {
    let dark = cx.system_dark();
    let t = tok::theme(dark);
    let k = Kit::neutral(dark);

    if !s.unlocked {
        return root(unlock_screen(s, t, &k), Vec::<El>::new());
    }

    // ===== 左侧边栏（200pt）=====
    let mut side = col()
        .w(200.0)
        .h_full()
        .padding(12.0)
        .gap(4.0)
        .fill(t.card)
        .child(
            row()
                .h(40.0)
                .gap(8.0)
                .center_y()
                .child(el().size(22.0, 22.0).radius(6.0).fill(tok::accent(0, dark)))
                .child(text("Passwd").font(type_::BODY).color(t.text)),
        )
        .child(text("分类").font(type_::LABEL).color(t.text_secondary));
    for label in ["全部条目", "登录", "API Token", "安全笔记"] {
        side = side.child(side_row(label, label == "全部条目", t));
    }
    side = side
        .child(el().w_full().h(1.0).fill(t.control_off))
        .child(
            row()
                .gap(8.0)
                .child(Button::new("锁定").on_press(|s: &mut State| s.lock()).build(&k))
                .child(Button::new("重读").on_press(|s: &mut State| s.refresh()).build(&k)),
        )
        .child(el().w_full().h(1.0).fill(t.control_off))
        .child(
            TextInput::new(&s.ext_id_edit)
                .width(Some(176.0))
                .placeholder("扩展 ID")
                .on_edit(|s: &mut State| &mut s.ext_id_edit)
                .build(&k),
        )
        .child(
            Button::new("注册 NM Host")
                .on_press(|s: &mut State| s.register_nm_host())
                .build(&k),
        );
    if !s.nm_status.is_empty() {
        side = side.child(
            text(s.nm_status.as_str())
                .font(type_::LABEL)
                .color(t.text_secondary),
        );
    }

    // ===== 中栏：列表（300pt）=====
    let toolbar = row()
        .h(52.0)
        .px(16.0)
        .gap(12.0)
        .center_y()
        .fill(t.card)
        .child(text("全部条目").font(type_::BODY).color(t.text).grow(1.0))
        .child(text(s.status.as_str()).font(type_::LABEL).color(t.text_secondary));

    let mut list = col().key("items").gap(6.0).padding(12.0);
    if s.items.is_empty() {
        list = list.child(
            col()
                .w_full()
                .padding(40.0)
                .center()
                .child(text("暂无条目").font(type_::BODY).color(t.text_secondary)),
        );
    }
    for item in &s.items {
        let box_id = item.id.clone();
        let press_id = item.id.clone();
        let menu_id = item.id.clone();
        let sub = item
            .username
            .clone()
            .or_else(|| item.url.clone())
            .unwrap_or_else(|| "—".to_string());
        let active = s.selected.as_deref() == Some(item.id.as_str());
        list = list.child(
            row()
                .key(format!("item-{}", item.id))
                .h(56.0)
                .px(12.0)
                .gap(12.0)
                .center_y()
                .radius(8.0)
                .fill(if active { t.control_off } else { t.card })
                .on_press(move |s: &mut State| s.select(press_id.clone()))
                .on_secondary_press(move |s: &mut State, p: PointerPress, _tx: &mut Tx| {
                    s.menu_item = Some(menu_id.clone());
                    s.menu_point = Some(p);
                })
                .child(el().size(34.0, 34.0).radius(9.0).fill(tok::accent(0, dark)))
                .child(
                    col()
                        .grow(1.0)
                        .gap(2.0)
                        .child(text(item.title.as_str()).font(type_::BODY).color(t.text))
                        .child(text(sub.as_str()).font(type_::LABEL).color(t.text_secondary)),
                )
                .child(
                    text(item.category_id.as_deref().unwrap_or("login"))
                        .font(type_::LABEL)
                        .color(t.text_secondary),
                ),
        );
        let _ = box_id;
    }

    let list_pane = col()
        .w(300.0)
        .h_full()
        .child(toolbar)
        .child(list.scroll(ScrollSpec::default()).grow(1.0).min_h(0.0));

    // ===== 右栏：详情 =====
    let detail = match &s.detail {
        Some(item) => {
            let username = item.username.clone().unwrap_or_else(|| "—".to_string());
            let url = item.url.clone().unwrap_or_default();
            let password = if item.password.is_some() { "••••••••" } else { "—" };
            let notes = item.notes.clone().unwrap_or_else(|| "—".to_string());
            col()
                .grow(1.0)
                .h_full()
                .padding(20.0)
                .gap(10.0)
                .fill(t.card)
                .child(text(item.title.as_str()).font(type_::TITLE).color(t.text))
                .child(text(username.as_str()).font(type_::LABEL).color(t.text_secondary))
                .child(text(url.as_str()).font(type_::LABEL).color(t.text_secondary))
                .child(el().w_full().h(1.0).fill(t.control_off))
                .child(text("密码").font(type_::LABEL).color(t.text_secondary))
                .child(text(password).font(type_::BODY).color(t.text))
                .child(text("备注").font(type_::LABEL).color(t.text_secondary))
                .child(text(notes.as_str()).font(type_::LABEL).color(t.text))
        }
        None => col()
            .grow(1.0)
            .h_full()
            .center()
            .fill(t.card)
            .child(
                text("选择左侧条目查看详情")
                    .font(type_::LABEL)
                    .color(t.text_secondary),
            ),
    };

    let body = row()
        .w_full()
        .h_full()
        .fill(t.bg)
        .child(side)
        .child(el().w(1.0).h_full().fill(t.control_off))
        .child(list_pane)
        .child(el().w(1.0).h_full().fill(t.control_off))
        .child(detail);

    // 右键菜单：有目标条目时构建。
    let mut layer = Vec::<El>::new();
    if let (Some(id), Some(point)) = (s.menu_item.clone(), s.menu_point) {
        let detail_id = id.clone();
        let delete_id = id.clone();
        let _ = context_menu("item-menu", el(), Some(point))
            .item(
                MenuItem::new("查看详情")
                    .on_select(move |s: &mut State| s.select(detail_id.clone())),
            )
            .separator()
            .item(
                MenuItem::new("删除")
                    .danger(true)
                    .on_select(move |s: &mut State| s.delete(delete_id.clone())),
            )
            .on_close(|s: &mut State| s.close_menu())
            .build(&k, &mut layer);
    }

    root(body, layer)
}

/// 登录页：居中卡片（参考 desktop-unlock 设计稿）。
fn unlock_screen(s: &State, t: Theme, k: &Kit) -> El {
    let mut card = col()
        .w(380.0)
        .padding(32.0)
        .gap(14.0)
        .radius(12.0)
        .fill(t.card)
        .child(
            col()
                .center()
                .gap(8.0)
                .child(el().size(52.0, 52.0).radius(13.0).fill(tok::accent(0, false)))
                .child(text("Passwd").font(type_::TITLE).color(t.text))
                .child(
                    text("本地优先的密码管理器")
                        .font(type_::LABEL)
                        .color(t.text_secondary),
                ),
        )
        .child(
            TextInput::new(&s.password_edit)
                .secure()
                .placeholder("主密码")
                .on_edit(|s: &mut State| &mut s.password_edit)
                .on_submit(|s: &mut State, _tx: &mut Tx| s.submit_password())
                .build(k),
        )
        .child(
            Button::new(if s.busy { "解锁中…" } else { "解锁" })
                .on_press(|s: &mut State| s.submit_password())
                .build(k),
        );
    if !s.status.is_empty() {
        card = card.child(
            text(s.status.as_str())
                .font(type_::LABEL)
                .color(t.text_secondary),
        );
    }
    col().w_full().h_full().center().fill(t.bg).child(card)
}

/// 侧边栏的一行。
fn side_row(label: &str, active: bool, t: Theme) -> El {
    row()
        .h(30.0)
        .px(8.0)
        .gap(8.0)
        .center_y()
        .radius(6.0)
        .fill(if active { t.control_off } else { t.card })
        .child(text(label).font(type_::LABEL).color(t.text))
}

/// 托盘图标：16×16 纯色方块。
fn tray_icon() -> TrayIcon {
    let (w, h) = (16u32, 16u32);
    let mut pixels = Vec::with_capacity((w * h * 4) as usize);
    for _ in 0..(w * h) {
        pixels.extend_from_slice(&[0x3b, 0x82, 0xf6, 0xff]);
    }
    TrayIcon::rgba(w, h, pixels)
}

/// 关闭按钮：配合 keep_running() 隐藏窗口而不是退出进程（关闭到托盘）。
fn on_close_request(_s: &mut State, _tx: &mut Tx) -> CloseResponse {
    CloseResponse::Close
}

fn main() {
    let args: Vec<String> = std::env::args().collect();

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

    if std::env::var("PASSWD_HEADLESS").is_ok() {
        rune::run(spec);
        return;
    }

    let app = App::new(spec)
        .keep_running()
        .on_close_request(on_close_request);
    let handle = app.handle();

    let tray = Tray::new(
        TraySpec::new("com.passwd.app", "Passwd", tray_icon())
            .tooltip("Passwd 密码管理")
            .menu(vec![
                TrayItem::action("show", "显示主窗口"),
                TrayItem::action("lock", "锁定密码库"),
                TrayItem::Separator,
                TrayItem::action("quit", "退出 Passwd"),
            ]),
        {
            let handle = handle.clone();
            move |event: TrayEvent| match event {
                TrayEvent::Activate { token } => handle.activate(token.unwrap_or_default()),
                TrayEvent::Menu(id) => match id.as_str() {
                    "show" => handle.activate(String::new()),
                    "lock" => handle.update(|s: &mut State, _tx: &mut Tx| s.lock()),
                    "quit" => handle.quit(),
                    _ => {}
                },
                _ => {}
            }
        },
    );
    let _tray = tray.ok();

    app.run();
}
