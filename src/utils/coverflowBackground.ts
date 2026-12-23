/**
 * @file coverflowBackground.ts
 * @description 封面流创意背景预设配置、校验归一化与 OKLCH 氛围配色派生工具
 */

import { CoverflowBackgroundStyle } from '@/types/settings';
import { CoverColorProfile } from '@/components/coverflow/three/coverThemePalette';

export interface CoverflowBackgroundOption {
  id: CoverflowBackgroundStyle;
  labelKey: string;
  icon: string;
}

/** 封面流背景三色氛围光团色值（sRGB rgb() 字符串） */
export interface CoverflowGlowPalette {
  primary: string;
  secondary: string;
  tertiary: string;
}

export const DEFAULT_COVERFLOW_BACKGROUND: CoverflowBackgroundStyle = 'solid';

export const COVERFLOW_BACKGROUND_OPTIONS: readonly CoverflowBackgroundOption[] = [
  {
    id: 'solid',
    labelKey: 'settings.coverflowBgSolid',
    icon: 'lucide:square',
  },
  {
    id: 'aurora',
    labelKey: 'settings.coverflowBgAurora',
    icon: 'lucide:sparkles',
  },
  {
    id: 'ambient',
    labelKey: 'settings.coverflowBgAmbient',
    icon: 'lucide:palette',
  },
  {
    id: 'dot-grid',
    labelKey: 'settings.coverflowBgDotGrid',
    icon: 'lucide:grip',
  },
] as const;

const VALID_BACKGROUND_SET = new Set<string>(COVERFLOW_BACKGROUND_OPTIONS.map((item) => item.id));

/**
 * 规范化封面流背景风格 ID，非法值时回退至默认纯色背景
 * @param value 外部读取的原始值
 */
export function normalizeCoverflowBackground(value: unknown): CoverflowBackgroundStyle {
  if (typeof value === 'string' && VALID_BACKGROUND_SET.has(value)) {
    return value as CoverflowBackgroundStyle;
  }
  return DEFAULT_COVERFLOW_BACKGROUND;
}

// 数值范围钳制
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

// 归一化色相角至 [0, 360)
function normalizeHue(hue: number): number {
  return ((hue % 360) + 360) % 360;
}

