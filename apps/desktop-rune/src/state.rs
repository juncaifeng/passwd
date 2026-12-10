//! 应用状态、后台任务与业务操作。
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use passwd_core::security::{self, SecurityAuditReport};
use passwd_core::storage::category_repo::Category;
use passwd_core::storage::custom_type_repo::CustomTypeWithCount;
use passwd_core::storage::item_repo::{Item, ItemSummary};
use passwd_core::storage::totp_repo::{TotpEntry, TotpEntrySummary};
use passwd_core::sync::cloud::gitee::GiteeConfig;
use passwd_core::sync::cloud::webdav::JianguoConfig;
use passwd_core::sync::cloud::{self, SyncProviderConfig};
use passwd_core::vault::{self, LockedVault, Vault};
use rune::{PointerPress, TextEdit};

/// 当前页面。
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Page {
    List,
    Totp,
    Audit,
    Settings,
    Types,
    Restore,
}

/// 后台线程 → UI 的消息。
pub enum Msg {
    Loaded {
        items: Vec<ItemSummary>,
        categories: Vec<Category>,
        tags: Vec<String>,
    },
    Failed(String),
    Error(String),
    Nm(String),
    Detail(Item),
    Deleted(String),
    Mnemonic(String),
    Totp(Vec<TotpEntrySummary>),
    TotpCodes(Vec<(String, String)>),
    Audit(Box<SecurityAuditReport>),
    Types(Vec<CustomTypeWithCount>),
    Synced(String),
    Restored(String),
}

/// 已解锁的 Vault 的共享槽。
pub type VaultSlot = Arc<Mutex<Option<Vault>>>;

/// 条目编辑器状态（None = 未打开）。
pub struct EditorState {
    pub id: Option<String>,
    pub title: TextEdit,
    pub url: TextEdit,
    pub username: TextEdit,
    pub password: TextEdit,
    pub notes: TextEdit,
    pub tags: TextEdit,
    pub category_id: Option<String>,
}

impl EditorState {
    pub fn new() -> Self {
        Self {
            id: None,
            title: TextEdit::new(""),
            url: TextEdit::new(""),
            username: TextEdit::new(""),
            password: TextEdit::new(""),
            notes: TextEdit::new(""),
            tags: TextEdit::new(""),
            category_id: None,
        }
    }

    pub fn from_item(item: &Item) -> Self {
        Self {
            id: Some(item.id.clone()),
            title: TextEdit::new(item.title.clone()),
            url: TextEdit::new(item.url.clone().unwrap_or_default()),
            username: TextEdit::new(item.username.clone().unwrap_or_default()),
            password: TextEdit::new(item.password.clone().unwrap_or_default()),
            notes: TextEdit::new(item.notes.clone().unwrap_or_default()),
            tags: TextEdit::new(item.tags.clone().unwrap_or_default().join(", ")),
            category_id: item.category_id.clone(),
        }
    }

    fn text(edit: &TextEdit) -> String {
        edit.text.clone()
    }

    fn opt(edit: &TextEdit) -> Option<String> {
        let v = edit.text.trim().to_string();
        if v.is_empty() {
            None
        } else {
            Some(v)
        }
    }

    /// 构造（新建）或更新（编辑）用的 Item。
    pub fn to_item(&self) -> Item {
        let tags: Vec<String> = self
            .tags
            .text
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        Item {
            id: self.id.clone().unwrap_or_default(),
            title: Self::text(&self.title).trim().to_string(),
            url: Self::opt(&self.url),
            username: Self::opt(&self.username),
            password: Self::opt(&self.password),
            notes: Self::opt(&self.notes),
            totp_secret: None,
            custom_fields: None,
            category_id: self.category_id.clone().or_else(|| Some("login".to_string())),
            type_id: None,
            folder_id: None,
            tags: if tags.is_empty() { None } else { Some(tags) },
            icon: None,
            favorite: false,
            created_at: 0,
            updated_at: 0,
        }
    }
}

/// TOTP 新增表单。
pub struct TotpForm {
    pub issuer: TextEdit,
    pub account: TextEdit,
    pub secret: TextEdit,
    pub digits: TextEdit,
    pub period: TextEdit,
}

impl TotpForm {
    pub fn new() -> Self {
        Self {
            issuer: TextEdit::new(""),
            account: TextEdit::new(""),
            secret: TextEdit::new(""),
            digits: TextEdit::new("6"),
            period: TextEdit::new("30"),
        }
    }
}

