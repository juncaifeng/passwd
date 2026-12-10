//! Passwd 桌面端 —— Rune 版脚手架（C1 托盘/生命周期 + C2 vault.db 监视）。
//!
//! 目标：在不改动现有 Tauri 桌面端（apps/desktop）的前提下，验证
//! Rune（GPU 渲染的 Rust UI 框架）+ rune-kit 组件库 + passwd-core
//! 能一起编译、链接、headless 渲染，并跑通「输入主密码 → 后台解锁 → 条目列表」。
//!
//! - 窗口模式：rune::App::new(spec).keep_running().on_close_request(..).run()，
//!   配系统托盘（显示 / 锁定 / 退出），关闭按钮隐藏窗口而不是退出进程。
//! - --native-messaging：与现有 Tauri 版一致，走 passwd_core::native_messaging
//!   的 stdio 消息循环，不创建窗口，供浏览器扩展（apps/extension）连接。
//!
//! 约束（Rune 的硬要求）：帧循环里不做文件 I/O，也不阻塞 UI 线程。所以
//! 打开/解锁/读取全部在后台线程做，结果经 Arc<Mutex<Option<Msg>>> 交给 poll；
//! 事件处理器只改内存状态。解锁后的 Vault（含主密钥）留在
//! Arc<Mutex<Option<Vault>>> 里，后续刷新不必再解锁；锁定时置 None，
//! Vault 随之 drop（主密钥销毁）。
//!
//! PASSWD_SYNC_LOAD=1（仅 CI headless 冒烟用）：在 init 里同步解锁并加载。
//! 原因：--snap 是单帧快照（固定虚拟时钟），后台线程 + waker + poll 可能赶不上。
//!
//! PASSWD_HEADLESS=1（仅 CI）：走 rune::run，不建托盘、不 keep_running。
//! headless runner 没有桌面和托盘宿主，--snap 也只跑一帧。

#![forbid(unsafe_code)]

mod nm;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use passwd_core::native_messaging::{self, NmState};
use passwd_core::storage::item_repo::ItemSummary;
use passwd_core::vault::{LockedVault, Vault};
use rune::tok::{self, type_, Theme};
use rune::{
    App, AppSpec, CloseResponse, Cx, El, ScrollSpec, TextEdit, Tray, TrayEvent, TrayIcon,
    TrayItem, TraySpec, Tx, col, el, row, text,
};
use rune_kit::{Button, Kit, TextInput, root};

/// 等价于 rune_core::Waker：后台线程把数据放好后调用它唤醒 UI。
type Waker = Arc<dyn Fn() + Send + Sync>;

/// 后台线程 → UI 的消息。
enum Msg {
    Loaded { items: Vec<ItemSummary> },
    Failed(String),
    /// Native Messaging host 注册结果（成功路径或失败原因）。
    Nm(String),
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
            external_change: Arc::new(AtomicBool::new(false)),
            ext_id_edit: TextEdit::new(""),
            nm_status: String::new(),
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
                Msg::Nm(text) => state.nm_status = text,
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

    /// 注册 Native Messaging host：写 .bat + JSON + Windows 注册表。
    /// 全是 I/O，放后台线程；结果经 inbox 回来，不占用解锁的 busy 状态。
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

/// vault.db 及其 WAL/SHM 的最新修改时间（WAL 模式下写入可能先落到 -wal）。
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
/// 用 std::thread 而不是 rune::task::serve：serve 是 channel 驱动的常驻服务，
/// 这里需要的是定时轮询；后台线程不做 UI 工作，不违反 Rune 的帧循环约束。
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

    // 别的进程改了 vault.db：已解锁就重新读取。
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
        Msg::Nm(text) => s.nm_status = text,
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

