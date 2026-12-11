//! 页面：初始化、解锁、列表/详情、条目编辑器。
use rune::tok::{self, type_, Theme};
use rune::{El, PointerPress, ScrollSpec, Tx, col, el, row, text};
use rune_kit::{Button, Field, Kit, Markdown, TextArea, TextInput};

use crate::state::{Page, State};

pub fn sidebar(s: &State, t: Theme, k: &Kit) -> El {
    let dark = s.page != Page::List;
    let _ = dark;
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
                .child(el().size(22.0, 22.0).radius(6.0).fill(tok::accent(0, false)))
                .child(text("Passwd").font(type_::BODY).color(t.text)),
        )
        .child(text("导航").font(type_::LABEL).color(t.text_secondary));
    for (label, page) in [
        ("全部条目", Page::List),
        ("TOTP", Page::Totp),
        ("安全审计", Page::Audit),
        ("设置", Page::Settings),
        ("自定义类型", Page::Types),
        ("从云端恢复", Page::Restore),
    ] {
        side = side.child(nav_row(label, s.page == page, page, t));
    }
    side = side.child(el().w_full().h(1.0).fill(t.control_off));
    if !s.categories.is_empty() {
        side = side.child(text("分类").font(type_::LABEL).color(t.text_secondary));
        for cat in &s.categories {
            let id = cat.id.clone();
            let drag_id = cat.id.clone();
            let active = s.category_filter.as_deref() == Some(cat.id.as_str());
            let dragging = s.cat_drag.as_ref().map(|d| d.id == cat.id).unwrap_or(false);
            let indent = if cat.parent_id.is_some() { 20.0 } else { 8.0 };
            let mut row_el = row()
                .key(format!("cat-{}", cat.id))
                .h(26.0)
                .px(indent)
                .gap(6.0)
                .center_y()
                .radius(6.0)
                .fill(if active || dragging { t.control_off } else { t.card })
                .on_press(move |s: &mut State| {
                    s.category_filter = if s.category_filter.as_deref() == Some(id.as_str()) {
                        None
                    } else {
                        Some(id.clone())
                    }
                });
            // 系统分类不可重排/删除；自定义分类可拖拽换位、可删除。
            if !cat.is_system {
                row_el = row_el.on_drag(move |s: &mut State, d: &mut rune::Drag, _tx: &mut Tx| {
                    match d.phase {
                        rune::Phase::Down => s.begin_cat_drag(drag_id.clone()),
                        rune::Phase::Move => s.drag_cat(d.dy),
                        rune::Phase::Up => s.end_cat_drag(d.cancelled()),
                    }
                });
            }
            let mut row_el = row_el.child(
                text(cat.name.as_str()).font(type_::LABEL).color(t.text).grow(1.0),
            );
            if !cat.is_system {
                let del_id = cat.id.clone();
                row_el = row_el.child(
                    Button::new("×")
                        .on_press(move |s: &mut State| s.delete_category(del_id.clone()))
                        .build(k)
                        .key(format!("cat-del-{}", cat.id)),
                );
            }
            side = side.child(row_el);
        }
        side = side.child(
            row()
                .gap(6.0)
                .child(
                    TextInput::new(&s.new_category_edit)
                        .width(Some(118.0))
                        .placeholder("新分类")
                        .on_edit(|s: &mut State| &mut s.new_category_edit)
                        .build(k),
                )
                .child(Button::new("添加").on_press(|s: &mut State| s.add_category()).build(k)),
        );
    }
    if !s.tags.is_empty() {
        side = side.child(text("标签").font(type_::LABEL).color(t.text_secondary));
        for tag in s.tags.iter().take(6) {
            let active = s.tag_filter.as_deref() == Some(tag.as_str());
            side = side.child(tag_row(tag, active, t));
        }
    }
    side.child(
        row()
            .gap(8.0)
            .child(Button::new("锁定").on_press(|s: &mut State| s.lock()).build(k)),
    )
}

fn nav_row(label: &str, active: bool, page: Page, t: Theme) -> El {
    row()
        .h(30.0)
        .px(8.0)
        .gap(8.0)
        .center_y()
        .radius(6.0)
        .fill(if active { t.control_off } else { t.card })
        .on_press(move |s: &mut State| {
            s.page = page;
            // TOTP 页进入即加载列表并生成验证码，不用先点「刷新」。
            if page == Page::Totp {
                s.load_totp();
            }
        })
        .child(text(label).font(type_::LABEL).color(t.text))
}

