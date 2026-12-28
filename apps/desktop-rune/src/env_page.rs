//! 环境变量页：项目（Project）→ 环境（Environment）→ 变量（KV）。
//!
//! 数据实体在 `passwd-core::storage::env_repo`：
//! - 每个值用主密钥单独加密落库；
//! - 本版本为设备本地数据，不参与云同步；
//! - 默认把密钥类变量打码，复制走 30 秒自动清空剪贴板；
//! - 「打开 PowerShell」只把变量注入新子进程，不写系统环境变量。

use rune::tok::{self, type_, Theme};
use rune::{El, ScrollSpec, Tx, col, el, row, text};
use rune_kit::{Button, ButtonSize, ButtonVariant, Checkbox, Field, Kit, TextArea, TextInput};

use passwd_core::storage::env_repo::ShellKind;

use crate::pages::page_frame;
use crate::state::State;

// ===== 状态操作 =====

impl State {
    pub fn env_refresh(&mut self) {
        let projects = match self
            .vault
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|v| v.list_env_projects()))
        {
            Some(Ok(p)) => p,
            Some(Err(e)) => {
                self.status = format!("读取环境项目失败: {e}");
                return;
            }
            None => return,
        };
        if !projects
            .iter()
            .any(|p| Some(&p.id) == self.env.selected_project.as_ref())
        {
            self.env.selected_project = projects.first().map(|p| p.id.clone());
        }
        self.env.projects = projects;
        self.env.confirm_delete_project = None;
        self.env_load_sets();
    }

    pub fn env_load_sets(&mut self) {
        let Some(pid) = self.env.selected_project.clone() else {
            self.env.sets.clear();
            self.env.vars.clear();
            self.env.selected_set = None;
            return;
        };
        let sets = match self
            .vault
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|v| v.list_env_sets(&pid)))
        {
            Some(Ok(s)) => s,
            Some(Err(e)) => {
                self.status = format!("读取环境失败: {e}");
                return;
            }
            None => return,
        };
        if !sets
            .iter()
            .any(|s| Some(&s.id) == self.env.selected_set.as_ref())
        {
            self.env.selected_set = sets.first().map(|s| s.id.clone());
        }
        self.env.sets = sets;
        self.env_load_vars();
    }

    pub fn env_load_vars(&mut self) {
        let Some(sid) = self.env.selected_set.clone() else {
            self.env.vars.clear();
            return;
        };
        let vars = match self
            .vault
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|v| v.list_env_vars(&sid)))
        {
            Some(Ok(v)) => v,
            Some(Err(e)) => {
                self.status = format!("读取变量失败: {e}");
                return;
            }
            None => return,
        };
        self.env.vars = vars;
        self.env.copied_env_key = None;
    }

    pub fn env_select_project(&mut self, id: String) {
        if self.env.selected_project.as_deref() == Some(id.as_str()) {
            return;
        }
        self.env.selected_project = Some(id);
        self.env.selected_set = None;
        self.env.confirm_delete_project = None;
        self.env_clear_editor();
        self.env_load_sets();
    }

    pub fn env_select_set(&mut self, id: String) {
        if self.env.selected_set.as_deref() == Some(id.as_str()) {
            return;
        }
        self.env.selected_set = Some(id);
        self.env_clear_editor();
        self.env_load_vars();
    }

    pub fn env_add_project(&mut self) {
        let name = self.env.new_project.text.trim().to_string();
        if name.is_empty() {
            self.status = "请输入项目名称".to_string();
            return;
        }
        let res = self
            .vault
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|v| v.create_env_project(&name, None)));
        match res {
            Some(Ok(p)) => {
                self.env.new_project.replace_text("");
                self.env.selected_project = Some(p.id);
                self.env.selected_set = None;
                self.env_clear_editor();
                self.status = format!("已添加项目「{}」", p.name);
                self.env_refresh();
            }
            Some(Err(e)) => self.status = format!("添加项目失败: {e}"),
            None => {}
        }
    }

    pub fn env_delete_project(&mut self, id: String) {
        if self.env.confirm_delete_project.as_deref() != Some(id.as_str()) {
            self.env.confirm_delete_project = Some(id);
            self.status = "再次点击「确认删除」将删除项目及其全部环境变量".to_string();
            return;
        }
        let res = self
            .vault
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|v| v.delete_env_project(&id)));
        self.env.confirm_delete_project = None;
        match res {
            Some(Ok(())) => {
                self.status = "已删除项目及其环境变量".to_string();
                self.env.selected_project = None;
                self.env.selected_set = None;
                self.env_clear_editor();
                self.env_refresh();
            }
            Some(Err(e)) => self.status = format!("删除项目失败: {e}"),
            None => {}
        }
    }

    pub fn env_clear_editor(&mut self) {
        self.env.editing_id = None;
        self.env.key_edit.replace_text("");
        self.env.value_edit.replace_text("");
        self.env.note_edit.replace_text("");
        self.env.is_secret = true;
    }

    pub fn env_new_var(&mut self) {
        if self.env.selected_set.is_none() {
            self.status = "请先创建环境（如 dev）".to_string();
            return;
        }
        self.env_clear_editor();
    }

    pub fn env_add_set(&mut self) {
        let Some(pid) = self.env.selected_project.clone() else {
            self.status = "请先添加项目".to_string();
            return;
        };
        let name = self.env.new_set.text.trim().to_string();
        if name.is_empty() {
            self.status = "请输入环境名称（如 dev / prod）".to_string();
            return;
        }
        let res = self
            .vault
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|v| v.create_env_set(&pid, &name)));
        match res {
            Some(Ok(set)) => {
                self.env.new_set.replace_text("");
                self.env.selected_set = Some(set.id);
                self.env_clear_editor();
                self.status = format!("已添加环境「{}」", set.name);
                self.env_load_sets();
            }
            Some(Err(e)) => self.status = format!("添加环境失败: {e}"),
            None => {}
        }
    }

    pub fn env_delete_set(&mut self, id: String) {
        let res = self
            .vault
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|v| v.delete_env_set(&id)));
        match res {
            Some(Ok(())) => {
                self.status = "已删除环境及其变量".to_string();
                self.env.selected_set = None;
                self.env_clear_editor();
                self.env_load_sets();
            }
            Some(Err(e)) => self.status = format!("删除环境失败: {e}"),
            None => {}
        }
    }

    pub fn env_edit_var(&mut self, id: String) {
        let Some(var) = self.env.vars.iter().find(|v| v.id == id).cloned() else {
            return;
        };
        self.env.editing_id = Some(var.id);
        self.env.key_edit.replace_text(&var.key);
        self.env.value_edit.replace_text(&var.value);
        self.env
            .note_edit
            .replace_text(var.note.as_deref().unwrap_or(""));
        self.env.is_secret = var.is_secret;
    }

    pub fn env_save_var(&mut self) {
        let Some(sid) = self.env.selected_set.clone() else {
            self.status = "请先创建环境".to_string();
            return;
        };
        let key = self.env.key_edit.text.trim().to_string();
        if key.is_empty() {
            self.status = "变量名不能为空".to_string();
            return;
        }
        let value = self.env.value_edit.text.clone();
        let is_secret = self.env.is_secret;
        let note = self.env.note_edit.text.trim().to_string();
        let note_opt = if note.is_empty() { None } else { Some(note.as_str()) };
        if let Some(id) = self.env.editing_id.clone() {
            let res = self.vault.lock().ok().and_then(|g| {
                g.as_ref()
                    .map(|v| v.update_env_var(&id, &key, &value, is_secret, note_opt))
            });
            match res {
                Some(Ok(var)) => {
                    self.status = format!("已保存 {}", var.key);
                    self.env.editing_id = Some(var.id);
                    self.env_load_vars();
                }
                Some(Err(e)) => self.status = format!("保存失败: {e}"),
                None => {}
            }
        } else {
            let res = self.vault.lock().ok().and_then(|g| {
                g.as_ref()
                    .map(|v| v.set_env_var(&sid, &key, &value, is_secret, note_opt))
            });
            match res {
                Some(Ok(var)) => {
                    self.status = format!("已添加 {}", var.key);
                    self.env_clear_editor();
                    self.env_load_vars();
                }
                Some(Err(e)) => self.status = format!("保存失败: {e}"),
                None => {}
            }
        }
    }

    pub fn env_delete_var(&mut self, id: String) {
        let res = self
            .vault
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|v| v.delete_env_var(&id)));
        match res {
            Some(Ok(())) => {
                if self.env.editing_id.as_deref() == Some(id.as_str()) {
                    self.env_clear_editor();
                }
                self.status = "已删除变量".to_string();
                self.env_load_vars();
            }
            Some(Err(e)) => self.status = format!("删除失败: {e}"),
            None => {}
        }
    }

    pub fn env_toggle_secret(&mut self) {
        self.env.is_secret = !self.env.is_secret;
    }

    pub fn env_toggle_show(&mut self) {
        self.env.show_values = !self.env.show_values;
    }

    pub fn env_import(&mut self) {
        let Some(sid) = self.env.selected_set.clone() else {
            self.status = "请先创建环境".to_string();
            return;
        };
        let text = self.env.import_edit.text.clone();
        if text.trim().is_empty() {
            self.status = "请粘贴 .env 内容".to_string();
            return;
        }
        let res = self.vault.lock().ok().and_then(|g| {
            g.as_ref()
                .map(|v| v.import_env_vars(&sid, &text, true))
        });
        match res {
            Some(Ok(sum)) => {
                self.env.import_edit.replace_text("");
                self.status = format!(
                    "导入完成：新增 {}，更新 {}，跳过 {} 行",
                    sum.added,
                    sum.updated,
                    sum.skipped.len()
                );
                self.env_load_vars();
            }
            Some(Err(e)) => self.status = format!("导入失败: {e}"),
            None => {}
        }
    }

    /// kind: 0 = .env 掩码，1 = .env 明文，2 = PowerShell 片段，3 = Bash 片段
    pub fn env_export_text(&self, kind: u8) -> String {
        let Some(sid) = self.env.selected_set.clone() else {
            return String::new();
        };
        let res = self.vault.lock().ok().and_then(|g| {
            g.as_ref().map(|v| match kind {
                0 => v.export_env_vars(&sid, false),
                1 => v.export_env_vars(&sid, true),
                2 => v.env_shell_snippet(&sid, ShellKind::PowerShell),
                _ => v.env_shell_snippet(&sid, ShellKind::Bash),
            })
        });
        match res {
            Some(Ok(s)) => s,
            Some(Err(e)) => format!("# 导出失败: {e}\n"),
            None => String::new(),
        }
    }

    /// 只注入新开的 PowerShell 子进程，不修改系统环境变量。
    pub fn env_open_terminal(&mut self) {
        let vars = self.env.vars.clone();
        if vars.is_empty() {
            self.status = "当前环境没有变量".to_string();
            return;
        }
        let mut cmd = std::process::Command::new("powershell.exe");
        cmd.arg("-NoExit");
        for v in &vars {
            cmd.env(&v.key, &v.value);
        }
        match cmd.spawn() {
            Ok(_) => {
                self.status = format!(
                    "已在新 PowerShell 窗口加载 {} 个环境变量（仅该窗口有效）",
                    vars.len()
                )
            }
            Err(e) => self.status = format!("打开终端失败: {e}"),
        }
    }
}