/// 同步/恢复表单（0=坚果云，1=Gitee）。
pub struct SyncForm {
    pub provider: usize,
    pub a: TextEdit,
    pub b: TextEdit,
    pub c: TextEdit,
    pub d: TextEdit,
}

impl SyncForm {
    pub fn new() -> Self {
        Self {
            provider: 0,
            a: TextEdit::new(""),
            b: TextEdit::new(""),
            c: TextEdit::new(""),
            d: TextEdit::new(""),
        }
    }

    pub fn config(&self) -> SyncProviderConfig {
        if self.provider == 0 {
            SyncProviderConfig::Jianguo(JianguoConfig {
                username: self.a.text.trim().to_string(),
                password: self.b.text.clone(),
                base_dir: {
                    let v = self.c.text.trim();
                    if v.is_empty() { "passwd-sync".to_string() } else { v.to_string() }
                },
            })
        } else {
            SyncProviderConfig::Gitee(GiteeConfig {
                access_token: self.a.text.trim().to_string(),
                owner: self.b.text.trim().to_string(),
                repo: self.c.text.trim().to_string(),
                branch: {
                    let v = self.d.text.trim();
                    if v.is_empty() { "main".to_string() } else { v.to_string() }
                },
                sub_dir: "passwd-sync".to_string(),
            })
        }
    }
}

pub struct State {
    pub vault_path: PathBuf,
    pub status: String,
    pub items: Vec<ItemSummary>,
    pub categories: Vec<Category>,
    pub tags: Vec<String>,
    pub unlocked: bool,
    pub initialized: bool,
    pub busy: bool,
    pub page: Page,
    pub vault: VaultSlot,
    pub inbox: Arc<Mutex<Option<Msg>>>,
    pub waker: Option<Arc<dyn Fn() + Send + Sync>>,
    pub external_change: Arc<AtomicBool>,
    // 解锁
    pub password_edit: TextEdit,
    pub mnemonic_edit: TextEdit,
    pub use_mnemonic: bool,
    // 初始化
    pub setup_password_edit: TextEdit,
    pub setup_confirm_edit: TextEdit,
    pub new_mnemonic: Option<String>,
    // 列表
    pub search_edit: TextEdit,
    pub category_filter: Option<String>,
    pub tag_filter: Option<String>,
    // 详情/编辑器
    pub selected: Option<String>,
    pub detail: Option<Item>,
    pub editor: Option<EditorState>,
    // TOTP
    pub totp: Vec<TotpEntrySummary>,
    pub totp_codes: Vec<(String, String)>,
    pub totp_form: Option<TotpForm>,
    // 审计
    pub audit: Option<SecurityAuditReport>,
    // 类型
    pub types: Vec<CustomTypeWithCount>,
    // 设置
    pub old_pw: TextEdit,
    pub new_pw: TextEdit,
    pub sync_form: SyncForm,
    pub protection: bool,
    // NM host
    pub ext_id_edit: TextEdit,
    pub nm_status: String,
    // 右键菜单：目标条目 id 与弹出点
    pub menu_item: Option<String>,
    pub menu_point: Option<PointerPress>,
}

