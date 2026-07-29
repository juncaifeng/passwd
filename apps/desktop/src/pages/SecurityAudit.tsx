import { useEffect, useState, useCallback, useMemo } from "react";
import {
  ShieldCheck, ShieldAlert, RefreshCw, AlertTriangle, AlertCircle,
  Database, Lock, Clock3, ClipboardCopy, Fingerprint, Shield, MoreHorizontal,
  KeyRound, Info, CheckCircle2, X, Eye, EyeOff, ChevronDown, ChevronUp,
} from "lucide-react";
import { useVault } from "../stores/vault";
import { Titlebar } from "../components/Titlebar";
import {
  api,
  type SecurityAuditReport,
  type ProtectionSettingKey,
  type PasswordStrengthInfo,
  SECURITY_LEVEL_LABELS,
  PASSWORD_ISSUE_LABELS,
  PASSWORD_STRENGTH_LEVEL_LABELS,
  type PasswordStrengthLevel,
} from "../lib/tauri";

export function SecurityAudit() {
  const setView = useVault((s) => s.setView);
  const select = useVault((s) => s.select);
  const [report, setReport] = useState<SecurityAuditReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lastScan, setLastScan] = useState<Date | null>(null);
  const [expandedIssue, setExpandedIssue] = useState<string | null>(null);
  const [masterPwdDialogOpen, setMasterPwdDialogOpen] = useState(false);

  const runAudit = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const r = await api.securityAudit();
      setReport(r);
      setLastScan(new Date());
    } catch (e: any) {
      setError(String(e?.message ?? e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    runAudit();
  }, [runAudit]);

  /** 跳转到某个条目进行编辑 */
  const jumpToItem = useCallback((itemId: string) => {
    select(itemId);
    setView("main");
  }, [select, setView]);

  /** 切换防护设置开关 */
  const toggleProtection = useCallback(async (key: ProtectionSettingKey, currentVal: boolean) => {
    if (!report) return;
    const newVal = !currentVal;
    // 乐观更新 UI
    setReport({
      ...report,
      protection: {
        ...report.protection,
        [key]: newVal,
        // auto_lock 特殊：关闭时 minutes 设 0，开启时恢复默认 5
        ...(key === "auto_lock_minutes" ? {
          auto_lock: newVal,
          auto_lock_minutes: newVal ? (report.protection.auto_lock_minutes || 5) : 0,
        } : {}),
        ...(key === "brute_force_protection" ? { brute_force_protection: newVal } : {}),
        ...(key === "clipboard_auto_clear" ? { clipboard_auto_clear: newVal } : {}),
        ...(key === "biometric_enabled" ? { biometric_enabled: newVal } : {}),
      },
    });
    try {
      // auto_lock_minutes 需要传数字字符串
      const value = key === "auto_lock_minutes"
        ? (newVal ? String(report.protection.auto_lock_minutes || 5) : "0")
        : (newVal ? "1" : "0");
      await api.setProtectionSetting({ key, value });
    } catch (e) {
      // 失败回滚
      setReport(report);
      setError(`更新设置失败：${e}`);
    }
  }, [report]);

  /** 更新自动锁定分钟数 */
  const updateAutoLockMinutes = useCallback(async (minutes: number) => {
    if (!report) return;
    const oldMinutes = report.protection.auto_lock_minutes;
    setReport({
      ...report,
      protection: {
        ...report.protection,
        auto_lock: minutes > 0,
        auto_lock_minutes: minutes,
      },
    });
    try {
      await api.setProtectionSetting({ key: "auto_lock_minutes", value: String(minutes) });
    } catch (e) {
      setReport(report);
      setError(`更新自动锁定时间失败：${e}`);
    }
  }, [report]);

  return (
    <div className="app-window">
      <Titlebar
        variant="settings"
        title="安全中心"
        onBack={() => setView("main")}
        onScan={runAudit}
      />
      <main className="security-content pm-scroll">
        {error && (
          <div className="audit-error-banner">
            <AlertTriangle size={16} />
            <span>{error}</span>
            <button className="pm-icon-btn pm-icon-btn-sm" onClick={() => setError("")}>
              <X size={12} />
            </button>
          </div>
        )}

        {loading && !report && (
          <div className="audit-loading">
            <RefreshCw size={24} className="spinning" />
            <span>正在审计所有密码…</span>
          </div>
        )}

        {report && (
          <>
            {/* ===== 第 1 段：评分 Hero + 状态徽章 ===== */}
            <ScoreHero report={report} lastScan={lastScan} />

            {/* ===== 第 2 段：需要关注的问题列表 ===== */}
            <IssuesSection
              report={report}
              expandedIssue={expandedIssue}
              onToggleExpand={setExpandedIssue}
              onJumpToItem={jumpToItem}
            />

            {/* ===== 第 3 段：防护状态 ===== */}
            <ProtectionSection
              report={report}
              onToggleProtection={toggleProtection}
              onUpdateAutoLockMinutes={updateAutoLockMinutes}
              onChangeMasterPassword={() => setMasterPwdDialogOpen(true)}
            />

            {/* 底部说明 */}
            <div className="audit-disclaimer">
              <Info size={14} />
              <span>
                评估方法：基于字符集大小和长度计算熵值，假设攻击者算力 10¹⁰ 次/秒（现代 GPU）。
                评分综合考虑平均熵值、弱密码、重复密码、过期密码、未启用 MFA 条目和主密码状态。
              </span>
            </div>
          </>
        )}
      </main>

      {masterPwdDialogOpen && (
        <ChangeMasterPasswordDialog
          onClose={() => setMasterPwdDialogOpen(false)}
          onSuccess={() => {
            setMasterPwdDialogOpen(false);
            runAudit();
          }}
        />
      )}
    </div>
  );
}