// ===== 页面 =====

fn divider(t: Theme) -> El {
    el().w(1.0).h_full().fill(t.control_off)
}

pub fn env_page(s: &State, t: Theme, k: &Kit) -> El {
    let content = row()
        .key("env-page")
        .grow(1.0)
        .h_full()
        .min_h(0.0)
        .child(projects_pane(s, t, k))
        .child(divider(t))
        .child(vars_pane(s, t, k))
        .child(divider(t))
        .child(detail_pane(s, t, k));

    page_frame(s, content, t, k)
}

fn projects_pane(s: &State, t: Theme, k: &Kit) -> El {
    let e = &s.env;
    let mut list = col().w_full().gap(4.0);
    if e.projects.is_empty() {
        list = list.child(
            col()
                .w_full()
                .padding(16.0)
                .child(text("暂无项目").font(type_::LABEL).color(t.text_secondary)),
        );
    }
    for p in &e.projects {
        let id = p.id.clone();
        let active = e.selected_project.as_deref() == Some(p.id.as_str());
        list = list.child(
            row()
                .key(format!("env-project-{}", p.id))
                .h(34.0)
                .px(8.0)
                .gap(6.0)
                .center_y()
                .radius(6.0)
                .fill(if active { t.control_off } else { t.card })
                .hover(t.press)
                .press(t.control_off)
                .cursor(rune::Cursor::Pointer)
                .on_press(move |s: &mut State| s.env_select_project(id.clone()))
                .child(
                    text(p.name.as_str())
                        .font(type_::BODY)
                        .color(t.text)
                        .truncate()
                        .grow(1.0),
                ),
        );
    }

    col()
        .key("env-projects")
        .w(170.0)
        .h_full()
        .min_h(0.0)
        .padding(12.0)
        .gap(8.0)
        .fill(t.card)
        .child(text("环境变量").font(type_::TITLE).color(t.text))
        .child(text("项目").font(type_::LABEL).color(t.text_secondary))
        .child(
            row()
                .gap(6.0)
                .center_y()
                .child(
                    TextInput::new(&e.new_project)
                        .width(Some(78.0))
                        .placeholder("新项目名")
                        .on_edit(|s: &mut State| &mut s.env.new_project)
                        .build(k)
                        .key("env-new-project"),
                )
                .child(
                    Button::new("添加")
                        .size(ButtonSize::Small)
                        .on_press(|s: &mut State| s.env_add_project())
                        .build(k)
                        .key("env-add-project"),
                ),
        )
        .child(list.scroll(ScrollSpec::default()).grow(1.0).min_h(0.0))
}