fn tag_row(tag: &str, active: bool, t: Theme) -> El {
    let tag_owned = tag.to_string();
    row()
        .h(26.0)
        .px(8.0)
        .center_y()
        .radius(6.0)
        .fill(if active { t.control_off } else { t.card })
        .on_press(move |s: &mut State| {
            s.tag_filter = if s.tag_filter.as_deref() == Some(tag_owned.as_str()) {
                None
            } else {
                Some(tag_owned.clone())
            }
        })
        .child(
            text(tag)
                .font(type_::LABEL)
                .color(tok::accent(0, false)),
        )
}

pub fn page_frame(s: &State, content: El, t: Theme, k: &Kit) -> El {
    row()
        .w_full()
        .h_full()
        .fill(t.bg)
        .child(sidebar(s, t, k))
        .child(el().w(1.0).h_full().fill(t.control_off))
        // 内容放进「剩余宽度」容器：直接放 w_full 的页面会按整窗宽度排版，
        // 右侧按钮（如审计页的「重新审计」）会被推出窗口。
        .child(col().grow(1.0).h_full().child(content))
}

/// 初始化：创建密码库（主密码 + 确认），成功后展示助记词。
pub fn setup_page(s: &State, t: Theme, k: &Kit) -> El {
    let mut card = col()
        .w(420.0)
        .padding(32.0)
        .gap(14.0)
        .radius(12.0)
        .fill(t.card)
        .child(
            col()
                .center()
                .gap(8.0)
                .child(el().size(52.0, 52.0).radius(13.0).fill(tok::accent(0, false)))
                .child(text("创建 Passwd 密码库").font(type_::TITLE).color(t.text))
                .child(
                    text("主密码只保存在你的记忆里，忘记后可用恢复助记词解锁")
                        .font(type_::LABEL)
                        .color(t.text_secondary),
                ),
        );
    if let Some(mnemonic) = &s.new_mnemonic {
        card = card
            .child(
                text("恢复助记词（请离线抄写，勿截图）")
                    .font(type_::LABEL)
                    .color(t.text_secondary),
            )
            .child(
                el()
                    .w_full()
                    .padding(12.0)
                    .radius(8.0)
                    .fill(t.control_off)
                    .child(text(mnemonic.as_str()).font(type_::BODY).color(t.text)),
            )
            .child(
                Button::new("我已抄好，进入密码库")
                    .on_press(|s: &mut State| s.finish_setup())
                    .build(k)
                    .key("setup-continue"),
            );
    } else {
        card = card
            .child(
                Field::new()
                    .label("主密码（至少 8 位）")
                    .control(
                        TextInput::new(&s.setup_password_edit)
                            .secure()
                            .placeholder("主密码")
                            .on_edit(|s: &mut State| &mut s.setup_password_edit)
                            .build(k)
                            .key("setup-password"),
                    )
                    .build(k),
            )
            .child(
                Field::new()
                    .label("确认主密码")
                    .control(
                        TextInput::new(&s.setup_confirm_edit)
                            .secure()
                            .placeholder("再次输入")
                            .on_edit(|s: &mut State| &mut s.setup_confirm_edit)
                            .build(k)
                            .key("setup-confirm"),
                    )
                    .build(k),
            )
            .child(
                Button::new("创建密码库")
                    .on_press(|s: &mut State| s.create_vault())
                    .build(k)
                    .key("setup-create"),
            );
    }
    card = card.child(text(s.status.as_str()).font(type_::LABEL).color(t.text_secondary));
    col().w_full().h_full().center().fill(t.bg).child(card)
}