impl State {
    pub fn new() -> Self {
        let vault_path = resolve_vault_path();
        let initialized = LockedVault::open(&vault_path)
            .map(|v| v.is_initialized())
            .unwrap_or(false);
        let mut s = Self {
            vault_path,
            status: if initialized {
                "请输入主密码解锁".to_string()
            } else {
                "创建你的密码库".to_string()
            },
            items: Vec::new(),
            categories: Vec::new(),
            tags: Vec::new(),
            unlocked: false,
            initialized,
            busy: false,
            page: Page::List,
            vault: Arc::new(Mutex::new(None)),
            inbox: Arc::new(Mutex::new(None)),
            waker: None,
            external_change: Arc::new(AtomicBool::new(false)),
            password_edit: TextEdit::new(""),
            mnemonic_edit: TextEdit::new(""),
            use_mnemonic: false,
            setup_password_edit: TextEdit::new(""),
            setup_confirm_edit: TextEdit::new(""),
            new_mnemonic: None,
            search_edit: TextEdit::new(""),
            category_filter: None,
            tag_filter: None,
            selected: None,
            detail: None,
            editor: None,
            totp: Vec::new(),
            totp_codes: Vec::new(),
            totp_form: None,
            audit: None,
            types: Vec::new(),
            old_pw: TextEdit::new(""),
            new_pw: TextEdit::new(""),
            sync_form: SyncForm::new(),
            protection: true,
            ext_id_edit: TextEdit::new(""),
            nm_status: String::new(),
            menu_item: None,
            menu_point: None,
        };

        if std::env::var("PASSWD_SYNC_LOAD").is_ok() {
            let password = std::env::var("PASSWD_MASTER_PASSWORD").unwrap_or_default();
            if let Msg::Loaded { items, categories, tags } = load_all(&s.vault_path, &password, &s.vault) {
                s.status = format!("已解锁，共 {} 条", items.len());
                s.items = items;
                s.categories = categories;
                s.tags = tags;
                s.unlocked = true;
                if std::env::var("PASSWD_SELECT_FIRST").is_ok() {
                    if let Some(first) = s.items.first() {
                        let id = first.id.clone();
                        s.selected = Some(id.clone());
                        if let Ok(guard) = s.vault.lock() {
                            if let Some(v) = guard.as_ref() {
                                if let Ok(Some(item)) = v.get_item(&id) {
                                    s.detail = Some(item);
                                }
                            }
                        }
                    }
                }
            }
        }
        s
    }