fn vars_pane(s: &State, t: Theme, k: &Kit) -> El {
    let e = &s.env;
    let project_name = e
        .projects
        .iter()
        .find(|p| Some(&p.id) == e.selected_project.as_ref())
        .map(|p| p.name.clone())
        .unwrap_or_else(|| "未选择项目".to_string());

    let mut sets_row = row().gap(6.0).center_y();
    for set in &e.sets {
        let id = set.id.clone();
        let active = e.selected_set.as_deref() == Some(set.id.as_str());
        let name = if active {
            format!("{} ✓", set.name)
        } else {
            set.name.clone()
        };
        sets_row = sets_row.child(
            Button::new(name)
                .size(ButtonSize::Small)
                .variant(if active {
                    ButtonVariant::Submit
                } else {
                    ButtonVariant::Ghost
                })
                .on_press(move |s: &mut State| s.env_select_set(id.clone()))
                .build(k)
                .key(format!("env-set-{}", set.id)),
        );
    }
    if let Some(sid) = e.selected_set.clone() {
        sets_row = sets_row.child(
            Button::new("删除环境")
                .size(ButtonSize::Small)
                .variant(ButtonVariant::Ghost)
                .on_press(move |s: &mut State| s.env_delete_set(sid.clone()))
                .build(k)
                .key("env-set-delete"),
        );
    }

    let mut vars = col().w_full().gap(4.0);
    if e.selected_set.is_none() {
        vars = vars.child(
            text("先选择或创建一个环境（如 dev）")
                .font(type_::LABEL)
                .color(t.text_secondary),
        );
    } else if e.vars.is_empty() {
        vars = vars.child(
            text("这个环境还没有变量，右侧新增或粘贴 .env")
                .font(type_::LABEL)
                .color(t.text_secondary),
        );
    }
    for v in &e.vars {
        let edit_id = v.id.clone();
        let del_id = v.id.clone();
        let copy_id = v.id.clone();
        let active = e.editing_id.as_deref() == Some(v.id.as_str());
        let shown = if v.is_secret && !e.show_values {
            "•".repeat(v.value.chars().count().clamp(6, 16))
        } else {
            v.value.clone()
        };
        let copy_key = format!("var-{}", v.id);
        let copied = e.copied_env_key.as_deref() == Some(copy_key.as_str());
        vars = vars.child(
            row()
                .key(format!("env-var-{}", v.id))
                .h(46.0)
                .px(8.0)
                .gap(6.0)
                .center_y()
                .radius(6.0)
                .fill(if active { t.control_off } else { t.card })
                .hover(t.press)
                .press(t.control_off)
                .cursor(rune::Cursor::Pointer)
                .on_press(move |s: &mut State| s.env_edit_var(edit_id.clone()))
                .child(
                    col()
                        .w(140.0)
                        .gap(2.0)
                        .child(
                            text(v.key.as_str())
                                .font(type_::LABEL)
                                .color(t.text)
                                .truncate(),
                        )
                        .child(
                            text(shown.as_str())
                                .font(type_::LABEL)
                                .color(t.text_secondary)
                                .truncate(),
                        ),
                )
                .child(
                    text(if v.is_secret { "密钥" } else { "普通" })
                        .font(type_::LABEL)
                        .color(if v.is_secret {
                            tok::accent(0, false)
                        } else {
                            t.text_secondary
                        }),
                )
                .child(
                    Button::new(if copied { "已复制 ✓" } else { "复制" })
                        .size(ButtonSize::Small)
                        .variant(if copied {
                            ButtonVariant::Submit
                        } else {
                            ButtonVariant::Ghost
                        })
                        .on_press_tx(move |s: &mut State, tx: &mut Tx| {
                            let value = s
                                .env
                                .vars
                                .iter()
                                .find(|x| x.id == copy_id)
                                .map(|x| x.value.clone());
                            if let Some(value) = value {
                                tx.copy_secret(value, std::time::Duration::from_secs(30));
                                s.env.copied_env_key = Some(copy_key.clone());
                                s.status = "已复制，30 秒后自动清空剪贴板".to_string();
                            }
                        })
                        .build(k)
                        .key(format!("env-var-copy-{}", v.id)),
                )
                .child(
                    Button::new("×")
                        .size(ButtonSize::Small)
                        .variant(ButtonVariant::Ghost)
                        .on_press(move |s: &mut State| s.env_delete_var(del_id.clone()))
                        .build(k)
                        .key(format!("env-var-del-{}", v.id)),
                ),
        );
    }

    col()
        .key("env-sets")
        .w(330.0)
        .h_full()
        .min_h(0.0)
        .padding(12.0)
        .gap(8.0)
        .fill(t.card)
        .child(
            row()
                .w_full()
                .gap(8.0)
                .center_y()
                .child(
                    text(project_name.as_str())
                        .font(type_::TITLE)
                        .color(t.text)
                        .truncate()
                        .grow(1.0),
                )
                .child(
                    Button::new(if e.show_values {
                        "隐藏值"
                    } else {
                        "显示值"
                    })
                    .size(ButtonSize::Small)
                    .variant(ButtonVariant::Ghost)
                    .on_press(|s: &mut State| s.env_toggle_show())
                    .build(k)
                    .key("env-toggle-values"),
                )
                .child(
                    Button::new("新增变量")
                        .size(ButtonSize::Small)
                        .on_press(|s: &mut State| s.env_new_var())
                        .build(k)
                        .key("env-new-var"),
                ),
        )
        .child(
            row()
                .w_full()
                .gap(6.0)
                .center_y()
                .child(text("环境").font(type_::LABEL).color(t.text_secondary)),
        )
        .child(sets_row)
        .child(
            row()
                .gap(6.0)
                .center_y()
                .child(
                    TextInput::new(&e.new_set)
                        .width(Some(140.0))
                        .placeholder("新环境名（dev/prod）")
                        .on_edit(|s: &mut State| &mut s.env.new_set)
                        .build(k)
                        .key("env-new-set"),
                )
                .child(
                    Button::new("添加环境")
                        .size(ButtonSize::Small)
                        .on_press(|s: &mut State| s.env_add_set())
                        .build(k)
                        .key("env-add-set"),
                ),
        )
        .child(el().w_full().h(1.0).fill(t.control_off))
        .child(
            text("变量").font(type_::LABEL).color(t.text_secondary),
        )
        .child(
            col()
                .key("env-vars")
                .w_full()
                .child(vars)
                .scroll(ScrollSpec::default())
                .grow(1.0)
                .min_h(0.0),
        )
}