/// 解锁：主密码 / 恢复助记词。
pub fn unlock_page(s: &State, t: Theme, k: &Kit) -> El {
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
                    text(if s.use_mnemonic { "使用恢复助记词解锁" } else { "本地优先的密码管理器" })
                        .font(type_::LABEL)
                        .color(t.text_secondary),
                ),
        );
    if s.use_mnemonic {
        card = card.child(
            TextInput::new(&s.mnemonic_edit)
                .placeholder("12/24 个单词")
                .on_edit(|s: &mut State| &mut s.mnemonic_edit)
                .on_submit(|s: &mut State, _tx: &mut Tx| s.unlock())
                .build(k),
        );
    } else {
        card = card.child(
            TextInput::new(&s.password_edit)
                .secure()
                .placeholder("主密码")
                .on_edit(|s: &mut State| &mut s.password_edit)
                .on_submit(|s: &mut State, _tx: &mut Tx| s.unlock())
                .build(k),
        );
    }
    card = card
        .child(
            Button::new(if s.busy { "解锁中…" } else { "解锁" })
                .on_press(|s: &mut State| s.unlock())
                .build(k),
        )
        .child(
            row()
                .gap(8.0)
                .child(
                    Button::new(if s.use_mnemonic { "改用主密码" } else { "用助记词解锁" })
                        .on_press(|s: &mut State| s.use_mnemonic = !s.use_mnemonic)
                        .build(k),
                )
                .child(
                    Button::new("从云端恢复")
                        .on_press(|s: &mut State| s.page = Page::Restore)
                        .build(k),
                ),
        )
        .child(text(s.status.as_str()).font(type_::LABEL).color(t.text_secondary));
    col().w_full().h_full().center().fill(t.bg).child(card)
}

fn visible_items(s: &State) -> Vec<&passwd_core::storage::item_repo::ItemSummary> {
    let q = s.search_edit.text.to_lowercase();
    s.items
        .iter()
        .filter(|i| {
            let hay = format!(
                "{} {} {}",
                i.title,
                i.username.clone().unwrap_or_default(),
                i.url.clone().unwrap_or_default()
            )
            .to_lowercase();
            (q.is_empty() || hay.contains(&q))
                && s.category_filter.as_deref().map_or(true, |c| {
                    i.category_id.as_deref() == Some(c) || i.type_id.as_deref() == Some(c)
                })
                && s
                    .tag_filter
                    .as_deref()
                    .map_or(true, |tg| i.tags.iter().any(|x| x == tg))
        })
        .collect()
}

pub fn list_page(s: &State, t: Theme, k: &Kit) -> El {
    if s.editor.is_some() {
        return editor_pane(s, t, k);
    }

    // 顶部两行：第一行是搜索与操作，第二行是状态。原来一行挤在 300pt 里，
    // 状态文本被挤出可视区域（三栏中间栏「顶部内容没显示全」）。
    let toolbar = col()
        .px(16.0)
        .py(10.0)
        .gap(8.0)
        .fill(t.card)
        .child(
            row()
                .gap(8.0)
                .center_y()
                .child(
                    TextInput::new(&s.search_edit)
                        .width(Some(176.0))
                        .placeholder("搜索标题 / 用户名 / 网址")
                        .on_edit(|s: &mut State| &mut s.search_edit)
                        .build(k),
                )
                .child(Button::new("新建").on_press(|s: &mut State| s.start_new_item()).build(k))
                .child(Button::new("重读").on_press(|s: &mut State| s.refresh()).build(k)),
        )
        // 状态可能很长（例如「已在浏览器打开 https://…」），换行而不是被裁掉。
        .child(
            text(s.status.as_str())
                .w_full()
                .wrap()
                .font(type_::LABEL)
                .color(t.text_secondary),
        );

    let mut list = col().key("items").gap(6.0).padding(12.0);
    let items = visible_items(s);
    if items.is_empty() {
        list = list.child(
            col()
                .w_full()
                .padding(40.0)
                .center()
                .child(text("暂无条目").font(type_::BODY).color(t.text_secondary)),
        );
    }
    for item in items {
        let press = item.id.clone();
        let menu = item.id.clone();
        let sub = item
            .username
            .clone()
            .or_else(|| item.url.clone())
            .unwrap_or_else(|| "—".to_string());
        let active = s.selected.as_deref() == Some(item.id.as_str());
        let initial = item
            .title
            .chars()
            .next()
            .map(|c| c.to_string())
            .unwrap_or_default();
        // 有缓存/已拉取的真实图标就画像素，否则回落到首字母色块。
        let favicon = item
            .url
            .as_deref()
            .and_then(crate::favicon::host_key)
            .and_then(|key| s.favicons.get(&key))
            .cloned();
        let icon = match favicon {
            Some(pixels) => el().size(34.0, 34.0).radius(9.0).pixels(&pixels),
            None => el()
                .size(34.0, 34.0)
                .radius(9.0)
                .fill(tok::accent(0, false))
                .child(
                    col()
                        .w_full()
                        .h_full()
                        .center()
                        .child(text(initial.as_str()).font(type_::LABEL).color(t.text)),
                ),
        };
        list = list.child(
            row()
                .key(format!("item-{}", item.id))
                .focusable(true)
                .h(56.0)
                .px(12.0)
                .gap(12.0)
                .center_y()
                .radius(8.0)
                .fill(if active { t.control_off } else { t.card })
                .on_press(move |s: &mut State| s.select(press.clone()))
                .on_secondary_press(move |s: &mut State, p, _tx: &mut Tx| {
                    s.menu_item = Some(menu.clone());
                    s.menu_point = Some(p);
                })
                .child(icon)
                .child(
                    col()
                        .grow(1.0)
                        .gap(2.0)
                        .child(text(item.title.as_str()).font(type_::BODY).color(t.text))
                        .child(text(sub.as_str()).font(type_::LABEL).color(t.text_secondary)),
                )
                .child(
                    text(item.tags.first().map(|s| s.as_str()).unwrap_or(""))
                        .font(type_::LABEL)
                        .color(t.text_secondary),
                )
                // 显式菜单按钮：鼠标/触控/自动化都能打开同一右键菜单。
                .child(
                    Button::new("⋯")
                        .on_press({
                            let menu_id = item.id.clone();
                            move |s: &mut State| {
                                s.menu_item = Some(menu_id.clone());
                                s.menu_point = Some(PointerPress { x: 520.0, y: 160.0 });
                            }
                        })
                        .build(k)
                        .key(format!("item-menu-btn-{}", item.id)),
                ),
        );
    }

    let list_pane = col()
        .w(340.0)
        .h_full()
        .child(toolbar)
        .child(list.scroll(ScrollSpec::default()).grow(1.0).min_h(0.0));

    let content = row()
        .grow(1.0)
        .h_full()
        .child(list_pane)
        .child(el().w(1.0).h_full().fill(t.control_off))
        .child(detail_pane(s, t, k));

    page_frame(s, content, t, k)
}