    // ===== 左侧边栏（200pt，原生桌面比例）=====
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
        );

    // ===== 主区：顶部栏 + 列表 + 底部 NM 注册 =====
    let toolbar = row()
        .h(52.0)
        .px(16.0)
        .gap(12.0)
        .center_y()
        .fill(t.card)
        .child(text("全部条目").font(type_::BODY).color(t.text).grow(1.0))
        .child(text(s.status.as_str()).font(type_::LABEL).color(t.text_secondary));

    let mut list = col().key("items").gap(6.0).padding(16.0);
    if s.items.is_empty() {
        list = list.child(
            col()
                .w_full()
                .padding(40.0)
                .center()
                .gap(8.0)
                .child(text("暂无条目").font(type_::BODY).color(t.text_secondary))
                .child(
                    text("用 devtool 或后续编辑器添加")
                        .font(type_::LABEL)
                        .color(t.text_secondary),
                ),
        );
    }
    for item in &s.items {
        let sub = item
            .username
            .clone()
            .or_else(|| item.url.clone())
            .unwrap_or_else(|| "—".to_string());
        list = list.child(
            row()
                .key(format!("item-{}", item.id))
                .h(56.0)
                .px(12.0)
                .gap(12.0)
                .center_y()
                .radius(8.0)
                .fill(t.card)
                // 分类色块占位（后续换成 favicon）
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
    }

    let nm = row()
        .padding(10.0)
        .gap(8.0)
        .center_y()
        .fill(t.card)
        .child(
            TextInput::new(&s.ext_id_edit)
                .placeholder("扩展 ID（多个用逗号分隔）")
                .on_edit(|s: &mut State| &mut s.ext_id_edit)
                .build(&k),
        )
        .child(
            Button::new("注册 NM Host")
                .on_press(|s: &mut State| s.register_nm_host())
                .build(&k),
        )
        .child(
            text(s.nm_status.as_str())
                .font(type_::LABEL)
                .color(t.text_secondary),
        );

    let content = col()
        .w_full()
        .h_full()
        .child(toolbar)
        .child(list.scroll(ScrollSpec::default()).shrink().min_h(0.0))
        .child(nm);

    // 侧边栏与主区之间的 hairline 分割。
    row()
        .w_full()
        .h_full()
        .fill(t.bg)
        .child(side)
        .child(el().w(1.0).h_full().fill(t.control_off))
        .child(content)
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

/// 侧边栏的一行（原生列表项：30pt 高、6pt 圆角）。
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

/// 托盘图标：16×16 纯色方块（paswd 的品牌蓝 #3b82f6）。
/// 后续可换成 TrayIcon::from_png 加载真正的图标资源。
fn tray_icon() -> TrayIcon {
    let (w, h) = (16u32, 16u32);
    let mut pixels = Vec::with_capacity((w * h * 4) as usize);
    for _ in 0..(w * h) {
        pixels.extend_from_slice(&[0x3b, 0x82, 0xf6, 0xff]);
    }
    TrayIcon::rgba(w, h, pixels)
}

/// 关闭按钮：配合 keep_running() 隐藏窗口而不是退出进程（关闭到托盘）。
/// 现有 Tauri 版的 close_behavior（ask/tray/exit）后续再对齐。
fn on_close_request(_s: &mut State, _tx: &mut Tx) -> CloseResponse {
    CloseResponse::Close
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

    // CI headless：无桌面/托盘宿主，--snap 只跑一帧。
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
                // activate 要的是 String（激活令牌）；没有令牌时传空串。
                TrayEvent::Activate { token } => handle.activate(token.unwrap_or_default()),
                TrayEvent::Menu(id) => match id.as_str() {
                    "show" => handle.activate(String::new()),
                    "lock" => handle.update(|s: &mut State, _tx: &mut Tx| s.lock()),
                    "quit" => handle.quit(),
                    _ => {}
                },
                // TrayEvent 是 #[non_exhaustive]，外部 crate 的 match 必须留兜底分支。
                _ => {}
            }
        },
    );
    // 托盘创建失败（无托盘宿主等）不应阻止应用启动；Drop 时图标自动移除。
    let _tray = tray.ok();

    app.run();
}