fn detail_pane(s: &State, t: Theme, k: &Kit) -> El {
    let e = &s.env;
    let editing = e.editing_id.is_some();
    let project = e
        .projects
        .iter()
        .find(|p| Some(&p.id) == e.selected_project.as_ref())
        .cloned();

    let header = row()
        .w_full()
        .gap(8.0)
        .center_y()
        .child(
            text(if editing {
                "编辑变量"
            } else {
                "新增变量"
            })
            .font(type_::BODY)
            .color(t.text),
        )
        .child(el().grow(1.0));
    let header = if let Some(p) = &project {
        let pid = p.id.clone();
        let confirming = e.confirm_delete_project.as_deref() == Some(p.id.as_str());
        header
            .child(
                Button::new(if confirming {
                    "确认删除项目"
                } else {
                    "删除项目"
                })
                .size(ButtonSize::Small)
                .variant(ButtonVariant::Ghost)
                .on_press(move |s: &mut State| s.env_delete_project(pid.clone()))
                .build(k)
                .key("env-project-delete"),
            )
    } else {
        header
    };

    let mut form = col().w_full().gap(8.0);
    form = form
        .child(
            Field::new()
                .label("变量名 *")
                .control(
                    TextInput::new(&e.key_edit)
                        .width(None)
                        .placeholder("例如 DATABASE_URL")
                        .on_edit(|s: &mut State| &mut s.env.key_edit)
                        .build(k)
                        .key("env-key"),
                )
                .build(k),
        )
        .child(
            Field::new()
                .label("值")
                .control(
                    TextInput::new(&e.value_edit)
                        .width(None)
                        .placeholder("变量值（加密保存）")
                        .on_edit(|s: &mut State| &mut s.env.value_edit)
                        .build(k)
                        .key("env-value"),
                )
                .build(k),
        )
        .child(
            row()
                .w_full()
                .gap(8.0)
                .center_y()
                .child(
                    Checkbox::new(e.is_secret)
                        .label("密钥（默认打码）")
                        .on_toggle(|s: &mut State| s.env_toggle_secret())
                        .build(k)
                        .key("env-secret"),
                )
                .child(el().grow(1.0))
                .child(
                    Button::new(if editing { "保存修改" } else { "保存变量" })
                        .size(ButtonSize::Small)
                        .variant(ButtonVariant::Submit)
                        .on_press(|s: &mut State| s.env_save_var())
                        .build(k)
                        .key("env-save"),
                )
                .child(
                    Button::new("清空")
                        .size(ButtonSize::Small)
                        .variant(ButtonVariant::Outline)
                        .on_press(|s: &mut State| s.env_clear_editor())
                        .build(k)
                        .key("env-clear"),
                ),
        )
        .child(
            Field::new()
                .label("备注（可选）")
                .control(
                    TextInput::new(&e.note_edit)
                        .width(None)
                        .placeholder("说明用途，不参与导出")
                        .on_edit(|s: &mut State| &mut s.env.note_edit)
                        .build(k)
                        .key("env-note"),
                )
                .build(k),
        )
        .child(el().w_full().h(1.0).fill(t.control_off));

    // 导出 / 复制片段：两行两列，避免在窄右栏里被裁切。
    for group in [
        [("复制 .env", 0u8, "env-export-masked"), ("复制 .env 明文", 1u8, "env-export-plain")],
        [("复制 PowerShell", 2u8, "env-export-ps"), ("复制 Bash", 3u8, "env-export-bash")],
    ] {
        let mut exports = row().gap(6.0).center_y();
        for (label, kind, key) in group {
            let copied_key = format!("export-{kind}");
            let copied = e.copied_env_key.as_deref() == Some(copied_key.as_str());
            exports = exports.child(
                Button::new(if copied { "已复制 ✓" } else { label })
                    .size(ButtonSize::Small)
                    .variant(if copied {
                        ButtonVariant::Submit
                    } else {
                        ButtonVariant::Ghost
                    })
                    .on_press_tx(move |s: &mut State, tx: &mut Tx| {
                        let text = s.env_export_text(kind);
                        if text.trim().is_empty() {
                            s.status = "当前环境没有内容可复制".to_string();
                            return;
                        }
                        tx.copy_secret(text, std::time::Duration::from_secs(30));
                        s.env.copied_env_key = Some(copied_key.clone());
                        s.status = "已复制，30 秒后自动清空剪贴板".to_string();
                    })
                    .build(k)
                    .key(key),
            );
        }
        form = form.child(exports);
    }
    form = form.child(
        row()
            .gap(8.0)
            .center_y()
            .child(
                Button::new("用此环境打开 PowerShell")
                    .size(ButtonSize::Small)
                    .variant(ButtonVariant::Outline)
                    .on_press(|s: &mut State| s.env_open_terminal())
                    .build(k)
                    .key("env-terminal"),
            )
            .child(
                text("仅注入新窗口，不改系统环境变量")
                    .font(type_::LABEL)
                    .color(t.text_secondary),
            ),
    );

    form = form
        .child(el().w_full().h(1.0).fill(t.control_off))
        .child(
            text("批量导入 .env（同名更新，默认按密钥保存）")
                .font(type_::LABEL)
                .color(t.text_secondary),
        )
        .child(
            TextArea::new(&e.import_edit)
                .width(None)
                .rows(4)
                .placeholder("KEY=VALUE 每行一个，支持 # 注释、export 与引号")
                .on_edit(|s: &mut State| &mut s.env.import_edit)
                .build(k)
                .key("env-import-text"),
        )
        .child(
            row()
                .gap(8.0)
                .center_y()
                .child(
                    Button::new("导入并合并")
                        .size(ButtonSize::Small)
                        .variant(ButtonVariant::Submit)
                        .on_press(|s: &mut State| s.env_import())
                        .build(k)
                        .key("env-import"),
                )
                .child(
                    text(format!("{} 个变量", e.vars.len()))
                        .font(type_::LABEL)
                        .color(t.text_secondary),
                ),
        )
        .child(
            text(s.status.as_str())
                .w_full()
                .wrap()
                .font(type_::LABEL)
                .color(t.text_secondary),
        );

    col()
        .key("env-detail")
        .grow(1.0)
        .h_full()
        .min_h(0.0)
        .fill(t.card)
        .child(col().w_full().padding(12.0).gap(8.0).child(header))
        .child(el().w_full().h(1.0).fill(t.control_off))
        .child(
            col()
                .w_full()
                .padding(12.0)
                .child(form)
                .scroll(ScrollSpec::default())
                .grow(1.0)
                .min_h(0.0),
        )
}