/// 通用「复制」按钮：把值写进系统剪贴板，并在状态栏回显。
fn copy_button(label: &str, value: String, msg: String, key: String, k: &Kit) -> El {
    Button::new(label)
        .on_press_tx(move |s: &mut State, tx: &mut Tx| {
            if value.is_empty() {
                s.status = "没有内容可复制".to_string();
                return;
            }
            tx.copy(value.clone());
            s.status = msg.clone();
        })
        .build(k)
        .key(key)
}

/// 密码复制：写入剪贴板并 30 秒后自动清除（SecretCopy）。
fn password_copy_button(password: Option<String>, key: String, k: &Kit) -> El {
    Button::new("复制密码")
        .on_press_tx(move |s: &mut State, tx: &mut Tx| match password.as_deref() {
            Some(p) if !p.is_empty() => {
                let _ = tx.copy_secret(p.to_string(), std::time::Duration::from_secs(30));
                s.status = "密码已复制，30 秒后自动清空剪贴板".to_string();
            }
            _ => s.status = "该条目没有密码".to_string(),
        })
        .build(k)
        .key(key)
}

/// 网址：用系统默认浏览器打开（http/https/mailto）。
fn open_link_button(url: String, key: String, k: &Kit) -> El {
    Button::new("打开链接")
        .on_press_tx(move |s: &mut State, tx: &mut Tx| {
            // 用户常把网址存成 example.com：没有 scheme 时按 https 打开。
            let target = if url.contains("://") {
                url.clone()
            } else {
                format!("https://{url}")
            };
            match tx.open_url(&target) {
                Ok(()) => s.status = format!("已在浏览器打开 {target}"),
                Err(e) => s.status = format!("无法打开链接: {e}"),
            }
        })
        .build(k)
        .key(key)
}

