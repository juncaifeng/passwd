import { useEffect, useState, useCallback, useRef } from "react";
import {
  Plus, RefreshCw, Search, Copy, ExternalLink, Pencil, Trash2,
  AlertTriangle, KeyRound, Check,
} from "lucide-react";
import { useVault } from "../stores/vault";
import { Titlebar } from "../components/Titlebar";
import {
  api,
  type TotpEntrySummary,
  type TotpEntry,
  type TotpCodeResult,
  type AddTotpRequest,
} from "../lib/tauri";

export function Totp() {
  const setView = useVault((s) => s.setView);
  const [entries, setEntries] = useState<TotpEntrySummary[]>([]);
  const [filtered, setFiltered] = useState<TotpEntrySummary[]>([]);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<TotpEntry | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await api.listTotp();
      setEntries(list);
      if (!selectedId && list.length > 0) {
        setSelectedId(list[0].id);
      }
    } catch (e: any) {
      setError(String(e?.message ?? e));
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // 搜索过滤
  useEffect(() => {
    if (!search.trim()) {
      setFiltered(entries);
    } else {
      const q = search.toLowerCase();
      setFiltered(entries.filter((e) =>
        e.issuer.toLowerCase().includes(q) ||
        e.account.toLowerCase().includes(q)
      ));
    }
  }, [entries, search]);

  // 当选中条目被删除后回退到第一个
  useEffect(() => {
    if (selectedId && !entries.some((e) => e.id === selectedId)) {
      setSelectedId(entries[0]?.id ?? null);
    }
  }, [entries, selectedId]);

  const handleAdd = () => {
    setEditingEntry(null);
    setEditorOpen(true);
  };

  const handleEdit = async (id: string) => {
    try {
      const e = await api.getTotp(id);
      if (e) {
        setEditingEntry(e);
        setEditorOpen(true);
      }
    } catch (err: any) {
      setError(String(err?.message ?? err));
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("确定删除此验证码条目？")) return;
    try {
      await api.deleteTotp(id);
      await refresh();
    } catch (e: any) {
      setError(String(e?.message ?? e));
    }
  };

  return (
    <div className="app-window">
      <Titlebar
        variant="totp"
        title="验证码"
        onBack={() => setView("main")}
        onNew={handleAdd}
        onSync={refresh}
      />
      <div className="app-body">
        {/* ===== 左侧：TOTP 列表 ===== */}
        <div className="totp-list-pane">
          <div className="totp-search-bar">
            <div className="totp-search-wrap">
              <Search size={14} color="var(--pm-ink-3)" />
              <input
                type="text"
                placeholder="搜索验证码..."
                aria-label="搜索验证码"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          {error && (
            <div className="totp-error">
              <AlertTriangle size={12} />
              <span>{error}</span>
            </div>
          )}

          <div className="totp-list pm-scroll">
            {loading && entries.length === 0 && (
              <div className="totp-list-empty">
                <RefreshCw size={20} className="spinning" />
                <span>加载中…</span>
              </div>
            )}
            {!loading && filtered.length === 0 && (
              <div className="totp-list-empty">
                <KeyRound size={20} />
                <span>{search ? "没有匹配的验证码" : "暂无验证码，点击右上角添加"}</span>
              </div>
            )}
            {filtered.map((e) => (
              <TotpListItem
                key={e.id}
                entry={e}
                selected={e.id === selectedId}
                onSelect={() => setSelectedId(e.id)}
              />
            ))}
          </div>
        </div>

        {/* ===== 右侧：详情 ===== */}
        <div className="totp-detail-pane">
          {selectedId ? (
            <TotpDetail
              id={selectedId}
              onEdit={() => handleEdit(selectedId)}
              onDelete={() => handleDelete(selectedId)}
            />
          ) : (
            <div className="totp-detail-empty">
              <KeyRound size={48} />
              <div className="pm-text-sm">选择左侧的验证码查看详情</div>
            </div>
          )}
        </div>
      </div>

      {editorOpen && (
        <TotpEditor
          entry={editingEntry}
          onClose={() => setEditorOpen(false)}
          onSaved={async () => {
            setEditorOpen(false);
            await refresh();
          }}
        />
      )}
    </div>
  );
}