// ===== 第 1 段：评分 Hero + 状态徽章 =====
function ScoreHero({ report, lastScan }: { report: SecurityAuditReport; lastScan: Date | null }) {
  const score = report.security_score;
  const level = report.security_level;
  const label = SECURITY_LEVEL_LABELS[level];

  const color =
    level === "excellent" || level === "good"
      ? "var(--pm-state-success)"
      : level === "fair"
        ? "var(--pm-state-warning)"
        : "var(--pm-state-error)";

  // 圆环参数
  const radius = 50;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (score / 100) * circumference;

  // 主密码信息
  const master = report.master_password;
  const mpStrengthLabel = strengthLabel(master.strength);
  const mpColor = strengthColor(master.strength);

  const issueCount =
    report.summary.weak_count +
    report.reused_passwords.length +
    report.summary.old_count +
    report.no_mfa_items.length;

  const lastScanText = lastScan
    ? `上次扫描：${formatTime(lastScan)} · 共 ${report.total_items} 条条目（${report.audited_items} 条已审计）`
    : `共 ${report.total_items} 条条目（${report.audited_items} 条已审计）`;

  return (
    <div className="score-hero">
      <div className="score-hero-left">
        <div className="score-ring-wrap">
          <svg width="120" height="120" viewBox="0 0 120 120">
            <circle cx="60" cy="60" r={radius} stroke="var(--pm-neutral-200)" strokeWidth="10" fill="none" />
            <circle
              cx="60" cy="60" r={radius}
              stroke={color}
              strokeWidth="10"
              fill="none"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={offset}
              transform="rotate(-90 60 60)"
              style={{ transition: "stroke-dashoffset 800ms ease, stroke 400ms ease" }}
            />
          </svg>
          <div className="score-ring-center">
            <span className="score-number" style={{ color: "var(--pm-ink)" }}>{score}</span>
            <span className="score-label-sm">安全评分</span>
          </div>
        </div>
        <div className="score-info">
          <div className="score-level" style={{ color }}>{label}</div>
          <div className="score-subtitle">
            {issueCount === 0
              ? "你的密码库整体安全，没有发现需要关注的问题"
              : `你的密码库整体安全，但仍有 ${issueCount} 项需要关注`}
          </div>
          <div className="score-meta">{lastScanText}</div>
          {/* 新增：平均熵值 + MFA 覆盖率 */}
          <div className="score-meta-stats">
            <span>平均熵值：<strong>{report.average_entropy} bits</strong></span>
            <span>MFA 覆盖率：<strong>{report.mfa_coverage.coverage_percent}%</strong>
              （{report.mfa_coverage.with_mfa}/{report.mfa_coverage.login_items}）</span>
          </div>
        </div>
      </div>

      <div className="status-badges">
        <StatusBadge
          icon={<KeyRound size={20} />}
          color={mpColor}
          label="主密码强度"
          value={`${mpStrengthLabel} · 破解需 ${report.protection.master_password_crack_time || "—"}`}
        />
        <StatusBadge
          icon={<Database size={20} />}
          color="var(--pm-state-success)"
          label="数据库加密"
          value={`${report.protection.db_encryption} · ${formatNum(report.protection.kdf_iterations)} 次迭代`}
        />
        <StatusBadge
          icon={<Lock size={20} />}
          color={report.protection.brute_force_protection ? "var(--pm-state-success)" : "var(--pm-state-warning)"}
          label="暴力破解防护"
          value={report.protection.brute_force_protection ? "已启用 · 5 次失败锁定" : "未启用"}
        />
        <StatusBadge
          icon={<Clock3 size={20} />}
          color={report.protection.auto_lock ? "var(--pm-state-success)" : "var(--pm-state-error)"}
          label="自动锁定"
          value={report.protection.auto_lock
            ? `闲置 ${report.protection.auto_lock_minutes} 分钟自动锁定`
            : "未启用"}
        />
      </div>
    </div>
  );
}