/// 详情字段：标签 + 可选中文本 + 右侧操作按钮。
fn detail_row(label: &str, value: &str, actions: Vec<El>, t: Theme) -> El {
    let actions = actions.into_iter().fold(row().gap(4.0), |r, e| r.child(e));
    col()
        .w_full()
        .gap(2.0)
        .child(text(label).font(type_::LABEL).color(t.text_secondary))
        .child(
            row()
                .w_full()
                .gap(8.0)
                .center_y()
                .child(
                    text(value)
                        .font(type_::BODY)
                        .color(t.text)
                        // 长网址/长用户名在窄栏里换行，而不是被裁掉（参考 opencode-rune 的
                        // text(...).wrap_anywhere().selectable(true) 用法）。
                        .wrap_anywhere()
                        .selectable(true)
                        .grow(1.0),
                )
                .child(actions),
        )
}

pub fn detail_pane(s: &State, t: Theme, k: &Kit) -> El {
    let body = match &s.detail {
        Some(item) => {
            let is_login = item.type_id.as_deref().map_or(true, |x| x == "login");
            let type_name = item
                .type_id
                .as_deref()
                .and_then(|id| s.types.iter().find(|c| c.custom_type.id == id))
                .map(|c| c.custom_type.name.clone())
                .unwrap_or_else(|| "登录密码".to_string());
            let mut pane = col()
                .w_full()
                .padding(20.0)
                .gap(12.0)
                .fill(t.card)
                .child(
                    text(item.title.as_str())
                        .font(type_::TITLE)
                        .color(t.text)
                        .wrap()
                        .selectable(true),
                )
                .child(
                    text(format!("类型：{type_name}"))
                        .font(type_::LABEL)
                        .color(t.text_secondary)
                        .selectable(true),
                );
            if is_login {
                // 用户名：可选中 + 一键复制。
                let username = item.username.clone().unwrap_or_default();
                let shown_user = if username.is_empty() {
                    "—".to_string()
                } else {
                    username.clone()
                };
                let mut user_actions = Vec::new();
                if !username.is_empty() {
                    user_actions.push(copy_button(
                        "复制",
                        username,
                        "用户名已复制".to_string(),
                        format!("detail-copy-user-{}", item.id),
                        k,
                    ));
                }
                pane = pane.child(detail_row("用户名", &shown_user, user_actions, t));

                // 网址：可选中 + 复制 + 直接用默认浏览器打开。
                let url = item.url.clone().unwrap_or_default();
                let mut url_actions = Vec::new();
                if !url.is_empty() {
                    url_actions.push(copy_button(
                        "复制",
                        url.clone(),
                        "网址已复制".to_string(),
                        format!("detail-copy-url-{}", item.id),
                        k,
                    ));
                    url_actions.push(open_link_button(
                        url.clone(),
                        format!("detail-open-{}", item.id),
                        k,
                    ));
                }
                pane = pane.child(detail_row(
                    "网址",
                    if url.is_empty() { "—" } else { url.as_str() },
                    url_actions,
                    t,
                ));

                // 密码：默认遮蔽，可显示/复制（复制后 30 秒自动清除）。
                let revealed = s.detail_reveal;
                let shown_pw = match item.password.as_deref() {
                    Some(p) if !p.is_empty() => {
                        if revealed {
                            p.to_string()
                        } else {
                            "••••••••".to_string()
                        }
                    }
                    _ => "—".to_string(),
                };
                let reveal_btn = Button::new(if revealed { "隐藏" } else { "显示" })
                    .on_press(|s: &mut State| s.detail_reveal = !s.detail_reveal)
                    .build(k)
                    .key(format!("detail-reveal-{}", item.id));
                let copy_pw = password_copy_button(
                    item.password.clone(),
                    format!("detail-copy-pw-{}", item.id),
                    k,
                );
                pane = pane.child(detail_row(
                    "密码",
                    &shown_pw,
                    vec![reveal_btn, copy_pw],
                    t,
                ));
            } else {
                // 自定义类型：按 field_defs 展示 custom_fields。
                let defs = s.type_defs(&item.type_id);
                if defs.is_empty() {
                    pane = pane.child(
                        text("该类型未定义字段")
                            .font(type_::LABEL)
                            .color(t.text_secondary),
                    );
                }
                for d in &defs {
                    let raw = item
                        .custom_fields
                        .as_ref()
                        .and_then(|cf| cf.get(&d.key))
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    let shown = if raw.is_empty() {
                        "—".to_string()
                    } else if d.display == "protected" {
                        "••••••••".to_string()
                    } else {
                        raw.to_string()
                    };
                    let mut acts = Vec::new();
                    if !raw.is_empty() {
                        acts.push(copy_button(
                            "复制",
                            raw.to_string(),
                            format!("{}已复制", d.label),
                            format!("detail-copy-{}-{}", item.id, d.key),
                            k,
                        ));
                    }
                    pane = pane.child(detail_row(d.label.as_str(), &shown, acts, t));
                }
            }

            // 备注：Markdown 渲染；正文可选中复制，链接可直接点开。
            let notes = item.notes.clone().unwrap_or_default();
            pane = pane.child(
                row()
                    .w_full()
                    .center_y()
                    .gap(8.0)
                    .child(
                        text("备注")
                            .font(type_::LABEL)
                            .color(t.text_secondary)
                            .grow(1.0),
                    )
                    .child(copy_button(
                        "复制备注",
                        notes.clone(),
                        "备注已复制".to_string(),
                        format!("detail-copy-notes-{}", item.id),
                        k,
                    )),
            );
            pane = pane.child(if notes.is_empty() {
                text("—").font(type_::BODY).color(t.text)
            } else {
                // selectable：内容区任意文本都能拖选复制；链接点击走 on_link_tx。
                Markdown::new(notes)
                    .selectable(true)
                    .wrap_anywhere(true)
                    .on_link_tx(|_s: &mut State, url: &str, tx: &mut Tx| {
                        let _ = tx.open_url(url);
                    })
                    .build(k)
            });
            pane.child(
                row()
                    .gap(8.0)
                    .child(
                        Button::new("编辑")
                            .on_press(|s: &mut State| s.edit_selected())
                            .build(k),
                    )
                    .child(
                        Button::new("删除")
                            .on_press(|s: &mut State| {
                                if let Some(id) = s.selected.clone() {
                                    s.delete_item(id);
                                }
                            })
                            .build(k),
                    ),
            )
        }
        None => col()
            .w_full()
            .h_full()
            .center()
            .fill(t.card)
            .child(
                text("选择左侧条目查看详情")
                    .font(type_::LABEL)
                    .color(t.text_secondary),
            ),
    };
    // 详情内容可能很长：放进可滚动容器，避免把「编辑/删除」挤出窗口。
    col()
        .grow(1.0)
        .h_full()
        .child(body.scroll(ScrollSpec::default()).grow(1.0).min_h(0.0))
}

