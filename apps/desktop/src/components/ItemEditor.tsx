import { useEffect, useMemo, useState } from "react";
import {
  Star, Pencil, ExternalLink, KeyRound, Copy, Eye, EyeOff,
  Check, Trash2, ArrowLeft, Bot, Sparkles, Plus,
} from "lucide-react";
import {
  api, type Item, type ApiTokenData, type Category,
  type CustomType, type FieldDef, type FieldType,
  getProviderPreset, isApiToken,
} from "../lib/tauri";
import { useVault } from "../stores/vault";
import { Favicon } from "./Favicon";
import { MarkdownNotes } from "./MarkdownNotes";
import { MarkdownNotesField } from "./MarkdownNotesField";
import { TagInput } from "./TagInput";

interface Props {
  itemId: string | null;
}

export function ItemDetail({ itemId }: Props) {
  const refreshItems = useVault((s) => s.refreshItems);
  const startEdit = useVault((s) => s.startEdit);
  const allItems = useVault((s) => s.items);
  const [item, setItem] = useState<Item | null>(null);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [copied, setCopied] = useState<"user" | "pass" | "token" | "model" | "baseurl" | null>(null);

  useEffect(() => {
    setItem(null);
    setShowPassword(false);
    if (!itemId) return;
    setLoading(true);
    api.getItem(itemId).then((it) => {
      setItem(it);
      setLoading(false);
    });
  }, [itemId]);

  /** 已有标签全集（供 TagInput 匹配/快速选择） */
  const allTags = useMemo(() => {
    const set = new Set<string>();
    allItems.forEach((it) => it.tags?.forEach((t) => set.add(t)));
    return Array.from(set).sort();
  }, [allItems]);

  // 自定义类型定义（用于按 field_defs 渲染自定义类型条目的详情）
  const [customTypes, setCustomTypes] = useState<CustomType[]>([]);
  useEffect(() => {
    api.listCustomTypes().then(setCustomTypes).catch(() => setCustomTypes([]));
  }, []);

  /** 当前条目命中的「自定义类型」定义（含内置 login/api_token），按 field_defs 驱动详情视图 */
  const customType = useMemo(() => {
    if (!item?.type_id) return undefined;
    return customTypes.find((t) => t.id === item.type_id);
  }, [item, customTypes]);

  /** 详情页直接管理标签（免编辑模式） */
  const handleTagsChange = async (tags: string[]) => {
    if (!item) return;
    const updated = { ...item, tags };
    setItem(updated);
    try {
      await api.setItemTags(item.id, tags);
      await refreshItems();
    } catch {
      // 失败回滚
      setItem(item);
    }
  };

  const copy = async (text: string, kind: "user" | "pass" | "token" | "model" | "baseurl") => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* ignore */
    }
  };

  const toggleFavorite = async () => {
    if (!item) return;
    const updated = { ...item, favorite: !item.favorite };
    await api.updateItem(updated);
    setItem(updated);
    await refreshItems();
  };

  const openExternal = () => {
    if (item?.url) window.open(item.url, "_blank", "noopener,noreferrer");
  };

  if (!itemId) {
    return (
      <div className="detail-pane">
        <div className="detail-empty">
          <KeyRound />
          <div>
            <div className="pm-text-md pm-font-medium" style={{ marginBottom: 4 }}>选择一个条目</div>
            <div className="pm-text-sm">从左侧列表中选择或新建条目</div>
          </div>
        </div>
      </div>
    );
  }

  if (loading || !item) {
    return (
      <div className="detail-pane">
        <div className="detail-empty">
          <div className="pm-text-sm">加载中…</div>
        </div>
      </div>
    );
  }

  const updatedDate = formatTime(item.updated_at);
  const createdDate = formatTime(item.created_at);
  const token = (isApiToken(item.category_id) || item.type_id === "api_token")
    ? (item.custom_fields || {}) as ApiTokenData
    : null;
  const preset = token?.provider ? getProviderPreset(token.provider) : undefined;

  return (
    <div className="detail-pane">
      {/* Header */}
      <div className="detail-header">
        {token ? (
          <div className="favicon-lg favicon-token" aria-hidden="true">
            <Bot />
          </div>
        ) : (
          <Favicon title={item.title} url={item.url} size="lg" />
        )}
        <div className="detail-header-info">
          <h1>{item.title}</h1>
          {token && (
            <div className="detail-url-line">
              <Sparkles size={12} color="var(--pm-primary)" />
              <span className="pm-text-xs pm-text-primary pm-font-medium">
                API Token · {preset?.name || token.provider || "自定义"}
              </span>
            </div>
          )}
          {!token && item.url && (
            <div className="detail-url-line">
              <ExternalLink size={12} color="var(--pm-ink-3)" />
              <a href={item.url} target="_blank" rel="noopener noreferrer">{safeHostname(item.url)}</a>
            </div>
          )}
          <div className="detail-action-row">
            <button
              type="button"
              className="pm-btn pm-btn-secondary"
              onClick={() => copy(item.password || "", token ? "token" : "pass")}
            >
              <KeyRound />
              <span>{token ? "复制 API Key" : "复制密码"}</span>
            </button>
            <button
              type="button"
              className="pm-btn pm-btn-ghost"
              onClick={() => startEdit(item.id)}
            >
              <Pencil />
              <span>编辑</span>
            </button>
            {!token && item.url && (
              <button
                type="button"
                className="pm-btn pm-btn-ghost"
                onClick={openExternal}
              >
                <ExternalLink />
                <span>在浏览器中打开</span>
              </button>
            )}
          </div>
        </div>
        <button
          type="button"
          className={`detail-star-btn${item.favorite ? "" : " is-empty"}`}
          aria-label={item.favorite ? "取消收藏" : "添加收藏"}
          title={item.favorite ? "已收藏" : "未收藏"}
          onClick={toggleFavorite}
        >
          <Star
            fill={item.favorite ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth={2}
          />
        </button>
      </div>

      {/* Content */}
      <div className="detail-content pm-scroll">
        {customType ? (
          <CustomTypeDetailSection
            type={customType}
            values={(item.custom_fields ?? {}) as Record<string, unknown>}
          />
        ) : token ? (
          <ApiTokenDetailSection
            token={token}
            apiKey={item.password}
            showPassword={showPassword}
            onToggleShow={() => setShowPassword((v) => !v)}
            copied={copied}
            onCopy={copy}
          />
        ) : (
          <div className="detail-section">
            <div className="detail-section-title">登录信息</div>

            {item.username && (
              <div className="detail-field-row">
                <div className="detail-field-label">用户名</div>
                <div className="detail-field-value">{item.username}</div>
                <div className="detail-field-actions">
                  <button
                    type="button"
                    className="pm-icon-btn pm-icon-btn-sm"
                    title="复制用户名"
                    aria-label="复制用户名"
                    onClick={() => copy(item.username || "", "user")}
                  >
                    {copied === "user" ? <Check /> : <Copy />}
                  </button>
                </div>
              </div>
            )}

            {item.password && (
              <div className="detail-field-row">
                <div className="detail-field-label">密码</div>
                <div className="detail-field-value password-dots">
                  {showPassword ? (
                    <span className="pm-text-mono" style={{ letterSpacing: 0 }}>
                      {item.password}
                    </span>
                  ) : (
                    "●".repeat(Math.min(item.password.length, 20))
                  )}
                </div>
                <div className="detail-field-actions">
                  <button
                    type="button"
                    className="pm-icon-btn pm-icon-btn-sm"
                    title={showPassword ? "隐藏密码" : "显示密码"}
                    aria-label={showPassword ? "隐藏密码" : "显示密码"}
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? <EyeOff /> : <Eye />}
                  </button>
                  <button
                    type="button"
                    className="pm-icon-btn pm-icon-btn-sm"
                    title="复制密码"
                    aria-label="复制密码"
                    onClick={() => copy(item.password || "", "pass")}
                  >
                    {copied === "pass" ? <Check /> : <Copy />}
                  </button>
                </div>
              </div>
            )}

            <div className="detail-field-row">
              <div className="detail-field-label">一次性验证码</div>
              <div className="detail-field-value" style={{ color: "var(--pm-ink-3)" }}>
                {item.totp_secret ? "已设置" : "未设置"}
              </div>
              <div className="detail-field-actions">
                <button type="button" className="totp-set-btn">
                  {item.totp_secret ? "查看" : "设置"}
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="pm-hairline-pad" />

        <div className="detail-section">
          <div className="detail-field-row" style={{ alignItems: "flex-start" }}>
            <div className="detail-field-label" style={{ paddingTop: 2 }}>标签</div>
            <div className="detail-field-value">
              <TagInput
                value={item.tags ?? []}
                onChange={handleTagsChange}
                allTags={allTags}
                placeholder="添加标签：输入关键字匹配，Enter 确认"
              />
            </div>
          </div>
        </div>

        <div className="pm-hairline-pad" />

        <div className="detail-section">
          <div className="detail-field-row" style={{ alignItems: "flex-start", paddingTop: 8 }}>
            <div className="detail-field-label" style={{ paddingTop: 2 }}>备注</div>
            <div className="detail-field-value">
              {item.notes ? (
                <MarkdownNotes text={item.notes} />
              ) : (
                <span style={{ color: "var(--pm-ink-3)" }}>无</span>
              )}
            </div>
          </div>

          {/* 快速追加备注：免编辑模式 */}
          <QuickNoteInput
            itemId={item.id}
            onAppended={(updated) => setItem(updated)}
          />
        </div>

        <div className="pm-hairline-pad" />

        <div className="detail-section">
          <div className="detail-field-row" style={{ alignItems: "flex-start" }}>
            <div className="detail-field-label" style={{ paddingTop: 2 }}>元数据</div>
            <div className="detail-field-value">
              <div className="meta-line">
                创建于 {createdDate} · 最后修改 {updatedDate}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 快速追加备注输入框（详情页免编辑模式）：Enter 提交，Shift+Enter 换行 */
function QuickNoteInput({
  itemId,
  onAppended,
}: {
  itemId: string;
  onAppended: (item: Item) => void;
}) {
  const refreshItems = useVault((s) => s.refreshItems);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const note = text.trim();
    if (!note || busy) return;
    setBusy(true);
    try {
      const label = new Date().toLocaleString("zh-CN", {
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit",
      });
      const ok = await api.addQuickNote(itemId, note, label);
      if (ok) {
        setText("");
        const updated = await api.getItem(itemId);
        if (updated) onAppended(updated);
        await refreshItems();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="quick-note">
      <div className="quick-note-editor">
        <MarkdownNotesField
          value={text}
          onChange={setText}
          rows={3}
          placeholder="快速追加备注（Enter 发送，Shift+Enter 换行）— 支持 Markdown 与 ||保护|| 语法"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          disabled={busy}
        />
      </div>
      <button
        type="button"
        className="pm-btn pm-btn-secondary pm-btn-sm"
        onClick={submit}
        disabled={busy || !text.trim()}
        title="追加到备注末尾（带时间戳）"
      >
        <Plus size={13} />
        <span>追加</span>
      </button>
    </div>
  );
}

/** 自定义类型详情视图：按 field_defs 渲染字段值，protected 字段默认掩码 */
function CustomTypeDetailSection({
  type,
  values,
}: {
  type: CustomType;
  values: Record<string, unknown>;
}) {
  const [visible, setVisible] = useState<Set<string>>(new Set());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const toggle = (key: string) =>
    setVisible((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const copyValue = async (key: string, text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      /* ignore */
    }
  };

  const formatValue = (f: FieldDef): string => {
    const v = values[f.key];
    if (v === null || v === undefined || v === "") return "";
    if (f.type === "BOOLEAN") return v ? "是" : "否";
    if (f.type === "MULTISELECT") {
      return Array.isArray(v) ? (v as string[]).join("、") : String(v);
    }
    return String(v);
  };

  return (
    <div className="detail-section">
      <div className="detail-section-title">{type.name}</div>
      {type.field_defs.map((f) => {
        const text = formatValue(f);
        const isProtected = f.display === "protected";
        const isVisible = visible.has(f.key);
        return (
          <div className="detail-field-row" key={f.key}>
            <div className="detail-field-label">{f.label}</div>
            <div className={`detail-field-value${isProtected ? " password-dots" : ""}`}>
              {!text ? (
                <span style={{ color: "var(--pm-ink-3)" }}>—</span>
              ) : isProtected && !isVisible ? (
                "●".repeat(Math.min(text.length, 20))
              ) : (
                text
              )}
            </div>
            <div className="detail-field-actions">
              {isProtected && text && (
                <button
                  type="button"
                  className="pm-icon-btn pm-icon-btn-sm"
                  title={isVisible ? `隐藏${f.label}` : `显示${f.label}`}
                  aria-label={isVisible ? `隐藏${f.label}` : `显示${f.label}`}
                  onClick={() => toggle(f.key)}
                >
                  {isVisible ? <EyeOff /> : <Eye />}
                </button>
              )}
              {text && (
                <button
                  type="button"
                  className="pm-icon-btn pm-icon-btn-sm"
                  title={`复制${f.label}`}
                  aria-label={`复制${f.label}`}
                  onClick={() => copyValue(f.key, text)}
                >
                  {copiedKey === f.key ? <Check /> : <Copy />}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** API Token 详情视图：展示服务商、API Key、Base URL、模型等字段 */
function ApiTokenDetailSection({
  token, apiKey, showPassword, onToggleShow, copied, onCopy,
}: {
  token: ApiTokenData;
  apiKey: string | null;
  showPassword: boolean;
  onToggleShow: () => void;
  copied: "user" | "pass" | "token" | "model" | "baseurl" | null;
  onCopy: (text: string, kind: "user" | "pass" | "token" | "model" | "baseurl") => void;
}) {
  const preset = token.provider ? getProviderPreset(token.provider) : undefined;

  return (
    <div className="detail-section">
      <div className="detail-section-title">API Token 信息</div>

      {token.provider && (
        <div className="detail-field-row">
          <div className="detail-field-label">服务商</div>
          <div className="detail-field-value">
            <span className="pm-tag pm-tag-success">
              <Sparkles />
              {preset?.name || token.provider}
            </span>
          </div>
        </div>
      )}

      {apiKey && (
        <div className="detail-field-row">
          <div className="detail-field-label">API Key</div>
          <div className="detail-field-value password-dots">
            {showPassword ? (
              <span className="pm-text-mono" style={{ letterSpacing: 0, wordBreak: "break-all" }}>
                {apiKey}
              </span>
            ) : (
              "●".repeat(Math.min(apiKey.length, 24))
            )}
          </div>
          <div className="detail-field-actions">
            <button
              type="button"
              className="pm-icon-btn pm-icon-btn-sm"
              title={showPassword ? "隐藏 Key" : "显示 Key"}
              aria-label={showPassword ? "隐藏 Key" : "显示 Key"}
              onClick={onToggleShow}
            >
              {showPassword ? <EyeOff /> : <Eye />}
            </button>
            <button
              type="button"
              className="pm-icon-btn pm-icon-btn-sm"
              title="复制 API Key"
              aria-label="复制 API Key"
              onClick={() => onCopy(apiKey, "token")}
            >
              {copied === "token" ? <Check /> : <Copy />}
            </button>
          </div>
        </div>
      )}

      {token.base_url && (
        <div className="detail-field-row">
          <div className="detail-field-label">Base URL</div>
          <div className="detail-field-value pm-text-mono pm-text-xs" style={{ wordBreak: "break-all" }}>
            {token.base_url}
          </div>
          <div className="detail-field-actions">
            <button
              type="button"
              className="pm-icon-btn pm-icon-btn-sm"
              title="复制 Base URL"
              aria-label="复制 Base URL"
              onClick={() => onCopy(token.base_url || "", "baseurl")}
            >
              {copied === "baseurl" ? <Check /> : <Copy />}
            </button>
          </div>
        </div>
      )}

      {token.default_model && (
        <div className="detail-field-row">
          <div className="detail-field-label">默认模型</div>
          <div className="detail-field-value pm-text-mono pm-text-xs">
            {token.default_model}
          </div>
          <div className="detail-field-actions">
            <button
              type="button"
              className="pm-icon-btn pm-icon-btn-sm"
              title="复制模型名"
              aria-label="复制模型名"
              onClick={() => onCopy(token.default_model || "", "model")}
            >
              {copied === "model" ? <Check /> : <Copy />}
            </button>
          </div>
        </div>
      )}

      {token.organization && (
        <div className="detail-field-row">
          <div className="detail-field-label">组织 ID</div>
          <div className="detail-field-value pm-text-mono pm-text-xs">{token.organization}</div>
        </div>
      )}

      {token.project_id && (
        <div className="detail-field-row">
          <div className="detail-field-label">项目 ID</div>
          <div className="detail-field-value pm-text-mono pm-text-xs">{token.project_id}</div>
        </div>
      )}

      {token.api_version && (
        <div className="detail-field-row">
          <div className="detail-field-label">API 版本</div>
          <div className="detail-field-value pm-text-mono pm-text-xs">{token.api_version}</div>
        </div>
      )}
    </div>
  );
}

interface EditorProps {
  itemId: string | null;
}

/** 通用自定义字段值（键 -> 任意 JSON 值） */
type CustomFieldValues = Record<string, unknown>;

export function ItemEditor({ itemId }: EditorProps) {
  const refreshItems = useVault((s) => s.refreshItems);
  const stopEdit = useVault((s) => s.stopEdit);
  const categories = useVault((s) => s.categories);
  const allItems = useVault((s) => s.items);
  // 已有标签池：从所有条目聚合（新标签直接输入创建）
  const allTags = useMemo(
    () => Array.from(new Set(allItems.flatMap((it) => it.tags ?? []))).sort((a, b) => a.localeCompare(b)),
    [allItems],
  );

  // 可用条目类型：list_custom_types 返回（含预置 login/api_token 与用户自定义）
  const [types, setTypes] = useState<CustomType[]>([]);
  useEffect(() => {
    api.listCustomTypes().then((list) => {
      setTypes(list.map((t) => ({
        id: t.id,
        name: t.name,
        icon: t.icon,
        color: t.color,
        field_defs: t.field_defs,
        builtin: t.builtin,
        sort_order: t.sort_order,
        created_at: t.created_at,
        updated_at: t.updated_at,
      })));
    }).catch(() => setTypes([]));
  }, []);

  // 类型选择：pre-defined login / api_token / 自定义 type_id
  const [typeId, setTypeId] = useState<string>("login");
  // 旧的 categoryId 保留作为「分类」下拉（与类型解耦）
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // 动态字段值（按 field_defs 的 key 存）
  const [fieldValues, setFieldValues] = useState<CustomFieldValues>({});
  // 用于字段显示/隐藏的开关
  const [visibleKeys, setVisibleKeys] = useState<Set<string>>(new Set());

  // 当前选中类型的 field_defs
  const currentType = useMemo(() => types.find((t) => t.id === typeId), [types, typeId]);
  const isBuiltinLogin = typeId === "login";
  const isBuiltinApiToken = typeId === "api_token";

  // 切类型时初始化字段默认值
  useEffect(() => {
    if (!currentType) return;
    const init: CustomFieldValues = {};
    for (const f of currentType.field_defs) {
      if (f.default_value !== null && f.default_value !== undefined) {
        init[f.key] = f.default_value;
      } else if (f.type === "BOOLEAN") {
        init[f.key] = false;
      } else if (f.type === "MULTISELECT") {
        init[f.key] = [];
      } else {
        init[f.key] = "";
      }
    }
    setFieldValues(init);
    setVisibleKeys(new Set());
  }, [currentType?.id]);

  // 加载已有条目：根据 type_id 恢复 field_values
  useEffect(() => {
    setError("");
    if (itemId) {
      api.getItem(itemId).then((item) => {
        if (item) {
          const inferredType = item.type_id
            || (isApiToken(item.category_id) ? "api_token" : "login");
          setTypeId(inferredType);
          setCategoryId(item.category_id ?? null);
          setTags(item.tags ?? []);
          setTitle(item.title);
          setNotes(item.notes || "");
          // 把现有条目的固定字段 + custom_fields 平铺成 fieldValues
          const cf = (item.custom_fields ?? {}) as Record<string, unknown>;
          const init: CustomFieldValues = { ...cf };
          // 旧固定字段优先（兼容旧数据）
          if (item.url && !init.url) init.url = item.url;
          if (item.username && !init.username) init.username = item.username;
          if (item.password && !init.password && !init.api_key) init.password = item.password;
          if (item.totp_secret && !init.totp_secret) init.totp_secret = item.totp_secret;
          setFieldValues(init);
        }
      });
    } else {
      setTypeId("login");
      setCategoryId(null);
      setTags([]);
      setTitle("");
      setNotes("");
      setFieldValues({});
      setVisibleKeys(new Set());
    }
  }, [itemId]);

  // 服务商切换时回填 base_url / default_model（仅 api_token 类型）
  useEffect(() => {
    if (!isBuiltinApiToken) return;
    const provider = (fieldValues.provider as string) || "";
    if (!provider) return;
    const preset = getProviderPreset(provider);
    if (preset) {
      setFieldValues((v) => ({
        ...v,
        base_url: v.base_url || preset.base_url || "",
        default_model: v.default_model || preset.default_model || "",
      }));
    }
  }, [isBuiltinApiToken, fieldValues.provider]);

  const setField = (key: string, value: unknown) => {
    setFieldValues((v) => ({ ...v, [key]: value }));
  };

  const toggleVisible = (key: string) => {
    setVisibleKeys((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const generatePassword = () => {
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*";
    let p = "";
    const buf = new Uint32Array(20);
    crypto.getRandomValues(buf);
    for (let i = 0; i < 20; i++) p += chars[buf[i] % chars.length];
    setField("password", p);
  };

  const generateApiKey = () => {
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let k = "";
    const buf = new Uint32Array(48);
    crypto.getRandomValues(buf);
    for (let i = 0; i < 48; i++) k += chars[buf[i] % chars.length];
    setField("api_key", `sk-${k}`);
  };

  const handleSave = async () => {
    setError("");
    if (!title.trim()) {
      setError("标题不能为空");
      return;
    }
    if (!currentType) {
      setError("类型未加载");
      return;
    }
    // 必填校验
    for (const f of currentType.field_defs) {
      if (!f.required) continue;
      const v = fieldValues[f.key];
      if (v === undefined || v === null || v === "") {
        setError(`${f.label} 不能为空`);
        return;
      }
    }
    setLoading(true);
    try {
      // api_token 类型强制对齐 category_id（详情视图/同步按 category_id 判定 API Token）
      const effectiveCategoryId = isBuiltinApiToken ? "api_token" : categoryId;
      // 固定列 + custom_fields 拆分
      const url = (fieldValues.url as string) || null;
      const username = (fieldValues.username as string) || null;
      // 登录密码的 password / API Token 的 api_key 都进 items.password（加密）
      const password = ((fieldValues.password ?? fieldValues.api_key) as string) || null;
      const totp_secret = (fieldValues.totp_secret as string) || null;
      // 自定义字段剩余的全进 custom_fields
      const customFields: Record<string, unknown> = { ...fieldValues };
      delete customFields.url;
      delete customFields.username;
      delete customFields.password;
      delete customFields.totp_secret;
      if (isBuiltinApiToken) {
        // API Token 兼容旧读取：api_key 仍写进 custom_fields 用于 detail 视图
        customFields.api_key = password;
      }

      if (itemId) {
        const existing = await api.getItem(itemId);
        if (existing) {
          await api.updateItem({
            ...existing,
            title: title.trim(),
            url,
            username: isBuiltinLogin ? username : null,
            password,
            notes: notes || null,
            totp_secret,
            category_id: effectiveCategoryId,
            type_id: typeId,
            tags,
            custom_fields: customFields,
          });
        }
      } else {
        await api.addItem({
          title: title.trim(),
          url: url || undefined,
          username: isBuiltinLogin ? (username || undefined) : undefined,
          password: password || undefined,
          notes: notes || undefined,
          totp_secret: totp_secret || undefined,
          category_id: effectiveCategoryId || undefined,
          type_id: typeId,
          tags,
          custom_fields: customFields as ApiTokenData,
        });
      }
      await refreshItems();
      stopEdit();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!itemId) return;
    if (!confirm("确认删除该条目？")) return;
    await api.deleteItem(itemId);
    await refreshItems();
    stopEdit();
  };

  return (
    <div className="detail-pane">
      <div className="editor-form">
        <div className="editor-form-body pm-scroll">
          {/* 类型下拉：预置（login/api_token） + 用户自定义 */}
          <div className="editor-field">
            <label className="editor-field-label">条目类型</label>
            <select
              className="pm-select"
              value={typeId}
              onChange={(e) => setTypeId(e.target.value)}
              style={{ width: "100%" }}
            >
              {types.length === 0 && <option value="login">登录密码</option>}
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}{t.builtin ? "（预置）" : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="editor-field">
            <label className="editor-field-label">分类</label>
            <select
              className="pm-select"
              value={categoryId ?? ""}
              onChange={(e) => setCategoryId(e.target.value || null)}
              style={{ width: "100%" }}
            >
              <option value="">未归类</option>
              {flattenCategories(categories.filter((c) => c.is_system), null, 0).map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
          </div>

          {/* 标签：快速选择已有标签，输入关键字匹配，Enter 创建新标签 */}
          <div className="editor-field">
            <label className="editor-field-label">标签 <span className="pm-text-xs pm-text-ink-3">（可选，多选）</span></label>
            <TagInput value={tags} onChange={setTags} allTags={allTags} />
          </div>

          <div className="editor-field">
            <label className="editor-field-label">标题</label>
            <input
              className="pm-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={isBuiltinApiToken ? "例如 OpenAI API Key" : "例如 GitHub"}
              autoFocus
            />
          </div>

          {/* 动态字段渲染：按 field_defs 顺序 */}
          {currentType?.field_defs.map((f) => (
            <DynamicField
              key={f.key}
              def={f}
              value={fieldValues[f.key]}
              visible={visibleKeys.has(f.key)}
              onToggleVisible={() => toggleVisible(f.key)}
              onChange={(v) => setField(f.key, v)}
              onGeneratePassword={f.key === "password" ? generatePassword : undefined}
              onGenerateApiKey={f.key === "api_key" ? generateApiKey : undefined}
              isApiToken={isBuiltinApiToken}
            />
          ))}

          <div className="editor-field">
            <label className="editor-field-label">备注 <span className="pm-text-xs pm-text-ink-3">（支持 Markdown）</span></label>
            <MarkdownNotesField value={notes} onChange={setNotes} />
          </div>

          {error && <p className="unlock-error">{error}</p>}
        </div>

        <div className="editor-actions">
          <div>
            {itemId && (
              <button
                type="button"
                className="pm-btn pm-btn-ghost"
                onClick={handleDelete}
                style={{ color: "var(--pm-state-error)" }}
              >
                <Trash2 />
                <span>删除</span>
              </button>
            )}
          </div>
          <div style={{ display: "flex", gap: "var(--pm-s-2)" }}>
            <button
              type="button"
              className="pm-btn pm-btn-secondary"
              onClick={stopEdit}
            >
              <ArrowLeft />
              <span>取消</span>
            </button>
            <button
              type="button"
              className="pm-btn pm-btn-primary"
              onClick={handleSave}
              disabled={loading || !title.trim()}
            >
              <Check />
              <span>保存</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 按字段定义渲染单个字段 */
function DynamicField({
  def,
  value,
  visible,
  onToggleVisible,
  onChange,
  onGeneratePassword,
  onGenerateApiKey,
  isApiToken,
}: {
  def: FieldDef;
  value: unknown;
  visible: boolean;
  onToggleVisible: () => void;
  onChange: (v: unknown) => void;
  onGeneratePassword?: () => void;
  onGenerateApiKey?: () => void;
  isApiToken: boolean;
}) {
  const label = (
    <label className="editor-field-label">
      {def.label}
      {def.required && <span style={{ color: "var(--pm-state-error)", marginLeft: 2 }}>*</span>}
    </label>
  );
  const strValue = (value as string) ?? "";
  const boolValue = (value as boolean) ?? false;
  const arrValue = (value as string[]) ?? [];
  const isProtected = def.display === "protected";
  const inputType = isProtected && !visible ? "password" : "text";

  switch (def.type as FieldType) {
    case "PASSWORD":
    case "SECRET":
    case "TEXT":
    case "EMAIL":
    case "PHONE":
    case "URL": {
      const isPassword = def.type === "PASSWORD";
      const isSecret = def.type === "SECRET";
      const inputTypeAttr = isPassword || isSecret ? inputType : (def.type === "EMAIL" ? "email" : def.type === "URL" ? "url" : def.type === "PHONE" ? "tel" : "text");
      return (
        <div className="editor-field" key={def.key}>
          {label}
          <div className="editor-password-row">
            <input
              type={inputTypeAttr}
              className="pm-input"
              value={strValue}
              onChange={(e) => onChange(e.target.value)}
              placeholder={def.placeholder ?? undefined}
              spellCheck={false}
              style={{ fontFamily: (isPassword || isSecret) && visible ? "var(--pm-font-mono)" : undefined }}
            />
            {(isPassword || isSecret) && (
              <button
                type="button"
                className="pm-icon-btn"
                title={visible ? "隐藏" : "显示"}
                onClick={onToggleVisible}
              >
                {visible ? <EyeOff /> : <Eye />}
              </button>
            )}
            {onGeneratePassword && (
              <button type="button" className="pm-icon-btn" title="生成密码" onClick={onGeneratePassword}>
                <KeyRound />
              </button>
            )}
            {onGenerateApiKey && (
              <button type="button" className="pm-icon-btn" title="生成 Key" onClick={onGenerateApiKey}>
                <Sparkles />
              </button>
            )}
          </div>
          {/* API Token 服务商特殊处理：在 base_url 处给出预设提示 */}
          {isApiToken && def.key === "base_url" && <PresetHint fieldKey="base_url" value={strValue} />}
          {isApiToken && def.key === "default_model" && <PresetHint fieldKey="default_model" value={strValue} />}
        </div>
      );
    }
    case "NUMBER":
      return (
        <div className="editor-field" key={def.key}>
          {label}
          <input
            type="number"
            className="pm-input"
            value={strValue}
            onChange={(e) => onChange(e.target.value)}
            placeholder={def.placeholder ?? undefined}
          />
        </div>
      );
    case "BOOLEAN":
      return (
        <div className="editor-field" key={def.key}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={boolValue}
              onChange={(e) => onChange(e.target.checked)}
            />
            <span>{def.label}</span>
          </label>
        </div>
      );
    case "DATE":
      return (
        <div className="editor-field" key={def.key}>
          {label}
          <input
            type="date"
            className="pm-input"
            value={strValue}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      );
    case "DATETIME":
      return (
        <div className="editor-field" key={def.key}>
          {label}
          <input
            type="datetime-local"
            className="pm-input"
            value={strValue}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      );
    case "SELECT":
      return (
        <div className="editor-field" key={def.key}>
          {label}
          <select
            className="pm-select"
            value={strValue}
            onChange={(e) => onChange(e.target.value)}
            style={{ width: "100%" }}
          >
            <option value="">请选择</option>
            {(def.options ?? []).map((opt) => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
        </div>
      );
    case "MULTISELECT": {
      const opts = def.options ?? [];
      return (
        <div className="editor-field" key={def.key}>
          {label}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {opts.map((opt) => {
              const checked = arrValue.includes(opt);
              return (
                <label
                  key={opt}
                  style={{
                    display: "inline-flex", alignItems: "center", gap: 4,
                    padding: "4px 8px", borderRadius: 4, cursor: "pointer",
                    background: checked ? "var(--pm-accent)" : "var(--pm-surface)",
                    color: checked ? "#fff" : "var(--pm-ink)",
                    border: `1px solid ${checked ? "var(--pm-accent)" : "var(--pm-line)"}`,
                    fontSize: 12,
                  }}
                >
                  <input
                    type="checkbox"
                    style={{ display: "none" }}
                    checked={checked}
                    onChange={() => {
                      const next = checked
                        ? arrValue.filter((x) => x !== opt)
                        : [...arrValue, opt];
                      onChange(next);
                    }}
                  />
                  {opt}
                </label>
              );
            })}
          </div>
        </div>
      );
    }
    case "REF_ITEM":
      return (
        <div className="editor-field" key={def.key}>
          {label}
          <input
            className="pm-input"
            value={strValue}
            onChange={(e) => onChange(e.target.value)}
            placeholder="条目 ID（暂不支持选择器）"
            spellCheck={false}
          />
        </div>
      );
    default:
      return null;
  }
}

/** API Token 服务商预设提示（在 base_url / default_model 字段下方显示） */
function PresetHint({ fieldKey, value }: { fieldKey: "base_url" | "default_model"; value: string }) {
  // 简化：直接列出当前已填值；预设自动填充在 useEffect 处理
  if (!value) return null;
  return (
    <div className="pm-text-xs pm-text-ink-3" style={{ marginTop: 4 }}>
      {fieldKey === "base_url" ? `当前: ${value}` : `推荐: ${value}`}
    </div>
  );
}

/** 将分类树拍平为缩进选项列表（用于编辑器的分类下拉框） */
function flattenCategories(
  cats: Category[],
  parentId: string | null,
  depth: number,
): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  for (const c of cats) {
    if ((c.parent_id ?? null) !== parentId) continue;
    out.push({ id: c.id, label: `${"　".repeat(depth)}${c.name}` });
    out.push(...flattenCategories(cats, c.id, depth + 1));
  }
  return out;
}

function safeHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function formatTime(ts: number): string {
  if (!ts) return "未知";
  const d = new Date(ts * 1000);
  const now = Date.now();
  const diff = now - d.getTime();
  const day = 24 * 60 * 60 * 1000;
  if (diff < day) return "今天";
  if (diff < 2 * day) return "昨天";
  if (diff < 7 * day) return `${Math.floor(diff / day)} 天前`;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}
