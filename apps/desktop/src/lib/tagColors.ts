/**
 * 标签配色：确定性哈希 → 调色板。
 * - 同一标签在任何位置永远同色（跨条目/跨页面稳定）
 * - 调色板 12 色，同屏不重复：把相邻标签传入 exclude，冲突时向后探测
 * - 颜色按 HSL 定义，前景加深、背景加淡，明暗主题都可读
 */

const PALETTE: { h: number; s: number }[] = [
  { h: 14, s: 72 }, // 红
  { h: 32, s: 80 }, // 橙
  { h: 48, s: 78 }, // 黄
  { h: 90, s: 55 }, // 黄绿
  { h: 145, s: 55 }, // 绿
  { h: 168, s: 60 }, // 青
  { h: 195, s: 65 }, // 天蓝
  { h: 217, s: 70 }, // 蓝
  { h: 258, s: 62 }, // 紫
  { h: 290, s: 58 }, // 品紫
  { h: 330, s: 62 }, // 品红
  { h: 0, s: 0 }, // 石墨灰
];

/** FNV-1a 32 位哈希：稳定、分布均匀、无依赖 */
function hashTag(tag: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < tag.length; i++) {
    h ^= tag.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface TagColor {
  /** CSS color 前景（文字/图标） */
  fg: string;
  /** CSS color 背景 */
  bg: string;
  /** CSS color 边框（比背景略深） */
  border: string;
}

/**
 * 取标签颜色。exclude 为同屏已占用的色板索引集合，
 * 哈希撞色时从哈希位次向后找到第一个空闲色，保证同屏不重复。
 */
export function tagColor(tag: string, exclude?: Iterable<number>): TagColor {
  const used = new Set(exclude);
  const base = hashTag(tag) % PALETTE.length;
  let idx = base;
  for (let i = 1; i < PALETTE.length && used.has(idx); i++) {
    idx = (base + i) % PALETTE.length;
  }
  const { h, s } = PALETTE[idx];
  return {
    fg: `hsl(${h} ${s}% 52%)`,
    bg: `hsl(${h} ${s}% 52% / 0.14)`,
    border: `hsl(${h} ${s}% 52% / 0.35)`,
  };
}

/** 帮助组件：把一组标签转为色板索引占用表（用于同屏去重） */
export function tagColorSlots(tags: string[]): Map<string, number> {
  const used = new Set<number>();
  const map = new Map<string, number>();
  for (const t of tags) {
    if (map.has(t)) continue;
    const base = hashTag(t) % PALETTE.length;
    let idx = base;
    for (let i = 1; i < PALETTE.length && used.has(idx); i++) {
      idx = (base + i) % PALETTE.length;
    }
    used.add(idx);
    map.set(t, idx);
  }
  return map;
}

/** 按色板槽位直接取色（配合 tagColorSlots 使用） */
export function colorFromSlot(idx: number): TagColor {
  const { h, s } = PALETTE[idx % PALETTE.length];
  return {
    fg: `hsl(${h} ${s}% 52%)`,
    bg: `hsl(${h} ${s}% 52% / 0.14)`,
    border: `hsl(${h} ${s}% 52% / 0.35)`,
  };
}