pub fn editor_pane(s: &State, t: Theme, k: &Kit) -> El {
    let Some(edit) = s.editor.as_ref() else {
        return col();
    };
    let is_login = edit.type_id.as_deref().map_or(true, |x| x == "login");
    let defs = s.type_defs(&edit.type_id);

    let mut form = col()
        .key("editor-pane")
        .w_full()
        .h_full()
        .padding(24.0)
        .gap(10.0)
        .fill(t.card)
        .child(
            text(if edit.id.is_some() { "编辑条目" } else { "新建条目" })
                .font(type_::TITLE)
                .color(t.text),
        )
        .child(text("类型").font(type_::LABEL).color(t.text_secondary));

    // 类型选择器：内置 login + 所有自定义类型。
    let mut type_row = row().gap(8.0);
    type_row = type_row.child(
        Button::new(if is_login { "登录密码 ✓" } else { "登录密码" })
            .on_press(|s: &mut State| s.set_editor_type(None))
            .build(k),
    );
    for ct in &s.types {
        // 内置 login 由上面的固定按钮表示，避免重复。
        if ct.custom_type.id == "login" {
            continue;
        }
        let id = ct.custom_type.id.clone();
        let name = ct.custom_type.name.clone();
        let active = edit.type_id.as_deref() == Some(id.as_str());
        type_row = type_row.child(
            Button::new(if active {
                format!("{name} ✓")
            } else {
                name
            })
            .on_press(move |s: &mut State| s.set_editor_type(Some(id.clone())))
            .build(k),
        );
    }
    form = form.child(type_row);

    form = form.child(field(
        "标题",
        &edit.title,
        |s| &mut s.editor.as_mut().expect("editor").title,
        k,
    ));

    if is_login {
        form = form
            .child(field(
                "用户名",
                &edit.username,
                |s| &mut s.editor.as_mut().expect("editor").username,
                k,
            ))
            .child(field(
                "网址",
                &edit.url,
                |s| &mut s.editor.as_mut().expect("editor").url,
                k,
            ))
            .child(field(
                "密码",
                &edit.password,
                |s| &mut s.editor.as_mut().expect("editor").password,
                k,
            ));
    } else {
        // 动态字段：由 custom_types.field_defs 驱动。
        for (i, (key, value)) in edit.custom.iter().enumerate() {
            let def = defs.iter().find(|d| &d.key == key);
            let protected = def.map(|d| d.display == "protected").unwrap_or(false);
            let label = def
                .map(|d| {
                    if protected {
                        format!("{}（受保护）", d.label)
                    } else {
                        d.label.clone()
                    }
                })
                .unwrap_or_else(|| key.clone());
            let shown = edit.revealed.get(i).copied().unwrap_or(false);

            let mut input = TextInput::new(value).on_edit(move |s: &mut State| {
                &mut s.editor.as_mut().expect("editor").custom[i].1
            });
            if protected {
                input = input.secure().revealed(shown);
            }
            let mut cell = row().gap(8.0).child(input.build(k));
            if protected {
                cell = cell.child(
                    Button::new(if shown { "隐藏" } else { "显示" })
                        .on_press(move |s: &mut State| s.toggle_editor_reveal(i))
                        .build(k),
                );
            }
            form = form.child(
                Field::new()
                    .label(label)
                    .control(cell)
                    .build(k),
            );
        }
    }

    form = form
        .child(field(
            "标签（逗号分隔）",
            &edit.tags,
            |s| &mut s.editor.as_mut().expect("editor").tags,
            k,
        ))
        .child(
            // 备注是多行 Markdown 源文，必须用 TextArea（多行）而不是单行 TextInput。
            Field::new()
                .label("备注（支持 Markdown，多行）")
                .control(
                    TextArea::new(&edit.notes)
                        .width(None)
                        .rows(8)
                        .placeholder("支持 Markdown：**粗体**、- 列表、`代码`、[链接](https://example.com)")
                        .on_edit(|s: &mut State| &mut s.editor.as_mut().expect("editor").notes)
                        .build(k),
                )
                .build(k),
        )
        .child(
            row()
                .gap(8.0)
                .child(
                    Button::new("保存")
                        .on_press(|s: &mut State| s.save_editor())
                        .build(k),
                )
                .child(
                    Button::new("取消")
                        .on_press(|s: &mut State| s.editor = None)
                        .build(k),
                ),
        );
    page_frame(s, form.scroll(ScrollSpec::default()), t, k)
}

