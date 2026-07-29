import { useEffect, useState } from "react";
import {
  Star, Pencil, ExternalLink, KeyRound, Copy, Eye, EyeOff,
  Check, Trash2, ArrowLeft, Bot, Sparkles,
} from "lucide-react";
import {
  api, type Item, type ItemCategory, type ApiTokenData,
  API_PROVIDER_PRESETS, getProviderPreset, isApiToken,
} from "../lib/tauri";
import { useVault } from "../stores/vault";
import { Favicon } from "./Favicon";

interface Props {
  itemId: string | null;
}

export function ItemDetail({ itemId }: Props) {
  const refreshItems = useVault((s) => s.refreshItems);
  const startEdit = useVault((s) => s.startEdit);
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
  const token = isApiToken(item.category_id) ? (item.custom_fields || {}) as ApiTokenData : null;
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
        {token ? (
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
          <div className="detail-field-row" style={{ alignItems: "flex-start", paddingTop: 8 }}>
            <div className="detail-field-label" style={{ paddingTop: 2 }}>备注</div>
            <div className="detail-field-value">
              {item.notes ? (
                <div className="notes-text">{item.notes}</div>
              ) : (
                <span style={{ color: "var(--pm-ink-3)" }}>无</span>
              )}
            </div>
          </div>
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

export function ItemEditor({ itemId }: EditorProps) {
  const refreshItems = useVault((s) => s.refreshItems);
  const stopEdit = useVault((s) => s.stopEdit);
  const [category, setCategory] = useState<ItemCategory>("login");
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [notes, setNotes] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // API Token 字段
  const [provider, setProvider] = useState<string>("openai");
  const [baseUrl, setBaseUrl] = useState("");
  const [defaultModel, setDefaultModel] = useState("");
  const [organization, setOrganization] = useState("");
  const [projectId, setProjectId] = useState("");
  const [apiVersion, setApiVersion] = useState("");

  useEffect(() => {
    setError("");
    if (itemId) {
      api.getItem(itemId).then((item) => {
        if (item) {
          const isToken = isApiToken(item.category_id);
          setCategory(isToken ? "api_token" : "login");
          setTitle(item.title);
          setUrl(item.url || "");
          setUsername(item.username || "");
          setPassword(item.password || "");
          setNotes(item.notes || "");
          if (isToken && item.custom_fields) {
            const cf = item.custom_fields as ApiTokenData;
            setProvider(cf.provider || "openai");
            setBaseUrl(cf.base_url || "");
            setDefaultModel(cf.default_model || "");
            setOrganization(cf.organization || "");
            setProjectId(cf.project_id || "");
            setApiVersion(cf.api_version || "");
          }
        }
      });
    } else {
      setTitle(""); setUrl(""); setUsername(""); setPassword(""); setNotes("");
      setProvider("openai"); setBaseUrl(""); setDefaultModel("");
      setOrganization(""); setProjectId(""); setApiVersion("");
      setCategory("login");
    }
  }, [itemId]);

  /** 切换服务商时自动填充 base_url 和 default_model */
  const handleProviderChange = (newProvider: string) => {
    setProvider(newProvider);
    const preset = getProviderPreset(newProvider);
    if (preset) {
      if (preset.base_url) setBaseUrl(preset.base_url);
      if (preset.default_model) setDefaultModel(preset.default_model);
    }
  };

  const handleSave = async () => {
    setError("");
    if (!title.trim()) {
      setError("标题不能为空");
      return;
    }
    if (category === "api_token" && !password.trim()) {
      setError("API Key 不能为空");
      return;
    }
    setLoading(true);
    try {
      if (itemId) {
        const existing = await api.getItem(itemId);
        if (existing) {
          const customFields: ApiTokenData | null = category === "api_token" ? {
            provider,
            base_url: baseUrl.trim() || undefined,
            default_model: defaultModel.trim() || undefined,
            organization: organization.trim() || undefined,
            project_id: projectId.trim() || undefined,
            api_version: apiVersion.trim() || undefined,
          } : null;

          await api.updateItem({
            ...existing,
            title: title.trim(),
            url: url.trim() || null,
            username: category === "login" ? (username.trim() || null) : null,
            password: password || null,
            notes: notes || null,
            category_id: category === "api_token" ? "api_token" : null,
            custom_fields: customFields,
          });
        }
      } else {
        const customFields: ApiTokenData | undefined = category === "api_token" ? {
          provider,
          base_url: baseUrl.trim() || undefined,
          default_model: defaultModel.trim() || undefined,
          organization: organization.trim() || undefined,
          project_id: projectId.trim() || undefined,
          api_version: apiVersion.trim() || undefined,
        } : undefined;

        await api.addItem({
          title: title.trim(),
          url: url.trim() || undefined,
          username: category === "login" ? (username.trim() || undefined) : undefined,
          password: password || undefined,
          notes: notes || undefined,
          category_id: category === "api_token" ? "api_token" : undefined,
          custom_fields: customFields,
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

  const generatePassword = () => {
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*";
    let p = "";
    const buf = new Uint32Array(20);
    crypto.getRandomValues(buf);
    for (let i = 0; i < 20; i++) p += chars[buf[i] % chars.length];
    setPassword(p);
  };

  /** 生成 API Key 格式的字符串（前缀 + 32位 hex） */
  const generateApiKey = () => {
    const buf = new Uint8Array(32);
    crypto.getRandomValues(buf);
    const hex = Array.from(buf).map((b) => b.toString(16).padStart(2, "0")).join("");
    const prefix = provider === "openai" ? "sk-" :
                   provider === "anthropic" ? "sk-ant-" :
                   provider === "zhipu" ? "" :
                   "";
    setPassword(`${prefix}${hex}`);
    setShowPassword(true);
  };

  const currentPreset = getProviderPreset(provider);

  return (
    <div className="detail-pane">
      <div className="editor-form">
        <div className="editor-form-body pm-scroll">
          {/* 类型切换 */}
          <div className="editor-field">
            <label className="editor-field-label">条目类型</label>
            <div className="editor-type-switch">
              <button
                type="button"
                className={`editor-type-btn${category === "login" ? " is-active" : ""}`}
                onClick={() => setCategory("login")}
              >
                <KeyRound size={14} />
                <span>登录密码</span>
              </button>
              <button
                type="button"
                className={`editor-type-btn${category === "api_token" ? " is-active" : ""}`}
                onClick={() => setCategory("api_token")}
              >
                <Bot size={14} />
                <span>API Token</span>
              </button>
            </div>
          </div>

          <div className="editor-field">
            <label className="editor-field-label">标题</label>
            <input
              className="pm-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={category === "api_token" ? "例如 OpenAI API Key" : "例如 GitHub"}
              autoFocus
            />
          </div>

          {category === "login" && (
            <>
              <div className="editor-field">
                <label className="editor-field-label">网址</label>
                <input
                  className="pm-input"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://example.com"
                  spellCheck={false}
                />
              </div>

              <div className="editor-field">
                <label className="editor-field-label">用户名</label>
                <input
                  className="pm-input"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="user@example.com"
                  spellCheck={false}
                />
              </div>

              <div className="editor-field">
                <label className="editor-field-label">密码</label>
                <div className="editor-password-row">
                  <input
                    type={showPassword ? "text" : "password"}
                    className="pm-input"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="输入或生成密码"
                    spellCheck={false}
                    style={{ fontFamily: showPassword ? "var(--pm-font-mono)" : undefined }}
                  />
                  <button
                    type="button"
                    className="pm-icon-btn"
                    title={showPassword ? "隐藏密码" : "显示密码"}
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? <EyeOff /> : <Eye />}
                  </button>
                  <button
                    type="button"
                    className="pm-icon-btn"
                    title="生成密码"
                    onClick={generatePassword}
                  >
                    <KeyRound />
                  </button>
                </div>
              </div>
            </>
          )}

          {category === "api_token" && (
            <>
              <div className="editor-field">
                <label className="editor-field-label">服务商</label>
                <select
                  className="pm-select"
                  value={provider}
                  onChange={(e) => handleProviderChange(e.target.value)}
                  style={{ width: "100%" }}
                >
                  {API_PROVIDER_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>

              <div className="editor-field">
                <label className="editor-field-label">API Key</label>
                <div className="editor-password-row">
                  <input
                    type={showPassword ? "text" : "password"}
                    className="pm-input"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="sk-..."
                    spellCheck={false}
                    style={{ fontFamily: showPassword ? "var(--pm-font-mono)" : undefined }}
                  />
                  <button
                    type="button"
                    className="pm-icon-btn"
                    title={showPassword ? "隐藏 Key" : "显示 Key"}
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? <EyeOff /> : <Eye />}
                  </button>
                  <button
                    type="button"
                    className="pm-icon-btn"
                    title="生成随机 Key（用于测试）"
                    onClick={generateApiKey}
                  >
                    <Sparkles />
                  </button>
                </div>
              </div>

              <div className="editor-field">
                <label className="editor-field-label">Base URL</label>
                <input
                  className="pm-input"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.example.com/v1"
                  spellCheck={false}
                />
                {currentPreset?.base_url && (
                  <div className="pm-text-xs pm-text-ink-3" style={{ marginTop: 4 }}>
                    默认: {currentPreset.base_url}
                  </div>
                )}
              </div>

              <div className="editor-field">
                <label className="editor-field-label">默认模型</label>
                <input
                  className="pm-input pm-text-mono"
                  value={defaultModel}
                  onChange={(e) => setDefaultModel(e.target.value)}
                  placeholder="如 gpt-4o-mini"
                  spellCheck={false}
                />
                {currentPreset?.default_model && (
                  <div className="pm-text-xs pm-text-ink-3" style={{ marginTop: 4 }}>
                    推荐: {currentPreset.default_model}
                  </div>
                )}
              </div>

              {currentPreset?.needs_org && (
                <div className="editor-field">
                  <label className="editor-field-label">组织 ID（可选）</label>
                  <input
                    className="pm-input pm-text-mono"
                    value={organization}
                    onChange={(e) => setOrganization(e.target.value)}
                    placeholder="org-..."
                    spellCheck={false}
                  />
                </div>
              )}

              {currentPreset?.needs_project && (
                <div className="editor-field">
                  <label className="editor-field-label">项目 ID（可选）</label>
                  <input
                    className="pm-input pm-text-mono"
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    placeholder="proj_..."
                    spellCheck={false}
                  />
                </div>
              )}

              {currentPreset?.needs_api_version && (
                <div className="editor-field">
                  <label className="editor-field-label">API 版本</label>
                  <input
                    className="pm-input pm-text-mono"
                    value={apiVersion}
                    onChange={(e) => setApiVersion(e.target.value)}
                    placeholder="如 2024-02-15-preview"
                    spellCheck={false}
                  />
                </div>
              )}
            </>
          )}

          <div className="editor-field">
            <label className="editor-field-label">备注</label>
            <textarea
              className="editor-textarea"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={4}
              placeholder="可选的笔记..."
            />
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