    fn spawn<F: FnOnce() -> Msg + Send + 'static>(&self, name: &str, f: F) {
        let Some(waker) = self.waker.clone() else { return };
        let inbox = Arc::clone(&self.inbox);
        let _ = rune::task::spawn(name, move || {
            let msg = f();
            if let Ok(mut slot) = inbox.lock() {
                *slot = Some(msg);
            }
            waker();
        });
    }

    // ===== 初始化 / 解锁 =====
    pub fn create_vault(&mut self) {
        let pw = self.setup_password_edit.text.clone();
        let confirm = self.setup_confirm_edit.text.clone();
        if pw.len() < 8 {
            self.status = "主密码至少 8 位".to_string();
            return;
        }
        if pw != confirm {
            self.status = "两次输入的主密码不一致".to_string();
            return;
        }
        match vault::create_vault(&self.vault_path, &pw) {
            Ok(created) => {
                self.new_mnemonic = Some(created.mnemonic.clone());
                match created.vault.list_items() {
                    Ok(items) => {
                        self.items = items;
                        self.unlocked = true;
                        if let Ok(mut slot) = self.vault.lock() {
                            *slot = Some(created.vault);
                        }
                        self.load_meta();
                        self.status = "密码库已创建，请抄下恢复助记词".to_string();
                    }
                    Err(e) => self.status = format!("初始化失败: {e}"),
                }
            }
            Err(e) => self.status = format!("创建失败: {e}"),
        }
    }

    pub fn unlock(&mut self) {
        if self.busy {
            return;
        }
        let password = self.password_edit.text.clone();
        let mnemonic = self.mnemonic_edit.text.clone();
        let by_mnemonic = self.use_mnemonic;
        self.password_edit.replace_text("");
        self.mnemonic_edit.replace_text("");
        if (by_mnemonic && mnemonic.trim().is_empty()) || (!by_mnemonic && password.is_empty()) {
            self.status = "请输入凭据".to_string();
            return;
        }
        self.busy = true;
        self.status = "正在解锁…".to_string();
        let path = self.vault_path.clone();
        let vault = Arc::clone(&self.vault);
        self.spawn("passwd-unlock", move || {
            let locked = match LockedVault::open(&path) {
                Ok(v) => v,
                Err(e) => return Msg::Failed(format!("打开密码库失败: {e}")),
            };
            let unlocked = if by_mnemonic {
                locked.unlock_with_mnemonic(&mnemonic)
            } else {
                locked.unlock_with_password(&password)
            };
            let v = match unlocked {
                Ok(v) => v,
                Err(_) => return Msg::Failed("凭据错误".to_string()),
            };
            let items = match v.list_items() {
                Ok(i) => i,
                Err(e) => return Msg::Failed(format!("读取条目失败: {e}")),
            };
            let categories = v.list_categories().unwrap_or_default();
            let tags = collect_tags(&items);
            if let Ok(mut slot) = vault.lock() {
                *slot = Some(v);
            }
            Msg::Loaded { items, categories, tags }
        });
    }

    /// 解锁后加载分类/标签（同步，数据小）。
    fn load_meta(&mut self) {
        if let Ok(guard) = self.vault.lock() {
            if let Some(v) = guard.as_ref() {
                self.categories = v.list_categories().unwrap_or_default();
            }
        }
        self.tags = collect_tags(&self.items);
    }

    pub fn refresh(&mut self) {
        if self.busy {
            return;
        }
        self.busy = true;
        self.status = "正在读取…".to_string();
        let vault = Arc::clone(&self.vault);
        self.spawn("passwd-refresh", move || {
            let Ok(guard) = vault.lock() else { return Msg::Error("密码库忙".into()) };
            let Some(v) = guard.as_ref() else { return Msg::Error("尚未解锁".into()) };
            match v.list_items() {
                Ok(items) => Msg::Loaded {
                    tags: collect_tags(&items),
                    categories: v.list_categories().unwrap_or_default(),
                    items,
                },
                Err(e) => Msg::Error(format!("读取条目失败: {e}")),
            }
        });
    }

    pub fn lock(&mut self) {
        if let Ok(mut slot) = self.vault.lock() {
            *slot = None;
        }
        self.items.clear();
        self.categories.clear();
        self.tags.clear();
        self.unlocked = false;
        self.busy = false;
        self.selected = None;
        self.detail = None;
        self.editor = None;
        self.page = Page::List;
        self.status = "已锁定，请输入主密码解锁".to_string();
    }

    // ===== 条目 =====
    pub fn select(&mut self, id: String) {
        self.selected = Some(id.clone());
        self.detail = None;
        let vault = Arc::clone(&self.vault);
        self.spawn("passwd-detail", move || {
            let Ok(guard) = vault.lock() else { return Msg::Error("密码库忙".into()) };
            let Some(v) = guard.as_ref() else { return Msg::Error("尚未解锁".into()) };
            match v.get_item(&id) {
                Ok(Some(item)) => Msg::Detail(item),
                Ok(None) => Msg::Error("条目不存在".into()),
                Err(e) => Msg::Error(format!("读取详情失败: {e}")),
            }
        });
    }

    pub fn start_new_item(&mut self) {
        self.editor = Some(EditorState::new());
    }

    pub fn edit_selected(&mut self) {
        if let Some(item) = &self.detail {
            self.editor = Some(EditorState::from_item(item));
        }
    }

    pub fn save_editor(&mut self) {
        let Some(editor) = self.editor.take() else { return };
        let item = editor.to_item();
        if item.title.trim().is_empty() {
            self.status = "标题不能为空".to_string();
            self.editor = Some(editor);
            return;
        }
        let is_new = editor.id.is_none();
        let vault = Arc::clone(&self.vault);
        self.spawn("passwd-save", move || {
            let Ok(guard) = vault.lock() else { return Msg::Error("密码库忙".into()) };
            let Some(v) = guard.as_ref() else { return Msg::Error("尚未解锁".into()) };
            let result = if is_new { v.add_item(item) } else { v.update_item(item).map(|_| String::new()) };
            match result {
                Ok(_) => match v.list_items() {
                    Ok(items) => Msg::Loaded {
                        tags: collect_tags(&items),
                        categories: v.list_categories().unwrap_or_default(),
                        items,
                    },
                    Err(e) => Msg::Error(format!("保存后读取失败: {e}")),
                },
                Err(e) => Msg::Error(format!("保存失败: {e}")),
            }
        });
    }

    pub fn delete_item(&mut self, id: String) {
        let vault = Arc::clone(&self.vault);
        self.spawn("passwd-delete", move || {
            let Ok(guard) = vault.lock() else { return Msg::Error("密码库忙".into()) };
            let Some(v) = guard.as_ref() else { return Msg::Error("尚未解锁".into()) };
            match v.delete_item(&id) {
                Ok(()) => Msg::Deleted(id),
                Err(e) => Msg::Error(format!("删除失败: {e}")),
            }
        });
    }

    // ===== TOTP =====
    pub fn load_totp(&mut self) {
        let vault = Arc::clone(&self.vault);
        self.spawn("passwd-totp", move || {
            let Ok(guard) = vault.lock() else { return Msg::Error("密码库忙".into()) };
            let Some(v) = guard.as_ref() else { return Msg::Error("尚未解锁".into()) };
            match v.list_totp() {
                Ok(entries) => {
                    let mut codes = Vec::new();
                    for e in &entries {
                        if let Ok(c) = v.generate_totp_code(&e.id) {
                            codes.push((e.id.clone(), c.code));
                        }
                    }
                    Msg::Totp(entries)
                }
                Err(e) => Msg::Error(format!("读取 TOTP 失败: {e}")),
            }
        });
        self.refresh_totp_codes();
    }

    pub fn refresh_totp_codes(&mut self) {
        let vault = Arc::clone(&self.vault);
        self.spawn("passwd-totp-codes", move || {
            let Ok(guard) = vault.lock() else { return Msg::Error("密码库忙".into()) };
            let Some(v) = guard.as_ref() else { return Msg::Error("尚未解锁".into()) };
            let mut codes = Vec::new();
            if let Ok(entries) = v.list_totp() {
                for e in entries {
                    if let Ok(c) = v.generate_totp_code(&e.id) {
                        codes.push((e.id.clone(), c.code));
                    }
                }
            }
            Msg::TotpCodes(codes)
        });
    }

    pub fn add_totp(&mut self) {
        let Some(form) = self.totp_form.take() else { return };
        let entry = TotpEntry {
            id: String::new(),
            issuer: form.issuer.text.trim().to_string(),
            account: form.account.text.trim().to_string(),
            secret: form.secret.text.trim().to_string(),
            algorithm: passwd_core::crypto::totp::TotpAlgorithm::Sha1,
            digits: form.digits.text.trim().parse().unwrap_or(6),
            period: form.period.text.trim().parse().unwrap_or(30),
            icon_color: None,
            icon_initial: None,
            favorite: false,
            created_at: 0,
            updated_at: 0,
            last_used_at: None,
            last_used_url: None,
        };
        let vault = Arc::clone(&self.vault);
        self.spawn("passwd-totp-add", move || {
            let Ok(guard) = vault.lock() else { return Msg::Error("密码库忙".into()) };
            let Some(v) = guard.as_ref() else { return Msg::Error("尚未解锁".into()) };
            if let Err(e) = v.add_totp(entry) {
                return Msg::Error(format!("添加失败: {e}"));
            }
            match v.list_totp() {
                Ok(entries) => Msg::Totp(entries),
                Err(e) => Msg::Error(format!("读取失败: {e}")),
            }
        });
    }

    pub fn delete_totp(&mut self, id: String) {
        let vault = Arc::clone(&self.vault);
        self.spawn("passwd-totp-del", move || {
            let Ok(guard) = vault.lock() else { return Msg::Error("密码库忙".into()) };
            let Some(v) = guard.as_ref() else { return Msg::Error("尚未解锁".into()) };
            if let Err(e) = v.delete_totp(&id) {
                return Msg::Error(format!("删除失败: {e}"));
            }
            match v.list_totp() {
                Ok(entries) => Msg::Totp(entries),
                Err(e) => Msg::Error(format!("读取失败: {e}")),
            }
        });
    }

    // ===== 审计 / 类型 =====
    pub fn load_audit(&mut self) {
        let vault = Arc::clone(&self.vault);
        self.spawn("passwd-audit", move || {
            let Ok(guard) = vault.lock() else { return Msg::Error("密码库忙".into()) };
            let Some(v) = guard.as_ref() else { return Msg::Error("尚未解锁".into()) };
            match v.security_audit() {
                Ok(report) => Msg::Audit(Box::new(report)),
                Err(e) => Msg::Error(format!("审计失败: {e}")),
            }
        });
    }

    pub fn load_types(&mut self) {
        let vault = Arc::clone(&self.vault);
        self.spawn("passwd-types", move || {
            let Ok(guard) = vault.lock() else { return Msg::Error("密码库忙".into()) };
            let Some(v) = guard.as_ref() else { return Msg::Error("尚未解锁".into()) };
            match v.list_custom_types_with_counts() {
                Ok(types) => Msg::Types(types),
                Err(e) => Msg::Error(format!("读取类型失败: {e}")),
            }
        });
    }

    pub fn delete_type(&mut self, id: String) {
        let vault = Arc::clone(&self.vault);
        self.spawn("passwd-type-del", move || {
            let Ok(guard) = vault.lock() else { return Msg::Error("密码库忙".into()) };
            let Some(v) = guard.as_ref() else { return Msg::Error("尚未解锁".into()) };
            if let Err(e) = v.delete_custom_type(&id) {
                return Msg::Error(format!("删除类型失败: {e}"));
            }
            match v.list_custom_types_with_counts() {
                Ok(types) => Msg::Types(types),
                Err(e) => Msg::Error(format!("读取失败: {e}")),
            }
        });
    }

    // ===== 设置 =====
    pub fn change_password(&mut self) {
        let old = self.old_pw.text.clone();
        let new = self.new_pw.text.clone();
        if new.len() < 8 {
            self.status = "新主密码至少 8 位".to_string();
            return;
        }
        let vault = Arc::clone(&self.vault);
        self.spawn("passwd-chpw", move || {
            let Ok(mut guard) = vault.lock() else { return Msg::Error("密码库忙".into()) };
            let Some(v) = guard.as_mut() else { return Msg::Error("尚未解锁".into()) };
            match v.change_master_password(&old, &new) {
                Ok(()) => Msg::Error("主密码已修改".to_string()),
                Err(e) => Msg::Error(format!("修改失败: {e}")),
            }
        });
    }

    pub fn set_protection(&mut self, enabled: bool) {
        self.protection = enabled;
        let path = self.vault_path.clone();
        let flag = if enabled { "1" } else { "0" };
        let mirror = path.with_extension("protection.json");
        let _ = std::fs::write(&mirror, flag);
        if let Ok(guard) = self.vault.lock() {
            if let Some(v) = guard.as_ref() {
                let _ = security::set_device_meta(v.conn(), "brute_force_protection", flag);
            }
        }
    }

    pub fn sync_run(&mut self) {
        let config = self.sync_form.config();
        let vault = Arc::clone(&self.vault);
        self.spawn("passwd-sync", move || {
            let storage = match cloud::create_storage(&config) {
                Ok(s) => s,
                Err(e) => return Msg::Error(format!("配置错误: {e}")),
            };
            let Ok(guard) = vault.lock() else { return Msg::Error("密码库忙".into()) };
            let Some(v) = guard.as_ref() else { return Msg::Error("尚未解锁".into()) };
            match v.sync_with_cloud(storage.as_ref()) {
                Ok(stats) => Msg::Synced(format!(
                    "同步完成：上传 {} / 下载 {} / 应用 {}",
                    stats.uploaded, stats.downloaded, stats.applied
                )),
                Err(e) => Msg::Error(format!("同步失败: {e}")),
            }
        });
    }

    pub fn test_sync(&mut self) {
        let config = self.sync_form.config();
        self.spawn("passwd-sync-test", move || match cloud::create_storage(&config) {
            Ok(s) => match s.test_connection() {
                Ok(()) => Msg::Error("连接成功".to_string()),
                Err(e) => Msg::Error(format!("连接失败: {e}")),
            },
            Err(e) => Msg::Error(format!("配置错误: {e}")),
        });
    }

    pub fn restore(&mut self) {
        let password = self.password_edit.text.clone();
        let config = self.sync_form.config();
        let path = self.vault_path.clone();
        self.spawn("passwd-restore", move || {
            let storage = match cloud::create_storage(&config) {
                Ok(s) => s,
                Err(e) => return Msg::Error(format!("配置错误: {e}")),
            };
            match Vault::restore_from_cloud(&path, &password, storage.as_ref()) {
                Ok(v) => {
                    let n = v.list_items().map(|i| i.len()).unwrap_or(0);
                    Msg::Restored(format!("已从云端恢复 {n} 条"))
                }
                Err(e) => Msg::Error(format!("恢复失败: {e}")),
            }
        });
    }

    pub fn reset_vault(&mut self) {
        if let Ok(mut slot) = self.vault.lock() {
            *slot = None;
        }
        let p = self.vault_path.clone();
        for f in [
            p.clone(),
            p.with_extension("db-shm"),
            p.with_extension("db-wal"),
            p.with_extension("db.lockout.json"),
            p.with_extension("db.protection.json"),
        ] {
            let _ = std::fs::remove_file(f);
        }
        self.items.clear();
        self.categories.clear();
        self.tags.clear();
        self.unlocked = false;
        self.initialized = false;
        self.selected = None;
        self.detail = None;
        self.status = "密码库已重置".to_string();
    }

    // ===== NM host =====
    pub fn register_nm_host(&mut self) {
        let ids: Vec<String> = self
            .ext_id_edit
            .text
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if ids.is_empty() {
            self.nm_status = "请先填写扩展 ID".to_string();
            return;
        }
        let data_dir = self
            .vault_path
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| PathBuf::from("."));
        self.spawn("passwd-nm", move || {
            match std::env::current_exe() {
                Ok(exe) => match crate::nm::register(&data_dir, &exe, &ids, true, true) {
                    Ok(json) => Msg::Nm(format!("已注册：{}", json.display())),
                    Err(e) => Msg::Nm(format!("注册失败：{e}")),
                },
                Err(e) => Msg::Nm(format!("无法获取 EXE 路径：{e}")),
            }
        });
    }

    pub fn close_menu(&mut self) {
        // 菜单状态由页面层管理；这里保留方法占位。
    }
}