function StatusBadge({ icon, color, label, value }: {
  icon: React.ReactNode;
  color: string;
  label: string;
  value: string;
}) {
  return (
    <div className="status-badge">
      <div className="badge-icon" style={{ color }}>{icon}</div>
      <div className="badge-text">
        <div className="badge-label">{label}</div>
        <div className="badge-value">{value}</div>
      </div>
    </div>
  );
}

// ===== 第 2 段：需要关注的问题列表 =====
function IssuesSection({
  report,
  expandedIssue,
  onToggleExpand,
  onJumpToItem,
}: {
  report: SecurityAuditReport;
  expandedIssue: string | null;
  onToggleExpand: (key: string | null) => void;
  onJumpToItem: (id: string) => void;
}) {
  const totalIssues =
    report.summary.weak_count +
    report.reused_passwords.length +
    report.summary.old_count +
    report.no_mfa_items.length;

  return (
    <div className="issues-section">
      <div className="section-header">
        <div className="title-group">
          <span className="section-title">需要关注</span>
          <span className={`count-tag${totalIssues > 0 ? " has-issues" : ""}`}>{totalIssues}项</span>
        </div>
      </div>

      {totalIssues === 0 && (
        <div className="issue-card issue-empty-card">
          <div className="issue-icon success">
            <CheckCircle2 size={14} />
          </div>
          <div className="issue-body">
            <div className="issue-title">没有发现需要关注的问题</div>
            <div className="issue-desc">所有密码都符合安全标准</div>
          </div>
        </div>
      )}

      {/* 弱密码 */}
      {report.summary.weak_count > 0 && (
        <IssueCard
          issueKey="weak"
          severity="error"
          icon={<AlertTriangle size={14} />}
          title={`${report.summary.weak_count} 个密码强度较弱`}
          desc="这些密码容易被暴力破解，建议立即更换。"
          expanded={expandedIssue === "weak"}
          onToggle={() => onToggleExpand(expandedIssue === "weak" ? null : "weak")}
          onJumpToItem={onJumpToItem}
          items={report.weak_passwords.map((p) => ({
            item_id: p.item_id,
            title: p.title,
            meta: `熵值 ${p.entropy_bits} bits · 破解 ${p.estimated_crack_time}`,
            tags: p.issues.map((tag) => PASSWORD_ISSUE_LABELS[tag] || tag),
          }))}
        />
      )}

      {/* 重复密码 */}
      {report.reused_passwords.length > 0 && (
        <IssueCard
          issueKey="reused"
          severity="warning"
          icon={<AlertCircle size={14} />}
          title={`${report.reused_passwords.length} 组密码在多个网站重复使用`}
          desc="重复使用密码会导致一处泄露全部受影响。"
          expanded={expandedIssue === "reused"}
          onToggle={() => onToggleExpand(expandedIssue === "reused" ? null : "reused")}
          items={report.reused_passwords.map((g) => ({
            item_id: "",
            title: `${g.count} 个条目共用同一密码`,
            meta: `Hash 前缀 ${g.hash_prefix.slice(0, 8)}`,
            tags: g.items.slice(0, 6),
            extraItems: g.items,
          }))}
        />
      )}

      {/* 未启用 MFA */}
      {report.no_mfa_items.length > 0 && (
        <IssueCard
          issueKey="no_mfa"
          severity="warning"
          icon={<AlertCircle size={14} />}
          title={`${report.no_mfa_items.length} 个账户未启用两步验证`}
          desc="启用两步验证可大幅提升账户安全性。"
          expanded={expandedIssue === "no_mfa"}
          onToggle={() => onToggleExpand(expandedIssue === "no_mfa" ? null : "no_mfa")}
          onJumpToItem={onJumpToItem}
          items={report.no_mfa_items.map((it) => ({
            item_id: it.item_id,
            title: it.title,
            meta: it.url || "无 URL",
            tags: [],
          }))}
        />
      )}

      {/* 旧密码 */}
      {report.summary.old_count > 0 && (
        <IssueCard
          issueKey="old"
          severity="warning"
          icon={<AlertCircle size={14} />}
          title={`${report.summary.old_count} 个密码超过 ${Math.floor(180 / 30)} 个月未更新`}
          desc="建议定期更换重要账户密码。"
          expanded={expandedIssue === "old"}
          onToggle={() => onToggleExpand(expandedIssue === "old" ? null : "old")}
          onJumpToItem={onJumpToItem}
          items={report.old_passwords.map((p) => ({
            item_id: p.item_id,
            title: p.title,
            meta: `${p.days_old} 天未更新`,
            tags: [],
          }))}
        />
      )}
    </div>
  );
}