/// 关闭确认层（ask 模式）。
pub fn confirm_close_view(s: &State, t: Theme, k: &Kit) -> El {
    let _ = s;
    col()
        .key("ask-overlay")
        .w_full()
        .h_full()
        .center()
        .fill(t.bg)
        .child(
            col()
                .w(400.0)
                .padding(24.0)
                .gap(12.0)
                .radius(12.0)
                .fill(t.card)
                .child(text("关闭 Passwd？").font(type_::TITLE).color(t.text))
                .child(
                    text("可以最小化到托盘继续运行，或直接退出。")
                        .font(type_::LABEL)
                        .color(t.text_secondary),
                )
                .child(
                    row()
                        .gap(8.0)
                        .child(
                            Button::new("最小化到托盘")
                                .on_press(|s: &mut State| {
                                    s.confirm_close = false;
                                    s.set_close_mode(0);
                                })
                                .build(k)
                                .key("close-tray"),
                        )
                        .child(
                            Button::new("直接退出")
                                .on_press(|_s: &mut State| std::process::exit(0))
                                .build(k)
                                .key("close-exit"),
                        )
                        .child(
                            Button::new("取消")
                                .on_press(|s: &mut State| s.confirm_close = false)
                                .build(k)
                                .key("close-cancel"),
                        ),
                )
                .child(
                    text("提示：可在「设置」里固定关闭行为")
                        .font(type_::LABEL)
                        .color(t.text_secondary),
                ),
        )
}

fn field<'a>(
    label: &'a str,
    edit: &'a rune::TextEdit,
    get: fn(&mut State) -> &mut rune::TextEdit,
    k: &Kit,
) -> El {
    Field::new()
        .label(label)
        .control(
            TextInput::new(edit)
                .on_edit(get)
                .build(k),
        )
        .build(k)
}
