// MFA / OTP 输入框检测器
//
// 检测页面上的两步验证（MFA / TOTP）输入框，以便自动填充验证码。
// 检测策略（参考 1Password / Bitwarden）：
//   1. autocomplete="one-time-code"
//   2. inputmode="numeric" / pattern="[0-9]*" + maxlength 6-8
//   3. name/id/placeholder 包含 otp/totp/mfa/code/verification/authenticator 等关键词
//   4. 多个单字符输入框组合（一些站点拆分为 6 个 input）
//   5. 输入框位于"验证""两步验证"" authenticator" 等文本附近
//
// 同时排除 type=password 字段、type=hidden、display:none 等不可填充字段。

export interface DetectedMfaField {
  /** 主输入框（单框场景）或第一个子框（多框场景） */
  primary: HTMLInputElement;
  /** 多框场景下的所有输入框（按 DOM 顺序）；单框场景下仅含 primary */
  boxes: HTMLInputElement[];
  /** 是否为多框组合 */
  isMultiBox: boolean;
  /** 期望的数字位数 */
  digits: number;
  /** 附近的提交按钮（如有） */
  submitButton: HTMLElement | null;
  /** 检测置信度（高=强特征命中，低=仅启发式） */
  confidence: "high" | "medium" | "low";
}

/** 检测页面上的 MFA 输入框 */
export function detectMfaFields(): DetectedMfaField[] {
  const allInputs = Array.from(
    document.querySelectorAll<HTMLInputElement>(
      'input:not([type="hidden"]):not([type="password"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]):not([type="file"]):not([type="range"]):not([type="color"]):not([type="date"]):not([type="time"]):not([type="datetime-local"])',
    ),
  ).filter(isFillable);

  const results: DetectedMfaField[] = [];
  const used = new Set<HTMLInputElement>();

  // 1) 强特征：autocomplete="one-time-code"
  for (const input of allInputs) {
    if (used.has(input)) continue;
    if (input.autocomplete === "one-time-code") {
      const field = buildSingleBoxField(input, "high");
      results.push(field);
      used.add(input);
    }
  }

  // 2) 多框组合：相邻的 1 字符输入框组（通常 6 个）
  const multiBoxGroups = findMultiBoxGroups(allInputs, used);
  for (const group of multiBoxGroups) {
    if (group.length < 4) continue; // 至少 4 个才认为是 MFA
    group.forEach((i) => used.add(i));
    const submitButton = findSubmitButtonNear(group[0]);
    results.push({
      primary: group[0],
      boxes: group,
      isMultiBox: true,
      digits: group.length,
      submitButton,
      confidence: "high",
    });
  }

  // 3) 启发式：name/id/placeholder + 输入模式
  for (const input of allInputs) {
    if (used.has(input)) continue;
    const attr = collectAttrs(input);
    if (matchesOtpKeywords(attr)) {
      const digits = guessDigits(input, attr);
      const submitButton = input.form
        ? findSubmitButtonInForm(input.form)
        : findSubmitButtonNear(input);
      results.push({
        primary: input,
        boxes: [input],
        isMultiBox: false,
        digits,
        submitButton,
        confidence: attr.maxlengthMatch ? "high" : "medium",
      });
      used.add(input);
    }
  }

  // 4) 弱特征：inputmode=numeric + maxlength 6-8 且在"验证"文本附近
  for (const input of allInputs) {
    if (used.has(input)) continue;
    const attr = collectAttrs(input);
    if (
      attr.inputmode === "numeric" &&
      attr.maxlength >= 4 &&
      attr.maxlength <= 8 &&
      isNearVerificationText(input)
    ) {
      const submitButton = input.form
        ? findSubmitButtonInForm(input.form)
        : findSubmitButtonNear(input);
      results.push({
        primary: input,
        boxes: [input],
        isMultiBox: false,
        digits: attr.maxlength,
        submitButton,
        confidence: "low",
      });
      used.add(input);
    }
  }

  return results;
}

/** 是否检测到任何 MFA 输入框 */
export function hasMfaFields(): boolean {
  return detectMfaFields().length > 0;
}

// ====== 内部辅助 ======

function isFillable(input: HTMLInputElement): boolean {
  if (input.disabled || input.readOnly) return false;
  if (input.offsetParent === null && input.getClientRects().length === 0) {
    return false;
  }
  // 排除已经被填充过的隐藏式验证码输入框
  const type = (input.type || "text").toLowerCase();
  if (type === "hidden" || type === "password") return false;
  return true;
}

interface InputAttrs {
  name: string;
  id: string;
  placeholder: string;
  autocomplete: string;
  inputmode: string;
  pattern: string;
  maxlength: number;
  maxlengthMatch: boolean;
  ariaLabel: string;
  dataLpignore: string;
}

function collectAttrs(input: HTMLInputElement): InputAttrs {
  const ml = parseInt(input.getAttribute("maxlength") || "0", 10) || 0;
  return {
    name: (input.name || "").toLowerCase(),
    id: (input.id || "").toLowerCase(),
    placeholder: (input.placeholder || "").toLowerCase(),
    autocomplete: (input.autocomplete || "").toLowerCase(),
    inputmode: (input.getAttribute("inputmode") || "").toLowerCase(),
    pattern: (input.getAttribute("pattern") || "").toLowerCase(),
    maxlength: ml,
    maxlengthMatch: ml >= 4 && ml <= 8,
    ariaLabel: (input.getAttribute("aria-label") || "").toLowerCase(),
    dataLpignore: (input.getAttribute("data-lpignore") || "").toLowerCase(),
  };
}