// ===== 列表项（含小倒计时环）=====
function TotpListItem({ entry, selected, onSelect }: {
  entry: TotpEntrySummary;
  selected: boolean;
  onSelect: () => void;
}) {
  const [code, setCode] = useState<TotpCodeResult | null>(null);
  const timerRef = useRef<number | null>(null);

  const fetchCode = useCallback(async () => {
    try {
      const c = await api.generateTotpCode(entry.id);
      setCode(c);
    } catch {
      // 忽略
    }
  }, [entry.id]);

  useEffect(() => {
    fetchCode();
    // 每 1 秒拉一次（后端会返回新的 code 当周期切换）
    timerRef.current = window.setInterval(fetchCode, 1000);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [fetchCode]);

  const period = code?.period ?? entry.period ?? 30;
  const remaining = code?.remaining_seconds ?? period;
  const progress = remaining / period; // 1 → 0
  const ringColor =
    remaining <= 5 ? "var(--pm-state-error)"
      : remaining <= 10 ? "var(--pm-state-warning)"
        : "var(--pm-primary)";

  // 小环（20x20，r=8，周长 ~50）
  const smallCircumference = 2 * Math.PI * 8;
  const smallOffset = smallCircumference * (1 - progress);

  const formattedCode = code ? formatCode(code.code) : "------";

  return (
    <button
      type="button"
      className={`totp-item${selected ? " is-selected" : ""}`}
      onClick={onSelect}
    >
      <div
        className="totp-item-favicon"
        style={{ background: entry.icon_color ?? pickColor(entry.issuer) }}
      >
        {entry.icon_initial ?? entry.issuer.charAt(0).toUpperCase()}
      </div>
      <div className="totp-item-text">
        <div className="totp-item-issuer">{entry.issuer}</div>
        <div className="totp-item-account">{entry.account}</div>
        <div className="totp-item-code">{formattedCode}</div>
      </div>
      <div className="totp-item-ring">
        <svg viewBox="0 0 20 20">
          <circle className="ring-bg" cx="10" cy="10" r="8" />
          <circle
            className="ring-progress"
            cx="10" cy="10" r="8"
            stroke={ringColor}
            strokeDasharray={smallCircumference}
            strokeDashoffset={smallOffset}
          />
        </svg>
      </div>
    </button>
  );
}

// ===== 详情面板 =====
function TotpDetail({ id, onEdit, onDelete }: {
  id: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [entry, setEntry] = useState<TotpEntry | null>(null);
  const [code, setCode] = useState<TotpCodeResult | null>(null);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  const loadEntry = useCallback(async () => {
    try {
      const e = await api.getTotp(id);
      setEntry(e);
    } catch {
      // ignore
    }
  }, [id]);

  const fetchCode = useCallback(async () => {
    try {
      const c = await api.generateTotpCode(id);
      setCode(c);
    } catch {
      // ignore
    }
  }, [id]);

  useEffect(() => {
    loadEntry();
    fetchCode();
    timerRef.current = window.setInterval(fetchCode, 1000);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [loadEntry, fetchCode]);

  const handleCopy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      // 触发使用记录
      api.touchTotpUsed(id, null).catch(() => {});
    } catch {
      // ignore
    }
  };

  if (!entry) {
    return (
      <div className="totp-detail-empty">
        <RefreshCw size={24} className="spinning" />
        <div className="pm-text-sm">加载中…</div>
      </div>
    );
  }

  const period = code?.period ?? entry.period;
  const remaining = code?.remaining_seconds ?? period;
  const progress = remaining / period;
  const ringColor =
    remaining <= 5 ? "var(--pm-state-error)"
      : remaining <= 10 ? "var(--pm-state-warning)"
        : "var(--pm-primary)";

  // 大环（64x64，r=28，周长 ~176）
  const bigCircumference = 2 * Math.PI * 28;
  const bigOffset = bigCircumference * (1 - progress);

  const formattedCode = code ? formatCode(code.code) : "------";
  const lastUsedText = entry.last_used_at
    ? `${formatRelative(entry.last_used_at)}前使用`
    : "从未使用";

  return (
    <>
      {/* Hero 区：大验证码 + 倒计时环 */}
      <div className="totp-hero">
        <div
          className="totp-hero-favicon"
          style={{ background: entry.icon_color ?? pickColor(entry.issuer) }}
        >
          {entry.icon_initial ?? entry.issuer.charAt(0).toUpperCase()}
        </div>
        <div className="totp-hero-info">
          <div className="totp-hero-issuer">{entry.issuer}</div>
          <div className="totp-hero-account">{entry.account}</div>
          <div className="totp-hero-code-row">
            <div className="totp-hero-code">
              {formattedCode.split("").map((ch, i) => {
                const mid = Math.floor(formattedCode.length / 2);
                if (ch === " ") return <span key={i} className="code-gap" />;
                return (
                  <span key={i} style={{ display: "inline-block" }}>{ch}</span>
                );
              })}
            </div>
            <button
              className="pm-btn pm-btn-secondary"
              style={{ height: 30, fontSize: "var(--pm-font-size-sm)" }}
              title="复制验证码"
              onClick={handleCopy}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              <span>{copied ? "已复制" : "复制"}</span>
            </button>
          </div>
        </div>
        <div className="totp-hero-ring">
          <svg viewBox="0 0 64 64">
            <circle className="ring-bg" cx="32" cy="32" r="28" />
            <circle
              className="ring-progress"
              cx="32" cy="32" r="28"
              stroke={ringColor}
              strokeDasharray={bigCircumference}
              strokeDashoffset={bigOffset}
            />
          </svg>
          <div className="ring-center" style={{ color: ringColor }}>{remaining}</div>
        </div>
      </div>

      {/* 详情主体 */}
      <div className="totp-detail-body pm-scroll">
        {/* 快捷操作 */}
        <div className="totp-quick-actions">
          <button className="pm-btn pm-btn-secondary" onClick={handleCopy}>
            <Copy size={14} />
            <span>复制验证码</span>
          </button>
          {entry.last_used_url && (
            <button
              className="pm-btn pm-btn-ghost"
              onClick={() => window.open(entry.last_used_url!, "_blank")}
            >
              <ExternalLink size={14} />
              <span>在浏览器中打开</span>
            </button>
          )}
          <button className="pm-btn pm-btn-ghost" onClick={onEdit}>
            <Pencil size={14} />
            <span>编辑</span>
          </button>
          <button
            className="pm-btn pm-btn-ghost danger-text"
            onClick={onDelete}
          >
            <Trash2 size={14} />
            <span>删除</span>
          </button>
        </div>

        {/* 详情 */}
        <div className="detail-section">
          <div className="detail-section-title">详情</div>
          <div className="detail-field">
            <div className="detail-field-label">发行方</div>
            <div className="detail-field-value">{entry.issuer}</div>
          </div>
          <div className="detail-field">
            <div className="detail-field-label">账户名</div>
            <div className="detail-field-value">{entry.account}</div>
          </div>
          <div className="detail-field">
            <div className="detail-field-label">密钥</div>
            <div className="detail-field-value mono">
              {maskSecret(entry.secret)}
              <button
                className="copy-key-btn"
                title="复制密钥"
                onClick={() => navigator.clipboard.writeText(entry.secret)}
              >
                <Copy size={12} />
              </button>
            </div>
          </div>
          <div className="detail-field">
            <div className="detail-field-label">算法</div>
            <div className="detail-field-value" style={{ color: "var(--pm-ink-2)" }}>
              {entry.algorithm} · {entry.digits}位 · {entry.period}秒
            </div>
          </div>
          <div className="detail-field">
            <div className="detail-field-label">上次使用</div>
            <div className="detail-field-value" style={{ color: "var(--pm-ink-2)" }}>
              {lastUsedText}
              {entry.last_used_url ? ` · 在 ${extractHost(entry.last_used_url)} 自动填充` : ""}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

// ===== 编辑器对话框 =====
function TotpEditor({ entry, onClose, onSaved }: {
  entry: TotpEntry | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isEdit = !!entry;
  const [issuer, setIssuer] = useState(entry?.issuer ?? "");
  const [account, setAccount] = useState(entry?.account ?? "");
  const [secret, setSecret] = useState(entry?.secret ?? "");
  const [digits, setDigits] = useState(entry?.digits ?? 6);
  const [period, setPeriod] = useState(entry?.period ?? 30);
  const [algorithm, setAlgorithm] = useState<string>(entry?.algorithm ?? "SHA1");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    if (!issuer.trim() || !account.trim() || !secret.trim()) {
      setErr("发行方、账户名和密钥不能为空");
      return;
    }
    setSaving(true);
    try {
      if (isEdit && entry) {
        const updated: TotpEntry = {
          ...entry,
          issuer: issuer.trim(),
          account: account.trim(),
          secret: secret.trim(),
          digits,
          period,
          algorithm: algorithm as any,
        };
        await api.updateTotp(updated);
      } else {
        const req: AddTotpRequest = {
          issuer: issuer.trim(),
          account: account.trim(),
          secret: secret.trim(),
          digits,
          period,
          algorithm,
        };
        const result = await api.addTotp(req);
        if (!result.success) {
          setErr(result.error ?? "添加失败");
          setSaving(false);
          return;
        }
      }
      onSaved();
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="close-dialog-mask" onClick={onClose}>
      <div className="close-dialog totp-editor" onClick={(e) => e.stopPropagation()}>
        <div className="close-dialog-header">
          <h3 className="close-dialog-title">{isEdit ? "编辑验证码" : "添加验证码"}</h3>
        </div>
        <form className="totp-editor-form" onSubmit={handleSubmit}>
          <div className="editor-field">
            <label className="editor-field-label">发行方 *</label>
            <input
              className="pm-input"
              placeholder="如 GitHub、Google、阿里云"
              value={issuer}
              onChange={(e) => setIssuer(e.target.value)}
              autoFocus
            />
          </div>
          <div className="editor-field">
            <label className="editor-field-label">账户名 *</label>
            <input
              className="pm-input"
              placeholder="如 user@example.com"
              value={account}
              onChange={(e) => setAccount(e.target.value)}
            />
          </div>
          <div className="editor-field">
            <label className="editor-field-label">
              密钥 * <span className="pm-text-ink-3 pm-text-xs">（Base32 或 otpauth:// URI）</span>
            </label>
            <input
              className="pm-input pm-text-mono"
              placeholder="JBSWY3DPEHPK3PXP 或 otpauth://..."
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          </div>
          <div className="totp-editor-row">
            <div className="editor-field" style={{ flex: 1 }}>
              <label className="editor-field-label">位数</label>
              <select
                className="pm-select"
                value={digits}
                onChange={(e) => setDigits(Number(e.target.value))}
              >
                <option value={6}>6 位</option>
                <option value={8}>8 位</option>
              </select>
            </div>
            <div className="editor-field" style={{ flex: 1 }}>
              <label className="editor-field-label">周期（秒）</label>
              <select
                className="pm-select"
                value={period}
                onChange={(e) => setPeriod(Number(e.target.value))}
              >
                <option value={30}>30 秒</option>
                <option value={60}>60 秒</option>
              </select>
            </div>
            <div className="editor-field" style={{ flex: 1 }}>
              <label className="editor-field-label">算法</label>
              <select
                className="pm-select"
                value={algorithm}
                onChange={(e) => setAlgorithm(e.target.value)}
              >
                <option value="SHA1">SHA1</option>
                <option value="SHA256">SHA256</option>
                <option value="SHA512">SHA512</option>
              </select>
            </div>
          </div>

          {err && <div className="totp-editor-error">{err}</div>}

          <div className="form-actions">
            <button type="button" className="pm-btn pm-btn-ghost" onClick={onClose}>
              取消
            </button>
            <button type="submit" className="pm-btn pm-btn-primary" disabled={saving}>
              {saving ? "保存中…" : isEdit ? "保存修改" : "添加"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ===== 工具函数 =====

function formatCode(code: string): string {
  // 每 3 位加空格（适用于 6 位和 8 位）
  if (code.length === 6) return `${code.slice(0, 3)} ${code.slice(3)}`;
  if (code.length === 8) return `${code.slice(0, 4)} ${code.slice(4)}`;
  return code;
}

function maskSecret(s: string): string {
  if (s.length <= 4) return "****";
  return s.slice(0, 4) + "****" + s.slice(-4);
}

function formatRelative(tsMs: number): string {
  const diff = Date.now() - tsMs;
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return `${sec} 秒`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分钟`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时`;
  const day = Math.floor(hr / 24);
  return `${day} 天`;
}

function extractHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

// 基于字符串生成稳定的颜色（用于条目图标）
const COLOR_POOL = [
  "#24292f", "#4285f4", "#07c160", "#ff6a00", "#1d1d1f",
  "#c8102e", "#e1251b", "#a259ff", "#0067b8", "#ff9900",
];

function pickColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return COLOR_POOL[h % COLOR_POOL.length];
}