fn collect_tags(items: &[ItemSummary]) -> Vec<String> {
    let mut tags: Vec<String> = items.iter().flat_map(|i| i.tags.clone()).collect();
    tags.sort();
    tags.dedup();
    tags
}

pub fn resolve_vault_path() -> PathBuf {
    if let Ok(dir) = std::env::var("PASSWD_DATA_DIR") {
        return PathBuf::from(dir).join("vault.db");
    }
    match dirs::data_dir() {
        Some(d) => d.join("passwd").join("vault.db"),
        None => PathBuf::from(".data").join("vault.db"),
    }
}

fn load_all(path: &Path, password: &str, vault_slot: &VaultSlot) -> Msg {
    let locked = match LockedVault::open(path) {
        Ok(v) => v,
        Err(e) => return Msg::Failed(format!("打开密码库失败: {e}")),
    };
    let v = match locked.unlock_with_password(password) {
        Ok(v) => v,
        Err(_) => return Msg::Failed("主密码错误".to_string()),
    };
    let items = match v.list_items() {
        Ok(i) => i,
        Err(e) => return Msg::Failed(format!("读取条目失败: {e}")),
    };
    let categories = v.list_categories().unwrap_or_default();
    let tags = collect_tags(&items);
    if let Ok(mut slot) = vault_slot.lock() {
        *slot = Some(v);
    }
    Msg::Loaded { items, categories, tags }
}