interface IssueItemData {
  item_id: string;
  title: string;
  meta: string;
  tags: string[];
  /** 重复密码场景：被重复使用的条目名称列表 */
  extraItems?: string[];
}

function IssueCard({
  severity, icon, title, desc, tags, items, expanded, onToggle, onJumpToItem, issueKey,
}: {
  severity: "error" | "warning" | "success";
  icon: React.ReactNode;
  title: string;
  desc: string;
  tags?: string[];
  items: IssueItemData[];
  expanded: boolean;
  onToggle: () => void;
  onJumpToItem?: (id: string) => void;
  issueKey: string;
}) {
  return (
    <div className="issue-card">
      <div className={`issue-icon ${severity}`}>{icon}</div>
      <div className="issue-body">
        <div className="issue-title">{title}</div>
        <div className="issue-desc">{desc}</div>
        {tags && tags.length > 0 && (
          <div className="issue-tags">
            {tags.slice(0, 5).map((t, i) => (
              <span key={i} className="issue-tag">
                <span className="dot" style={{ background: pickColor(t) }} />
                {t}
              </span>
            ))}
          </div>
        )}

        {/* 展开后的详细列表 */}
        {expanded && items.length > 0 && (
          <div className="issue-detail-list">
            {items.map((it, idx) => (
              <div key={idx} className="issue-detail-item">
                <div className="issue-detail-main">
                  <div className="issue-detail-title">{it.title}</div>
                  <div className="issue-detail-meta">{it.meta}</div>
                  {it.tags.length > 0 && (
                    <div className="issue-detail-tags">
                      {it.tags.map((tag, i) => (
                        <span key={i} className="pm-tag">{tag}</span>
                      ))}
                    </div>
                  )}
                  {it.extraItems && it.extraItems.length > 0 && (
                    <div className="issue-detail-tags">
                      {it.extraItems.map((name, i) => (
                        <span key={i} className="pm-tag">{name}</span>
                      ))}
                    </div>
                  )}
                </div>
                {onJumpToItem && it.item_id && (
                  <button
                    className="pm-btn pm-btn-ghost pm-btn-sm"
                    onClick={() => onJumpToItem(it.item_id)}
                  >
                    查看
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="issue-actions">
        {items.length > 0 && (
          <button
            className="pm-btn pm-btn-secondary pm-btn-sm"
            onClick={onToggle}
            aria-label={expanded ? "收起" : "查看全部"}
          >
            {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            {expanded ? "收起" : `查看全部 (${items.length})`}
          </button>
        )}
      </div>
    </div>
  );
}

// ===== 第 3 段：防护状态 =====
function ProtectionSection({
  report,
  onToggleProtection,
  onUpdateAutoLockMinutes,
  onChangeMasterPassword,
}: {
  report: SecurityAuditReport;
  onToggleProtection: (key: ProtectionSettingKey, currentVal: boolean) => void;
  onUpdateAutoLockMinutes: (minutes: number) => void;
  onChangeMasterPassword: () => void;
}) {
  const p = report.protection;
  const m = report.master_password;

  const mpStrengthLabel = strengthLabel(m.strength);

  // 自动锁定分钟数可选项
  const autoLockOptions = [0, 1, 5, 15, 30, 60];

  return (
    <div className="protection-section">
      <div className="section-header">
        <div className="title-group">
          <span className="section-title">防护状态</span>
        </div>
      </div>

      <div className="protection-grid">
        {/* 1. 主密码保护 */}
        <div className="protection-card">
          <div className="protection-head">
            <div className="protection-icon" style={{ color: strengthColor(m.strength) }}>
              <Shield size={20} />
            </div>
            <span className="protection-name">主密码保护</span>
          </div>
          <div className="protection-desc">
            {mpStrengthLabel}主密码 · 破解时间 {p.master_password_crack_time || "—"}
            {m.days_since_change !== null && ` · 上次修改 ${m.days_since_change} 天前`}
          </div>
          {m.recommendation && (
            <div className={`protection-status-row ${m.strength === "weak" || m.strength === "medium" ? "warn" : ""}`}>
              <span className={`status-dot ${m.strength === "weak" || m.strength === "medium" ? "warning" : "success"}`} />
              <span className={`status-text ${m.strength === "weak" || m.strength === "medium" ? "warning" : "success"}`}>
                {m.recommendation}
              </span>
            </div>
          )}
          <div className="protection-status-row">
            <span className="status-dot success" />
            <span className="status-text success">已设置</span>
            <button className="pm-link" onClick={onChangeMasterPassword}>修改主密码</button>
          </div>
        </div>

        {/* 2. 暴力破解防护 */}
        <div className="protection-card">
          <div className="protection-head">
            <div className="protection-icon" style={{ color: p.brute_force_protection ? "var(--pm-state-success)" : "var(--pm-ink-3)" }}>
              <ShieldAlert size={20} />
            </div>
            <span className="protection-name">暴力破解防护</span>
            <div className="protection-toggle">
              <button
                className={`pm-switch ${p.brute_force_protection ? "on" : "off"}`}
                onClick={() => onToggleProtection("brute_force_protection", p.brute_force_protection)}
                aria-label="切换暴力破解防护"
              >
                <div className="knob" />
              </button>
            </div>
          </div>
          <div className="protection-desc">
            5 次密码错误后锁定 30 秒，锁定期间数据不可访问
          </div>
        </div>

        {/* 3. 剪贴板自动清除 */}
        <div className="protection-card">
          <div className="protection-head">
            <div className="protection-icon" style={{ color: p.clipboard_auto_clear ? "var(--pm-state-success)" : "var(--pm-ink-3)" }}>
              <ClipboardCopy size={20} />
            </div>
            <span className="protection-name">剪贴板自动清除</span>
            <div className="protection-toggle">
              <button
                className={`pm-switch ${p.clipboard_auto_clear ? "on" : "off"}`}
                onClick={() => onToggleProtection("clipboard_auto_clear", p.clipboard_auto_clear)}
                aria-label="切换剪贴板自动清除"
              >
                <div className="knob" />
              </button>
            </div>
          </div>
          <div className="protection-desc">复制密码 30 秒后自动清除剪贴板</div>
        </div>

        {/* 4. 自动锁定 */}
        <div className="protection-card">
          <div className="protection-head">
            <div className="protection-icon" style={{ color: p.auto_lock ? "var(--pm-state-success)" : "var(--pm-state-error)" }}>
              <Lock size={20} />
            </div>
            <span className="protection-name">自动锁定</span>
            <div className="protection-toggle">
              <select
                className="pm-select"
                style={{ height: 24, fontSize: "var(--pm-font-size-xs)", padding: "0 6px" }}
                value={p.auto_lock_minutes}
                onChange={(e) => onUpdateAutoLockMinutes(Number(e.target.value))}
              >
                {autoLockOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt === 0 ? "关闭" : `${opt} 分钟`}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="protection-desc">
            {p.auto_lock
              ? `闲置 ${p.auto_lock_minutes} 分钟自动锁定`
              : "未启用自动锁定"}
          </div>
          {p.auto_lock && p.auto_lock_minutes > 5 && (
            <div className="protection-status-row warn">
              <span className="status-dot warning" />
              <span className="status-text warning">建议缩短到 5 分钟以内以提升安全性</span>
            </div>
          )}
        </div>

        {/* 5. 数据库加密 */}
        <div className="protection-card">
          <div className="protection-head">
            <div className="protection-icon" style={{ color: "var(--pm-state-success)" }}>
              <Database size={20} />
            </div>
            <span className="protection-name">数据库加密</span>
          </div>
          <div className="protection-desc">
            {p.db_encryption} 加密 · {p.kdf_algorithm} KDF · {formatNum(p.kdf_iterations)} 次迭代 · 内存 {p.kdf_memory_mb}MB
          </div>
          <div className="protection-status-row">
            <span className="status-dot success" />
            <span className="status-text success">已加密</span>
          </div>
        </div>

        {/* 6. 生物识别解锁 */}
        <div className="protection-card">
          <div className="protection-head">
            <div className="protection-icon" style={{ color: p.biometric_enabled ? "var(--pm-state-success)" : "var(--pm-ink-3)" }}>
              <Fingerprint size={20} />
            </div>
            <span className="protection-name">生物识别解锁</span>
            <div className="protection-toggle">
              <button
                className={`pm-switch ${p.biometric_enabled ? "on" : "off"}`}
                onClick={() => onToggleProtection("biometric_enabled", p.biometric_enabled)}
                aria-label="切换生物识别解锁"
              >
                <div className="knob" />
              </button>
            </div>
          </div>
          <div className="protection-desc">使用 Windows Hello / Touch ID 快速解锁</div>
          {!p.biometric_enabled && (
            <div className="protection-status-row">
              <span className="status-dot" style={{ background: "var(--pm-ink-3)" }} />
              <span className="status-text" style={{ color: "var(--pm-ink-3)" }}>未启用</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ===== 修改主密码对话框 =====
function ChangeMasterPasswordDialog({
  onClose,
  onSuccess,
}: {
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [oldPwd, setOldPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [showOld, setShowOld] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  // 实时强度估算
  const [strength, setStrength] = useState<PasswordStrengthInfo | null>(null);
  useEffect(() => {
    if (!newPwd) {
      setStrength(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const s = await api.estimatePasswordStrength(newPwd);
        if (!cancelled) setStrength(s);
      } catch {
        // 忽略
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [newPwd]);

  const canSubmit = useMemo(() => {
    return (
      oldPwd.length > 0 &&
      newPwd.length >= 8 &&
      newPwd === confirmPwd &&
      newPwd !== oldPwd &&
      !submitting
    );
  }, [oldPwd, newPwd, confirmPwd, submitting]);

  const handleSubmit = async () => {
    setError("");
    if (newPwd !== confirmPwd) {
      setError("两次输入的新密码不一致");
      return;
    }
    if (newPwd.length < 8) {
      setError("新密码至少 8 位");
      return;
    }
    setSubmitting(true);
    try {
      const result = await api.changeMasterPassword({
        old_password: oldPwd,
        new_password: newPwd,
      });
      if (result.success) {
        onSuccess();
      } else {
        setError(result.error || "修改失败");
      }
    } catch (e: any) {
      setError(String(e?.message ?? e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="close-dialog-mask" role="dialog" aria-modal="true">
      <div className="close-dialog" style={{ width: 440 }}>
        <div className="close-dialog-header">
          <h2 className="close-dialog-title">修改主密码</h2>
          <button className="pm-icon-btn pm-icon-btn-sm" onClick={onClose} aria-label="关闭">
            <X />
          </button>
        </div>

        <p className="close-dialog-desc">
          主密码用于加密整个密码库。修改后请妥善保管新密码，原恢复密钥（助记词）仍然有效。
        </p>

        {error && (
          <div className="audit-error-banner" style={{ margin: "8px 0" }}>
            <AlertTriangle size={14} />
            <span>{error}</span>
          </div>
        )}

        <div className="mp-form-field">
          <label className="mp-form-label-inline">当前主密码</label>
          <div className="mp-input-wrap">
            <input
              type={showOld ? "text" : "password"}
              className="pm-input"
              value={oldPwd}
              onChange={(e) => setOldPwd(e.target.value)}
              placeholder="输入当前主密码"
              autoComplete="off"
            />
            <button
              type="button"
              className="mp-input-suffix-btn"
              onClick={() => setShowOld(!showOld)}
              aria-label={showOld ? "隐藏" : "显示"}
            >
              {showOld ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
        </div>

        <div className="mp-form-field">
          <label className="mp-form-label-inline">新主密码</label>
          <div className="mp-input-wrap">
            <input
              type={showNew ? "text" : "password"}
              className="pm-input"
              value={newPwd}
              onChange={(e) => setNewPwd(e.target.value)}
              placeholder="至少 8 位"
              autoComplete="new-password"
            />
            <button
              type="button"
              className="mp-input-suffix-btn"
              onClick={() => setShowNew(!showNew)}
              aria-label={showNew ? "隐藏" : "显示"}
            >
              {showNew ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
          {strength && (
            <div className="mp-strength-meter">
              <div
                className="mp-strength-bar"
                style={{
                  width: `${strength.score}%`,
                  background: strengthLevelColor(strength.level as PasswordStrengthLevel),
                }}
              />
              <span
                className="mp-strength-text"
                style={{ color: strengthLevelColor(strength.level as PasswordStrengthLevel) }}
              >
                {PASSWORD_STRENGTH_LEVEL_LABELS[strength.level as PasswordStrengthLevel]} · 熵值 {strength.entropy_bits} bits · 破解 {strength.estimated_crack_time}
              </span>
              {strength.issues.length > 0 && (
                <div className="mp-strength-issues">
                  {strength.issues.map((iss, i) => (
                    <span key={i} className="pm-tag">{PASSWORD_ISSUE_LABELS[iss] || iss}</span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="mp-form-field">
          <label className="mp-form-label-inline">确认新密码</label>
          <div className="mp-input-wrap">
            <input
              type={showConfirm ? "text" : "password"}
              className="pm-input"
              value={confirmPwd}
              onChange={(e) => setConfirmPwd(e.target.value)}
              placeholder="再次输入新密码"
              autoComplete="new-password"
            />
            <button
              type="button"
              className="mp-input-suffix-btn"
              onClick={() => setShowConfirm(!showConfirm)}
              aria-label={showConfirm ? "隐藏" : "显示"}
            >
              {showConfirm ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
          {confirmPwd && newPwd !== confirmPwd && (
            <div className="mp-form-hint-error">两次输入的新密码不一致</div>
          )}
        </div>

        <div className="mp-dialog-actions">
          <button className="pm-btn pm-btn-secondary" onClick={onClose} disabled={submitting}>
            取消
          </button>
          <button
            className="pm-btn pm-btn-primary"
            onClick={handleSubmit}
            disabled={!canSubmit}
          >
            {submitting ? "修改中…" : "确认修改"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ===== 工具函数 =====

function strengthLabel(strength: string): string {
  switch (strength) {
    case "strong": return "强";
    case "medium": return "中等";
    case "weak": return "弱";
    default: return "未知";
  }
}

function strengthColor(strength: string): string {
  switch (strength) {
    case "strong": return "var(--pm-state-success)";
    case "medium": return "var(--pm-state-warning)";
    case "weak": return "var(--pm-state-error)";
    default: return "var(--pm-ink-3)";
  }
}

function strengthLevelColor(level: PasswordStrengthLevel): string {
  switch (level) {
    case "strong": return "var(--pm-state-success)";
    case "good": return "var(--pm-state-success)";
    case "fair": return "var(--pm-state-warning)";
    case "weak": return "var(--pm-state-error)";
  }
}

function formatTime(d: Date): string {
  const h = d.getHours().toString().padStart(2, "0");
  const m = d.getMinutes().toString().padStart(2, "0");
  return `今天 ${h}:${m}`;
}

function formatNum(n: number): string {
  return n.toLocaleString("en-US");
}

// 基于字符串生成稳定的颜色（用于站点徽章）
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