const OTP_KEYWORDS = [
  "otp",
  "totp",
  "mfa",
  "2fa",
  "code",
  "verification",
  "verify",
  "authenticator",
  "verificationcode",
  "one-time",
  "onetimeword",
  "securitycode",
  "auth-code",
  "passcode",
];

function matchesOtpKeywords(attr: InputAttrs): boolean {
  const text = `${attr.name} ${attr.id} ${attr.placeholder} ${attr.ariaLabel} ${attr.autocomplete}`;
  return OTP_KEYWORDS.some((kw) => text.includes(kw));
}

function guessDigits(input: HTMLInputElement, attr: InputAttrs): number {
  if (attr.maxlength >= 4 && attr.maxlength <= 8) return attr.maxlength;
  // 6 是 TOTP 标准
  return 6;
}

/** 检测附近的"验证""两步验证""动态密码"等文本 */
function isNearVerificationText(input: HTMLInputElement): boolean {
  let container: HTMLElement | null = input.parentElement;
  for (let i = 0; i < 4 && container; i++) {
    const text = (container.textContent || "").toLowerCase();
    if (
      text.includes("验证") ||
      text.includes("动态密码") ||
      text.includes("两步验证") ||
      text.includes("身份验证器") ||
      text.includes("verif") ||
      text.includes("authenticator") ||
      text.includes("one-time") ||
      text.includes("two-factor") ||
      text.includes("2fa") ||
      text.includes("mfa") ||
      text.includes("otp")
    ) {
      return true;
    }
    container = container.parentElement;
  }
  return false;
}

/** 查找多框组合（连续的 maxlength=1 输入框） */
function findMultiBoxGroups(
  inputs: HTMLInputElement[],
  used: Set<HTMLInputElement>,
): HTMLInputElement[][] {
  const groups: HTMLInputElement[][] = [];
  const visited = new Set<HTMLInputElement>();

  for (const start of inputs) {
    if (used.has(start) || visited.has(start)) continue;
    const ml = parseInt(start.getAttribute("maxlength") || "0", 10);
    if (ml !== 1) continue;

    // 从 start 开始，按 DOM 顺序收集相邻的 maxlength=1 输入框
    const group: HTMLInputElement[] = [start];
    visited.add(start);

    let cur: HTMLInputElement | null = start;
    for (let i = 0; i < 12; i++) {
      const next = findNextSibInput(cur);
      if (!next) break;
      if (used.has(next) || visited.has(next)) break;
      const nml = parseInt(next.getAttribute("maxlength") || "0", 10);
      if (nml !== 1) break;
      // 同 form 或同父容器
      if (start.form && next.form && start.form !== next.form) break;
      group.push(next);
      visited.add(next);
      cur = next;
    }

    if (group.length >= 4) {
      groups.push(group);
    }
  }
  return groups;
}

function findNextSibInput(cur: HTMLInputElement): HTMLInputElement | null {
  // 1. 同级下一个 input
  let sib: Element | null = cur.nextElementSibling;
  while (sib) {
    if (sib instanceof HTMLInputElement && isFillable(sib)) return sib;
    // 深度优先一层
    const inner = sib.querySelector<HTMLInputElement>("input");
    if (inner && isFillable(inner)) return inner;
    sib = sib.nextElementSibling;
  }
  // 2. 父级的下一个兄弟的 input
  let parent: Element | null = cur.parentElement;
  for (let i = 0; i < 3 && parent; i++) {
    let pSib: Element | null = parent.nextElementSibling;
    while (pSib) {
      const inner = pSib.querySelector<HTMLInputElement>("input");
      if (inner && isFillable(inner)) return inner;
      pSib = pSib.nextElementSibling;
    }
    parent = parent.parentElement;
  }
  return null;
}

function findSubmitButtonInForm(form: HTMLFormElement): HTMLElement | null {
  return (
    form.querySelector<HTMLButtonElement>('button[type="submit"]') ??
    form.querySelector<HTMLButtonElement>("button:not([type])") ??
    form.querySelector<HTMLInputElement>('input[type="submit"]') ??
    form.querySelector<HTMLButtonElement>("button") ??
    null
  );
}

function findSubmitButtonNear(
  input: HTMLInputElement,
): HTMLElement | null {
  let container: HTMLElement | null = input.parentElement;
  for (let i = 0; i < 3 && container; i++) {
    const btn = container.querySelector<HTMLButtonElement>(
      'button[type="submit"], button:not([type])',
    );
    if (btn) return btn;
    container = container.parentElement;
  }
  return null;
}

function buildSingleBoxField(
  input: HTMLInputElement,
  confidence: "high" | "medium" | "low",
): DetectedMfaField {
  const attr = collectAttrs(input);
  const digits = guessDigits(input, attr);
  const submitButton = input.form
    ? findSubmitButtonInForm(input.form)
    : findSubmitButtonNear(input);
  return {
    primary: input,
    boxes: [input],
    isMultiBox: false,
    digits,
    submitButton,
    confidence,
  };
}

/** 填充 MFA 输入框 */
export function fillMfaField(field: DetectedMfaField, code: string): boolean {
  if (field.isMultiBox) {
    // 多框：按字符分配
    const chars = code.split("");
    let filled = 0;
    for (let i = 0; i < field.boxes.length && i < chars.length; i++) {
      setFieldValue(field.boxes[i], chars[i]);
      filled++;
    }
    return filled > 0;
  }
  // 单框：直接填整段
  setFieldValue(field.primary, code);
  return true;
}

/** 设置字段值并触发事件（与 filler.ts 一致） */
function setFieldValue(field: HTMLInputElement, value: string) {
  field.focus();
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
  field.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
}