// 解析 #rrggbb 十六进制颜色为 sRGB 通道
function parseHexColor(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace(/^#/, '');
  if (cleaned.length === 3) {
    return [
      parseInt(cleaned[0] + cleaned[0], 16),
      parseInt(cleaned[1] + cleaned[1], 16),
      parseInt(cleaned[2] + cleaned[2], 16),
    ];
  }
  if (cleaned.length === 6) {
    return [
      parseInt(cleaned.slice(0, 2), 16),
      parseInt(cleaned.slice(2, 4), 16),
      parseInt(cleaned.slice(4, 6), 16),
    ];
  }
  return [59, 130, 246];
}

// 单通道 sRGB (0~255) 转线性光强度
function srgbToLinear(channel: number): number {
  const v = channel / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

// 单通道线性光强度转 sRGB (0~255)
function linearToSrgb(linear: number): number {
  const v = clamp(linear, 0, 1);
  const encoded = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return Math.round(clamp(encoded, 0, 1) * 255);
}

// sRGB 转 OKLCH
function srgbToOklch(r: number, g: number, b: number): { l: number; c: number; h: number } {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

  const C = Math.hypot(A, B);
  const H = C > 1e-6 ? normalizeHue((Math.atan2(B, A) * 180) / Math.PI) : 0;
  return { l: L, c: C, h: H };
}

// OKLab 转线性 sRGB
function oklabToLinearRgb(L: number, a: number, b: number): [number, number, number] {
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
  const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

// 判定线性 sRGB 是否在色域内
function isInGamut(rgb: [number, number, number]): boolean {
  return rgb[0] >= 0 && rgb[0] <= 1 && rgb[1] >= 0 && rgb[1] <= 1 && rgb[2] >= 0 && rgb[2] <= 1;
}

// 将 OKLCH 安全色域钳制并格式化为 rgb() 字符串
function oklchToRgbString(l: number, c: number, h: number): string {
  const safeL = clamp(l, 0, 1);
  const safeC = Math.max(0, c);
  if (safeC <= 1e-5) {
    const gray = linearToSrgb(oklabToLinearRgb(safeL, 0, 0)[0]);
    return `rgb(${gray}, ${gray}, ${gray})`;
  }

  const rad = (normalizeHue(h) * Math.PI) / 180;
  const cosH = Math.cos(rad);
  const sinH = Math.sin(rad);

  let lo = 0;
  let hi = 0.36;
  for (let i = 0; i < 11; i++) {
    const mid = (lo + hi) * 0.5;
    if (isInGamut(oklabToLinearRgb(safeL, mid * cosH, mid * sinH))) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const clampedC = Math.min(safeC, lo * 0.94);
  const [r, g, b] = oklabToLinearRgb(safeL, clampedC * cosH, clampedC * sinH);
  return `rgb(${linearToSrgb(r)}, ${linearToSrgb(g)}, ${linearToSrgb(b)})`;
}

/**
 * 基于当前应用主题强调色生成三色和谐氛围光团配色（支持浅色与深色模式，并为纯黑白无彩色主题提供珠光星云色）
 * @param accentHex 当前主题强调色（#rrggbb）
 * @param isDark 当前是否处于深色模式
 */
export function deriveThemeGlowPalette(accentHex: string, isDark: boolean): CoverflowGlowPalette {
  const [r, g, b] = parseHexColor(accentHex);
  const base = srgbToOklch(r, g, b);

  // 针对纯黑/素白等极低饱和中性主题，采用精致的冷银蓝—月光紫—珠光青层次，避免发灰发闷
  if (base.c < 0.025) {
    if (isDark) {
      return {
        primary: oklchToRgbString(0.58, 0.085, 250),
        secondary: oklchToRgbString(0.52, 0.095, 290),
        tertiary: oklchToRgbString(0.6, 0.07, 210),
      };
    }
    return {
      primary: oklchToRgbString(0.74, 0.075, 248),
      secondary: oklchToRgbString(0.76, 0.07, 292),
      tertiary: oklchToRgbString(0.78, 0.06, 205),
    };
  }

  const hue1 = base.h;
  const hue2 = normalizeHue(base.h + 42);
  const hue3 = normalizeHue(base.h - 38);

  if (isDark) {
    const c1 = clamp(base.c * 0.96, 0.12, 0.22);
    const c2 = clamp(base.c * 0.88, 0.11, 0.2);
    const c3 = clamp(base.c * 0.8, 0.1, 0.18);
    return {
      primary: oklchToRgbString(0.62, c1, hue1),
      secondary: oklchToRgbString(0.56, c2, hue2),
      tertiary: oklchToRgbString(0.6, c3, hue3),
    };
  }

  // 浅色主题适当提高明度并收敛色度，呈现清透水彩雾感而不抢封面风头
  const c1 = clamp(base.c * 0.82, 0.09, 0.16);
  const c2 = clamp(base.c * 0.76, 0.085, 0.15);
  const c3 = clamp(base.c * 0.72, 0.08, 0.14);
  return {
    primary: oklchToRgbString(0.73, c1, hue1),
    secondary: oklchToRgbString(0.76, c2, hue2),
    tertiary: oklchToRgbString(0.75, c3, hue3),
  };
}

/**
 * 基于当前居中封面的 OKLCH 色彩画像派生三色沉浸流光配色
 * @param profile 封面色彩画像（为空时回退至主题光团色）
 * @param fallbackPalette 主题兜底光团色
 * @param isDark 当前是否处于深色模式
 */
export function deriveCoverAmbientPalette(
  profile: CoverColorProfile | null | undefined,
  fallbackPalette: CoverflowGlowPalette,
  isDark: boolean
): CoverflowGlowPalette {
  if (!profile || profile.isNeutral) {
    return fallbackPalette;
  }

  const h1 = profile.primary.h;
  const h2 = profile.accent.h;
  const hueGap = Math.abs(((h2 - h1 + 540) % 360) - 180);
  // 若点缀色与主色接近，则从主色反向拉开互补邻近色相以丰富层次
  const resolvedH2 = hueGap < 26 ? normalizeHue(h1 + 48) : h2;
  const h3 = normalizeHue(h1 - 42);

  if (isDark) {
    const c1 = clamp(Math.max(profile.primary.c, 0.11) * 1.08, 0.12, 0.22);
    const c2 = clamp(Math.max(profile.accent.c, 0.11) * 1.05, 0.12, 0.22);
    const c3 = clamp(c1 * 0.85, 0.1, 0.18);
    return {
      primary: oklchToRgbString(0.61, c1, h1),
      secondary: oklchToRgbString(0.58, c2, resolvedH2),
      tertiary: oklchToRgbString(0.55, c3, h3),
    };
  }

  const c1 = clamp(Math.max(profile.primary.c, 0.09) * 0.9, 0.095, 0.17);
  const c2 = clamp(Math.max(profile.accent.c, 0.09) * 0.88, 0.09, 0.165);
  const c3 = clamp(c1 * 0.82, 0.08, 0.145);
  return {
    primary: oklchToRgbString(0.73, c1, h1),
    secondary: oklchToRgbString(0.75, c2, resolvedH2),
    tertiary: oklchToRgbString(0.76, c3, h3),
  };
}
