// 表单检测
//
// 检测页面上的登录表单，识别用户名和密码字段
// 参考 1Password/Bitwarden 的检测策略：
// 1. 找所有 type=password 字段
// 2. 对每个 password 字段，向上找 form 或最近的容器
// 3. 在 form 内查找 username 字段（type=text/email 且在 password 之前）

export interface DetectedForm {
  form: HTMLFormElement | null;
  passwordField: HTMLInputElement;
  usernameField: HTMLInputElement | null;
  submitButton: HTMLElement | null;
}

/** 检测页面上所有的登录表单 */
export function detectLoginForms(): DetectedForm[] {
  const passwordFields = Array.from(
    document.querySelectorAll<HTMLInputElement>(
      'input[type="password"]',
    ),
  ).filter((f) => isFillable(f));

  const forms: DetectedForm[] = [];

  for (const passwordField of passwordFields) {
    const form = passwordField.closest("form");
    const usernameField = form
      ? findUsernameFieldInForm(form, passwordField)
      : findUsernameFieldNear(passwordField);

    const submitButton = form
      ? findSubmitButtonInForm(form)
      : findSubmitButtonNear(passwordField);

    forms.push({ form, passwordField, usernameField, submitButton });
  }

  return forms;
}

function isFillable(input: HTMLInputElement): boolean {
  if (input.disabled || input.readOnly) return false;
  if (input.offsetParent === null && input.getClientRects().length === 0) {
    return false;
  }
  return true;
}

function findUsernameFieldInForm(
  form: HTMLFormElement,
  passwordField: HTMLInputElement,
): HTMLInputElement | null {
  const candidates = Array.from(
    form.querySelectorAll<HTMLInputElement>(
      'input[type="text"], input[type="email"], input[type="tel"], input:not([type])',
    ),
  ).filter((f) => isFillable(f) && f !== passwordField);

  // 优先：在 password 之前、最近的一个
  const before = candidates.filter(
    (c) => c.compareDocumentPosition(passwordField) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
  if (before.length > 0) return before[before.length - 1];

  // 否则取第一个
  return candidates[0] ?? null;
}

function findUsernameFieldNear(
  passwordField: HTMLInputElement,
): HTMLInputElement | null {
  // 向上找容器，再找同级的 text 输入
  let container: HTMLElement | null = passwordField.parentElement;
  for (let i = 0; i < 3 && container; i++) {
    const candidates = Array.from(
      container.querySelectorAll<HTMLInputElement>(
        'input[type="text"], input[type="email"], input[type="tel"]',
      ),
    ).filter((f) => isFillable(f) && f !== passwordField);
    if (candidates.length > 0) {
      return candidates[candidates.length - 1];
    }
    container = container.parentElement;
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
  passwordField: HTMLInputElement,
): HTMLElement | null {
  let container: HTMLElement | null = passwordField.parentElement;
  for (let i = 0; i < 3 && container; i++) {
    const btn = container.querySelector<HTMLButtonElement>(
      'button[type="submit"], button:not([type])',
    );
    if (btn) return btn;
    container = container.parentElement;
  }
  return null;
}

/** 查找当前页面所有可见的密码字段（用于图标注入） */
export function findPasswordFieldsForIcon(): HTMLInputElement[] {
  return Array.from(
    document.querySelectorAll<HTMLInputElement>('input[type="password"]'),
  ).filter((f) => isFillable(f));
}