/// vault.db 及其 WAL/SHM 的 mtime。
pub fn vault_mtime(path: &Path) -> Option<std::time::SystemTime> {
    let mut latest = std::fs::metadata(path).and_then(|m| m.modified()).ok()?;
    for suffix in ["db-wal", "db-shm"] {
        if let Ok(meta) = std::fs::metadata(path.with_extension(suffix)) {
            if let Ok(t) = meta.modified() {
                if t > latest {
                    latest = t;
                }
            }
        }
    }
    Some(latest)
}

/// 专用线程轮询 vault.db（外部进程写入后刷新）。
pub fn spawn_vault_watcher(
    path: PathBuf,
    flag: Arc<AtomicBool>,
    waker: Arc<dyn Fn() + Send + Sync>,
) {
    let _ = std::thread::Builder::new()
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
}

/// 应用 Msg 到 State（每帧 poll 调用）。
pub fn apply_msg(s: &mut State, msg: Msg) -> bool {
    s.busy = false;
    match msg {
        Msg::Loaded { items, categories, tags } => {
            s.status = format!("已解锁，共 {} 条", items.len());
            s.items = items;
            s.categories = categories;
            s.tags = tags;
            s.unlocked = true;
            if let Some(sel) = s.selected.clone() {
                if !s.items.iter().any(|i| i.id == sel) {
                    s.selected = None;
                    s.detail = None;
                }
            }
        }
        Msg::Failed(reason) => {
            s.status = reason;
            s.items.clear();
        }
        Msg::Error(reason) => s.status = reason,
        Msg::Nm(text) => s.nm_status = text,
        Msg::Detail(item) => s.detail = Some(item),
        Msg::Deleted(id) => {
            s.items.retain(|i| i.id != id);
            if s.selected.as_deref() == Some(id.as_str()) {
                s.selected = None;
                s.detail = None;
            }
            s.status = format!("已删除，共 {} 条", s.items.len());
        }
        Msg::Mnemonic(m) => s.new_mnemonic = Some(m),
        Msg::Totp(entries) => s.totp = entries,
        Msg::TotpCodes(codes) => s.totp_codes = codes,
        Msg::Audit(report) => s.audit = Some(*report),
        Msg::Types(types) => s.types = types,
        Msg::Synced(text) | Msg::Restored(text) => s.status = text,
    }
    true
}
