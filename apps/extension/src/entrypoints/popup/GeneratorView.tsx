import { useState } from "react";
import { useSession } from "../../lib/session";
import {
  generatePassword,
  passwordStrength,
  type PasswordOptions,
  DEFAULT_OPTIONS,
} from "../../lib/password-gen";

export function GeneratorView() {
  const { setView, copyText } = useSession();
  const [opts, setOpts] = useState<PasswordOptions>(DEFAULT_OPTIONS);
  const [current, setCurrent] = useState(() => generatePassword(DEFAULT_OPTIONS));
  const [copied, setCopied] = useState(false);

  const regenerate = () => {
    setCurrent(generatePassword(opts));
    setCopied(false);
  };

  const onCopy = async () => {
    await copyText(current, "密码已复制");
    setCopied(true);
  };

  const strength = passwordStrength(current);

  const update = <K extends keyof PasswordOptions>(k: K, v: PasswordOptions[K]) => {
    const next = { ...opts, [k]: v };
    setOpts(next);
    setCurrent(generatePassword(next));
    setCopied(false);
  };

  return (
    <div className="popup-gen">
      <div className="popup-detail-header">
        <button className="popup-back-btn" onClick={() => setView("list")}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <div className="popup-detail-title">密码生成器</div>
      </div>

      <div className="popup-gen-preview">
        <div className="popup-gen-password pm-mono">{current}</div>
        <div className="popup-gen-strength">
          <div
            className="popup-gen-strength-bar"
            style={{
              width: `${(strength.score / 4) * 100}%`,
              background: strength.color,
            }}
          />
          <span className="popup-gen-strength-label">{strength.label}</span>
        </div>
      </div>

      <div className="popup-gen-actions">
        <button className="pm-btn pm-btn-secondary pm-btn-block" onClick={regenerate}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="23 4 23 10 17 10" />
            <polyline points="1 20 1 14 7 14" />
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
          </svg>
          重新生成
        </button>
        <button className="pm-btn pm-btn-primary pm-btn-block" onClick={onCopy}>
          {copied ? "已复制" : "复制密码"}
        </button>
      </div>

      <div className="popup-gen-options">
        <div className="popup-gen-option-row">
          <label className="popup-gen-label">长度: {opts.length}</label>
          <input
            type="range"
            min="8"
            max="64"
            value={opts.length}
            onChange={(e) => update("length", parseInt(e.target.value, 10))}
            className="popup-gen-slider"
          />
        </div>

        <div className="popup-gen-checkbox">
          <input
            type="checkbox"
            id="opt-up"
            checked={opts.uppercase}
            onChange={(e) => update("uppercase", e.target.checked)}
          />
          <label htmlFor="opt-up">大写字母 (A-Z)</label>
        </div>
        <div className="popup-gen-checkbox">
          <input
            type="checkbox"
            id="opt-lo"
            checked={opts.lowercase}
            onChange={(e) => update("lowercase", e.target.checked)}
          />
          <label htmlFor="opt-lo">小写字母 (a-z)</label>
        </div>
        <div className="popup-gen-checkbox">
          <input
            type="checkbox"
            id="opt-dg"
            checked={opts.digits}
            onChange={(e) => update("digits", e.target.checked)}
          />
          <label htmlFor="opt-dg">数字 (0-9)</label>
        </div>
        <div className="popup-gen-checkbox">
          <input
            type="checkbox"
            id="opt-sy"
            checked={opts.symbols}
            onChange={(e) => update("symbols", e.target.checked)}
          />
          <label htmlFor="opt-sy">特殊符号 (!@#$…)</label>
        </div>
        <div className="popup-gen-checkbox">
          <input
            type="checkbox"
            id="opt-am"
            checked={opts.avoidAmbiguous}
            onChange={(e) => update("avoidAmbiguous", e.target.checked)}
          />
          <label htmlFor="opt-am">避免易混淆字符 (0O1lI)</label>
        </div>
      </div>
    </div>
  );
}
