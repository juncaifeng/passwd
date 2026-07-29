// 表单填充
//
// 将用户名和密码填充到检测到的表单字段
// 触发 input/change 事件以兼容 React/Vue 等框架

import type { DetectedForm } from "./detector";

export interface FillPayload {
  username: string | null;
  password: string | null;
}

/** 填充所有检测到的表单 */
export function fillAllForms(forms: DetectedForm[], payload: FillPayload): number {
  let filled = 0;
  for (const form of forms) {
    if (fillForm(form, payload)) filled++;
  }
  return filled;
}

/** 填充单个表单 */
export function fillForm(form: DetectedForm, payload: FillPayload): boolean {
  let any = false;
  if (form.usernameField && payload.username) {
    setFieldValue(form.usernameField, payload.username);
    any = true;
  }
  if (form.passwordField && payload.password) {
    setFieldValue(form.passwordField, payload.password);
    any = true;
  }
  return any;
}

/** 设置字段值并触发事件 */
function setFieldValue(field: HTMLInputElement, value: string) {
  // 聚焦字段
  field.focus();
  field.value = value;

  // 触发各种事件以兼容前端框架
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
  field.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
}

/** 自动提交表单（可选，由用户选择） */
export function submitForm(form: DetectedForm) {
  if (form.submitButton) {
    (form.submitButton as HTMLElement).click();
    return;
  }
  if (form.form) {
    form.form.submit();
  }
}
