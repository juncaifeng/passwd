import { useEffect, useMemo, useState, useCallback } from "react";
import {
  Plus, Trash2, ArrowUp, ArrowDown, Pencil, Layers,
  ChevronRight, AlertTriangle, Check, X, Search, Hash, Box,
} from "lucide-react";
import * as LucideIcons from "lucide-react";
import { useVault } from "../stores/vault";
import { Titlebar } from "../components/Titlebar";
import {
  api,
  FIELD_TYPE_META,
  FIELD_TYPE_ORDER,
  CUSTOM_TYPE_ICONS,
  CUSTOM_TYPE_COLORS,
  suggestFieldKey,
  type CustomType,
  type CustomTypeWithCount,
  type FieldDef,
  type FieldType,
  type FieldDisplay,
} from "../lib/tauri";

/** 从 lucide-react 动态取图标组件；找不到则用 Box 占位 */
function IconByName({ name, size = 18, ...rest }: { name: string; size?: number } & React.SVGProps<SVGSVGElement>) {
  const lib = LucideIcons as unknown as Record<string, React.ComponentType<React.SVGProps<SVGSVGElement>> | undefined>;
  const Comp = lib[name] ?? lib.Box ?? Box;
  return <Comp size={size} {...rest} />;
}

/** 创建一个空白 FieldDef（按 type 取默认 display） */
function makeBlankField(type: FieldType): FieldDef {
  const meta = FIELD_TYPE_META[type];
  const label = meta.label;
  return {
    key: suggestFieldKey(label),
    label,
    type,
    required: false,
    placeholder: null,
    default_value: null,
    options: meta.needsOptions ? ["选项 1", "选项 2"] : null,
    ref_type_id: null,
    display: meta.defaultDisplay,
  };
}

/** 创建一个空白 CustomType 草稿 */
function makeBlankType(): CustomType {
  return {
    id: "",
    name: "",
    icon: "box",
    color: "#6366f1",
    field_defs: [
      makeBlankField("TEXT"),
    ],
    builtin: false,
    sort_order: 0,
    created_at: 0,
    updated_at: 0,
  };
}

