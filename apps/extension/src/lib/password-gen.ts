// 本地密码生成器
//
// 设计：插件内置密码生成，不依赖桌面端（提案 1.5 目录结构中提到 password-gen.ts）
// 当桌面端不可用时，插件仍可生成密码
// 使用 Web Crypto API (crypto.getRandomValues) 保证安全随机

export interface PasswordOptions {
  length: number;
  uppercase: boolean;
  lowercase: boolean;
  digits: boolean;
  symbols: boolean;
  avoidAmbiguous: boolean; // 避免 0O1lI 等易混淆字符
}

export const DEFAULT_OPTIONS: PasswordOptions = {
  length: 20,
  uppercase: true,
  lowercase: true,
  digits: true,
  symbols: true,
  avoidAmbiguous: true,
};

const SETS = {
  uppercase: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  lowercase: "abcdefghijklmnopqrstuvwxyz",
  digits: "0123456789",
  symbols: "!@#$%^&*()-_=+[]{}",
};

const AMBIGUOUS = new Set("0O1lI|`B8G6I");

function filterAmbiguous(s: string): string {
  return Array.from(s)
    .filter((c) => !AMBIGUOUS.has(c))
    .join("");
}

function pick(pool: string): string {
  const idx = crypto.getRandomValues(new Uint32Array(1))[0] % pool.length;
  return pool[idx];
}

export function generatePassword(opts: PasswordOptions = DEFAULT_OPTIONS): string {
  let pool = "";
  if (opts.uppercase) pool += SETS.uppercase;
  if (opts.lowercase) pool += SETS.lowercase;
  if (opts.digits) pool += SETS.digits;
  if (opts.symbols) pool += SETS.symbols;
  if (pool.length === 0) pool = SETS.lowercase;
  if (opts.avoidAmbiguous) pool = filterAmbiguous(pool);

  const length = Math.max(4, Math.min(128, opts.length));
  const result: string[] = [];

  // 确保每类至少 1 个（如果勾选了）
  const required: string[] = [];
  if (opts.uppercase) required.push(pick(filterAmbiguous(SETS.uppercase)));
  if (opts.lowercase) required.push(pick(filterAmbiguous(SETS.lowercase)));
  if (opts.digits) required.push(pick(filterAmbiguous(SETS.digits)));
  if (opts.symbols) required.push(pick(filterAmbiguous(SETS.symbols)));

  // 剩余位置随机
  const remaining = Math.max(0, length - required.length);
  for (let i = 0; i < remaining; i++) {
    required.push(pick(pool));
  }

  // Fisher-Yates 洗牌
  for (let i = required.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [required[i], required[j]] = [required[j], required[i]];
  }

  return required.slice(0, length).join("");
}

/** 评估密码强度 0-4 */
export function passwordStrength(p: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  color: string;
} {
  if (!p) return { score: 0, label: "空", color: "#8f96a3" };
  let bits = 0;
  if (/[a-z]/.test(p)) bits += 26;
  if (/[A-Z]/.test(p)) bits += 26;
  if (/[0-9]/.test(p)) bits += 10;
  if (/[^a-zA-Z0-9]/.test(p)) bits += 18;
  const entropy = p.length * Math.log2(bits || 1);
  if (entropy < 40) return { score: 1, label: "弱", color: "#d93434" };
  if (entropy < 60) return { score: 2, label: "中", color: "#c57a12" };
  if (entropy < 80) return { score: 3, label: "强", color: "#2f9e64" };
  return { score: 4, label: "极强", color: "#2f9e64" };
}