export function TypeManager() {
  const setView = useVault((s) => s.setView);
  const [types, setTypes] = useState<CustomTypeWithCount[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<CustomType | null>(null);
  const [dirty, setDirty] = useState(false);
  const [search, setSearch] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<{ type: CustomTypeWithCount } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // 列表加载
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listCustomTypes();
      setTypes(list);
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const filtered = useMemo(() => {
    if (!search.trim()) return types;
    const q = search.trim().toLowerCase();
    return types.filter((t) =>
      t.name.toLowerCase().includes(q) ||
      t.icon.toLowerCase().includes(q),
    );
  }, [types, search]);

  const handleNew = () => {
    setEditing(makeBlankType());
    setDirty(false);
  };

  const handleEdit = (t: CustomTypeWithCount) => {
    setEditing({ ...t });
    setDirty(false);
  };

  const handleClose = () => {
    if (dirty) {
      const ok = window.confirm("有未保存的修改，确定要关闭吗？");
      if (!ok) return;
    }
    setEditing(null);
    setDirty(false);
  };

  /** 保存（新建/更新） */
  const handleSave = async (ct: CustomType) => {
    setErrorMsg(null);
    const res = await api.upsertCustomType({
      id: ct.id,
      name: ct.name,
      icon: ct.icon,
      color: ct.color,
      field_defs_json: JSON.stringify(ct.field_defs),
      sort_order: ct.sort_order ?? 0,
    });
    if (!res.success) {
      setErrorMsg(res.error ?? "保存失败");
      return false;
    }
    setEditing(res.custom_type);
    setDirty(false);
    await reload();
    return true;
  };

  /** 删除 */
  const handleDelete = async (id: string) => {
    setErrorMsg(null);
    const res = await api.deleteCustomType(id);
    if (!res.success) {
      setErrorMsg(res.error ?? "删除失败");
      return false;
    }
    setConfirmDelete(null);
    if (editing && editing.id === id) setEditing(null);
    await reload();
    return true;
  };

  return (
    <div className="app-window">
      <Titlebar title="自定义类型" variant="settings" onBack={() => setView("main")} />

      <div className="app-body type-manager-body">
        {/* ===== Left: list of types ===== */}
        <aside className="type-manager-list">
          <div className="type-manager-list-header">
            <div className="type-manager-list-title">
              <Layers size={16} color="var(--pm-ink-2)" />
              <span>所有类型</span>
              <span className="list-count-badge">{types.length}</span>
            </div>
            <button
              type="button"
              className="pm-btn pm-btn-primary pm-btn-sm"
              onClick={handleNew}
            >
              <Plus size={14} />
              <span>新建类型</span>
            </button>
          </div>

          <div className="type-manager-search">
            <Search size={14} color="var(--pm-ink-3)" />
            <input
              type="text"
              placeholder="搜索类型…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="type-manager-list-scroll pm-scroll">
            {loading ? (
              <div className="list-empty">加载中…</div>
            ) : filtered.length === 0 ? (
              <div className="list-empty">
                {search ? "未找到匹配的类型" : "暂无自定义类型\n点击右上角「新建类型」开始"}
              </div>
            ) : (
              filtered.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`type-manager-item${editing?.id === t.id ? " is-active" : ""}`}
                  onClick={() => handleEdit(t)}
                >
                  <div
                    className="type-manager-item-icon"
                    style={{ background: `${t.color}22`, color: t.color }}
                  >
                    <IconByName name={t.icon} size={18} />
                  </div>
                  <div className="type-manager-item-body">
                    <div className="type-manager-item-name">{t.name}</div>
                    <div className="type-manager-item-meta">
                      {t.field_defs.length} 个字段 · {t.item_count} 条条目
                    </div>
                  </div>
                  <ChevronRight size={14} color="var(--pm-ink-3)" />
                </button>
              ))
            )}
          </div>
        </aside>

        {/* ===== Right: editor / placeholder ===== */}
        <main className="type-manager-editor pm-scroll">
          {errorMsg && (
            <div className="info-tip" style={{ background: "var(--pm-state-error-bg, #fee)", borderLeftColor: "var(--pm-state-error, #c00)" }}>
              <AlertTriangle size={16} className="tip-icon" color="var(--pm-state-error, #c00)" />
              <div className="tip-body">{errorMsg}</div>
              <button
                type="button"
                className="pm-icon-btn pm-icon-btn-sm"
                onClick={() => setErrorMsg(null)}
                aria-label="关闭错误"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {editing ? (
            <TypeEditor
              key={editing.id || "new"}
              initial={editing}
              onClose={handleClose}
              onSave={handleSave}
              onDelete={editing.id ? () => setConfirmDelete({ type: types.find((t) => t.id === editing.id) ?? { ...editing, item_count: 0 } }) : null}
              onDirty={setDirty}
            />
          ) : (
            <div className="type-manager-empty">
              <Box size={48} color="var(--pm-ink-3)" />
              <div className="pm-text-sm pm-text-ink-2">从左侧选择类型进行编辑，或点击「新建类型」</div>
            </div>
          )}
        </main>
      </div>

      {/* 删除确认对话框 */}
      {confirmDelete && (
        <div className="pm-modal-backdrop" onClick={() => setConfirmDelete(null)}>
          <div className="pm-modal" onClick={(e) => e.stopPropagation()} style={{ width: 420 }}>
            <div className="pm-modal-title">删除类型「{confirmDelete.type.name}」？</div>
            <div className="pm-modal-body">
              {confirmDelete.type.item_count > 0 ? (
                <div className="info-tip" style={{ background: "var(--pm-state-error-bg, #fee)", borderLeftColor: "var(--pm-state-error, #c00)" }}>
                  <AlertTriangle size={16} className="tip-icon" color="var(--pm-state-error, #c00)" />
                  <div className="tip-body">
                    该类型下还有 <b>{confirmDelete.type.item_count}</b> 条条目，无法删除。<br />
                    请先将这些条目迁移到其他类型后再试。
                  </div>
                </div>
              ) : (
                <div className="pm-text-sm pm-text-ink-2">
                  删除后无法恢复。该类型下当前没有条目。
                </div>
              )}
            </div>
            <div className="pm-modal-actions">
              <button
                type="button"
                className="pm-btn pm-btn-secondary"
                onClick={() => setConfirmDelete(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="pm-btn pm-btn-danger"
                disabled={confirmDelete.type.item_count > 0}
                onClick={() => handleDelete(confirmDelete.type.id)}
              >
                <Trash2 size={14} />
                <span>确认删除</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ===== Type editor =====

interface TypeEditorProps {
  initial: CustomType;
  onClose: () => void;
  onSave: (ct: CustomType) => Promise<boolean>;
  onDelete: (() => void) | null;
  onDirty: (dirty: boolean) => void;
}

function TypeEditor({ initial, onClose, onSave, onDelete, onDirty }: TypeEditorProps) {
  const [ct, setCt] = useState<CustomType>(initial);
  const [selectedFieldIdx, setSelectedFieldIdx] = useState<number | null>(0);
  const [showAddField, setShowAddField] = useState(false);
  const [saving, setSaving] = useState(false);

  // initial 变化时重置（点击不同类型）
  useEffect(() => { setCt(initial); setSelectedFieldIdx(0); }, [initial]);

  const updateCt = useCallback((patch: Partial<CustomType>) => {
    setCt((prev) => ({ ...prev, ...patch }));
    onDirty(true);
  }, [onDirty]);

  const updateField = useCallback((idx: number, patch: Partial<FieldDef>) => {
    setCt((prev) => {
      const next = [...prev.field_defs];
      next[idx] = { ...next[idx], ...patch };
      return { ...prev, field_defs: next };
    });
    onDirty(true);
  }, [onDirty]);

  const addField = (type: FieldType) => {
    const fd = makeBlankField(type);
    setCt((prev) => ({ ...prev, field_defs: [...prev.field_defs, fd] }));
    setSelectedFieldIdx(ct.field_defs.length);
    setShowAddField(false);
    onDirty(true);
  };

  const removeField = (idx: number) => {
    setCt((prev) => {
      const next = prev.field_defs.filter((_, i) => i !== idx);
      return { ...prev, field_defs: next };
    });
    setSelectedFieldIdx((cur) => {
      if (cur === null) return null;
      if (cur === idx) return null;
      if (cur > idx) return cur - 1;
      return cur;
    });
    onDirty(true);
  };

  const moveField = (idx: number, dir: -1 | 1) => {
    setCt((prev) => {
      const next = [...prev.field_defs];
      const target = idx + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[idx], next[target]] = [next[target], next[idx]];
      return { ...prev, field_defs: next };
    });
    setSelectedFieldIdx((cur) => {
      if (cur === idx) return idx + dir;
      if (cur === idx + dir) return idx;
      return cur;
    });
    onDirty(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(ct);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="type-editor">
      {/* Header */}
      <div className="type-editor-header">
        <div className="type-editor-header-left">
          <div
            className="type-editor-icon-preview"
            style={{ background: `${ct.color}22`, color: ct.color }}
          >
            <IconByName name={ct.icon} size={24} />
          </div>
          <div>
            <div className="type-editor-title">
              {ct.id ? `编辑类型：${ct.name || "未命名"}` : "新建类型"}
            </div>
            <div className="type-editor-subtitle">
              {ct.field_defs.length} 个字段
            </div>
          </div>
        </div>
        <div className="type-editor-actions">
          {onDelete && (
            <button
              type="button"
              className="pm-btn pm-btn-danger"
              onClick={onDelete}
            >
              <Trash2 size={14} />
              <span>删除</span>
            </button>
          )}
          <button
            type="button"
            className="pm-btn pm-btn-secondary"
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="button"
            className="pm-btn pm-btn-primary"
            onClick={handleSave}
            disabled={saving || !ct.name.trim() || ct.field_defs.length === 0}
          >
            <Check size={14} />
            <span>{saving ? "保存中…" : "保存"}</span>
          </button>
        </div>
      </div>

      {/* Basic info */}
      <div className="type-editor-section">
        <div className="type-editor-section-title">基本信息</div>
        <div className="type-editor-grid">
          <label className="type-editor-label">
            <span>名称</span>
            <input
              type="text"
              className="pm-input"
              value={ct.name}
              onChange={(e) => updateCt({ name: e.target.value })}
              placeholder="例如：服务器 SSH"
            />
          </label>
        </div>
      </div>

      {/* Icon + Color */}
      <div className="type-editor-section">
        <div className="type-editor-section-title">外观</div>
        <div className="type-editor-appearance">
          <div className="type-editor-field-group">
            <div className="type-editor-field-group-label">图标</div>
            <div className="type-editor-icon-grid pm-scroll">
              {CUSTOM_TYPE_ICONS.map((icon) => (
                <button
                  key={icon}
                  type="button"
                  className={`type-editor-icon-btn${ct.icon === icon ? " is-active" : ""}`}
                  onClick={() => updateCt({ icon })}
                  title={icon}
                >
                  <IconByName name={icon} size={18} />
                </button>
              ))}
            </div>
          </div>
          <div className="type-editor-field-group">
            <div className="type-editor-field-group-label">颜色</div>
            <div className="type-editor-color-grid">
              {CUSTOM_TYPE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`type-editor-color-btn${ct.color === c ? " is-active" : ""}`}
                  style={{ background: c }}
                  onClick={() => updateCt({ color: c })}
                  title={c}
                >
                  {ct.color === c && <Check size={14} color="#fff" />}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Fields */}
      <div className="type-editor-section">
        <div className="type-editor-section-title-row">
          <div className="type-editor-section-title">字段</div>
          <button
            type="button"
            className="pm-btn pm-btn-secondary pm-btn-sm"
            onClick={() => setShowAddField(true)}
          >
            <Plus size={14} />
            <span>添加字段</span>
          </button>
        </div>

        <div className="type-editor-field-layout">
          {/* Left: field list (canvas) */}
          <div className="type-editor-field-canvas">
            {ct.field_defs.length === 0 ? (
              <div className="type-editor-empty-fields">
                还没有字段，点击右上方「添加字段」开始
              </div>
            ) : (
              <ol className="type-editor-field-list">
                {ct.field_defs.map((fd, idx) => (
                  <li
                    key={`${idx}-${fd.key}`}
                    className={`type-editor-field-item${selectedFieldIdx === idx ? " is-active" : ""}`}
                    onClick={() => setSelectedFieldIdx(idx)}
                  >
                    <div className="type-editor-field-handle">
                      <Hash size={12} color="var(--pm-ink-3)" />
                    </div>
                    <div className="type-editor-field-body">
                      <div className="type-editor-field-label">
                        {fd.label || "未命名字段"}
                        {fd.required && <span className="type-editor-required-mark">*</span>}
                      </div>
                      <div className="type-editor-field-meta">
                        <code className="pm-text-mono">{fd.key || "(key 必填)"}</code>
                        <span className="type-editor-field-type-tag">
                          {FIELD_TYPE_META[fd.type].label}
                        </span>
                        {fd.display === "protected" && (
                          <span className="type-editor-field-protected">脱敏</span>
                        )}
                      </div>
                    </div>
                    <div className="type-editor-field-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="pm-icon-btn pm-icon-btn-xs"
                        onClick={() => moveField(idx, -1)}
                        disabled={idx === 0}
                        title="上移"
                        aria-label="上移"
                      >
                        <ArrowUp size={12} />
                      </button>
                      <button
                        type="button"
                        className="pm-icon-btn pm-icon-btn-xs"
                        onClick={() => moveField(idx, 1)}
                        disabled={idx === ct.field_defs.length - 1}
                        title="下移"
                        aria-label="下移"
                      >
                        <ArrowDown size={12} />
                      </button>
                      <button
                        type="button"
                        className="pm-icon-btn pm-icon-btn-xs"
                        onClick={() => removeField(idx)}
                        title="删除"
                        aria-label="删除"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>

          {/* Right: field config panel */}
          <div className="type-editor-field-config">
            {selectedFieldIdx !== null && ct.field_defs[selectedFieldIdx] ? (
              <FieldConfigPanel
                field={ct.field_defs[selectedFieldIdx]}
                onChange={(patch) => updateField(selectedFieldIdx, patch)}
                onDelete={() => removeField(selectedFieldIdx)}
              />
            ) : (
              <div className="type-editor-empty-fields">
                从左侧选择字段以配置
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Add field type picker */}
      {showAddField && (
        <div className="pm-modal-backdrop" onClick={() => setShowAddField(false)}>
          <div className="pm-modal" onClick={(e) => e.stopPropagation()} style={{ width: 520 }}>
            <div className="pm-modal-title">选择字段类型</div>
            <div className="pm-modal-body">
              <div className="type-editor-field-type-grid">
                {FIELD_TYPE_ORDER.map((t) => {
                  const meta = FIELD_TYPE_META[t];
                  const isWip = t === "REF_ITEM";
                  return (
                    <button
                      key={t}
                      type="button"
                      className="type-editor-field-type-card"
                      disabled={isWip}
                      onClick={() => addField(t)}
                    >
                      <div className="type-editor-field-type-card-label">
                        {meta.label}
                        {isWip && <span className="type-editor-wip-tag">M3</span>}
                      </div>
                      <div className="type-editor-field-type-card-desc">
                        {meta.description}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="pm-modal-actions">
              <button
                type="button"
                className="pm-btn pm-btn-secondary"
                onClick={() => setShowAddField(false)}
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ===== Field config panel =====

interface FieldConfigPanelProps {
  field: FieldDef;
  onChange: (patch: Partial<FieldDef>) => void;
  onDelete: () => void;
}

function FieldConfigPanel({ field, onChange, onDelete }: FieldConfigPanelProps) {
  const meta = FIELD_TYPE_META[field.type];

  return (
    <div className="field-config-panel">
      <div className="field-config-panel-header">
        <Pencil size={14} color="var(--pm-ink-2)" />
        <span>字段配置</span>
        <span className="type-editor-field-type-tag">{meta.label}</span>
        <button
          type="button"
          className="pm-icon-btn pm-icon-btn-xs"
          onClick={onDelete}
          title="删除字段"
          aria-label="删除字段"
          style={{ marginLeft: "auto" }}
        >
          <Trash2 size={12} />
        </button>
      </div>

      <label className="type-editor-label">
        <span>显示名 (label)</span>
        <input
          type="text"
          className="pm-input"
          value={field.label}
          onChange={(e) => {
            const newLabel = e.target.value;
            // label 改变时，key 若为"自动生成"（来自 suggestFieldKey），同步重算
            // 这里简化：用户改 label 时不动 key，避免误改已存数据的字段
            onChange({ label: newLabel });
          }}
          placeholder="用户看到的字段名"
        />
      </label>

      <label className="type-editor-label">
        <span>字段 key</span>
        <input
          type="text"
          className="pm-input pm-text-mono"
          value={field.key}
          onChange={(e) => onChange({ key: e.target.value })}
          placeholder="英文小写+下划线，如 host"
        />
        <div className="field-config-hint">
          字段 key 是条目的存储键，保存后尽量不要修改。
        </div>
      </label>

      <label className="type-editor-label">
        <span>占位提示</span>
        <input
          type="text"
          className="pm-input"
          value={field.placeholder ?? ""}
          onChange={(e) => onChange({ placeholder: e.target.value || null })}
          placeholder="输入框内的灰色提示文字"
        />
      </label>

      {meta.canProtect && (
        <div className="field-config-toggle-row">
          <label className="field-config-switch">
            <input
              type="checkbox"
              checked={field.display === "protected"}
              onChange={(e) => onChange({ display: e.target.checked ? "protected" : "plain" })}
            />
            <span>脱敏展示（••••）</span>
          </label>
        </div>
      )}

      <label className="field-config-switch">
        <input
          type="checkbox"
          checked={!!field.required}
          onChange={(e) => onChange({ required: e.target.checked })}
        />
        <span>必填</span>
      </label>

      {meta.needsOptions && (
        <div className="field-config-options">
          <div className="field-config-hint" style={{ marginTop: 0 }}>
            候选项（每行一个，列表项以标签形式展示）
          </div>
          <textarea
            className="pm-textarea pm-text-mono"
            value={(field.options ?? []).join("\n")}
            onChange={(e) => {
              const list = e.target.value
                .split(/\r?\n/)
                .map((s) => s.trim())
                .filter(Boolean);
              onChange({ options: list.length > 0 ? list : null });
            }}
            placeholder={"开发\n测试\n预发\n生产"}
            rows={5}
            style={{ width: "100%" }}
          />
        </div>
      )}

      <div className="field-config-hint">
        类型：<b>{meta.label}</b> · {meta.description}
      </div>
    </div>
  );
}
