/**
 * @file coverThemePalette.ts
 * @description 封面主题色提取与 3D 书本内页深浅色动态调色板生成器
 * 通过低分辨率离屏采样与色相分桶加权算法提取封面主色与点缀色，
 * 并基于深浅色模式与人眼色相感知亮度补偿，派生高对比度、低视觉疲劳的精装内页配色体系。
 */

import { CoverAspectRatio } from '@/types/settings';
import { DEFAULT_COVER_ASPECT_RATIO, getCoverRatioMetrics } from '@/utils/coverAspectRatio';
import { BOOK_COLOR_CONFIG, getBookThemeColors } from './config';

/** HSL 色彩三元组（h: 0~360, s: 0~100, l: 0~100） */
export interface HslColor {
  h: number;
  s: number;
  l: number;
}

/** 封面图像提取出的色彩画像 */
export interface CoverColorProfile {
  /** 主色调（用于内页底色、边框与装订阴影色相） */
  primary: HslColor;
  /** 点缀色调（用于分割线、角标与章节序号） */
  accent: HslColor;
  /** 是否为黑白/极低饱和度中性封面 */
  isNeutral: boolean;
}

/** 书本内页与光盘动态渲染配色板 */
export interface BookThemePalette {
  pageBg: string;
  caseEdge: string;
  border: string;
  borderAccent: string;
  borderFaint: string;
  accent: string;
  accentSoft: string;
  highlight: string;
  textPrimary: string;
  textSecondary: string;
  textBody: string;
  textMuted: string;
  recessBg: string;
  recessInner: string;
  recessBorder: string;
  centerHole: string;
  holeShadow: string;
  spindleTeeth: string;
  spineShadow: string;
  discRimInner: string;
  discRimOuter: string;
  discHub: string;
  discMirrorRing: string;
  discFallbackStart: string;
  discFallbackEnd: string;
  discShadow: typeof BOOK_COLOR_CONFIG.discShadow;
}

/** 封面采样区域模式（full = 整图采样，front-right = 仅采样宽幅封套右半正页） */
export type CoverSampleRegion = 'full' | 'front-right';

/** 视频封面翻转卡片背面动态配色板 */
export interface CoverCardBackPalette {
  bgBase: string;
  bgDeep: string;
  bgGlow: string;
  surface: string;
  surfaceHover: string;
  border: string;
  borderFaint: string;
  textPrimary: string;
  textSecondary: string;
  textBody: string;
  textMuted: string;
  accent: string;
  accentSoft: string;
  accentBorder: string;
  ctaBg: string;
  ctaBgHover: string;
  ctaText: string;
  iconBtnBg: string;
  iconBtnBgHover: string;
}

// 采样离屏画布边长与色相分桶数（32x32 采样兼顾色准与毫秒级零卡顿）
const SAMPLE_SIZE = 32;
const HUE_BUCKET_COUNT = 24;

// 模块级复用离屏采样画布与 WeakMap 提取缓存（同一张封面按采样区域与比例各自仅提取一次）
let sharedSampleCanvas: HTMLCanvasElement | null = null;
let sharedSampleCtx: CanvasRenderingContext2D | null = null;
const profileCacheFull = new WeakMap<HTMLCanvasElement | HTMLImageElement, CoverColorProfile>();
const profileCacheFrontRight = new WeakMap<
  HTMLCanvasElement | HTMLImageElement,
  Map<string, CoverColorProfile>
>();

// 数值范围钳制工具
function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

// 归一化色相角至 [0, 360)
function normalizeHue(hue: number): number {
  return ((hue % 360) + 360) % 360;
}

/**
 * 计算两个色相角之间的最短圆周夹角（0~180°）
 * @param a 色相角 A
 * @param b 色相角 B
 */
function hueDistance(a: number, b: number): number {
  const diff = Math.abs(normalizeHue(a) - normalizeHue(b));
  return diff > 180 ? 360 - diff : diff;
}

/**
 * 将 RGB (0~255) 转换为 HSL (h: 0~360, s: 0~100, l: 0~100)
 * @param r 红色通道
 * @param g 绿色通道
 * @param b 蓝色通道
 */
function rgbToHsl(r: number, g: number, b: number): HslColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const l = (max + min) / 2;

  if (delta === 0) {
    return { h: 0, s: 0, l: l * 100 };
  }

  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let h: number;
  if (max === rn) {
    h = (gn - bn) / delta + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / delta + 2;
  } else {
    h = (rn - gn) / delta + 4;
  }

  return {
    h: normalizeHue(h * 60),
    s: s * 100,
    l: l * 100,
  };
}

/**
 * 生成标准 CSS hsl() 字符串
 * @param h 色相 (0~360)
 * @param s 饱和度 (0~100)
 * @param l 明度 (0~100)
 */
function formatHsl(h: number, s: number, l: number): string {
  return `hsl(${Math.round(normalizeHue(h))}, ${Math.round(clampNumber(s, 0, 100))}%, ${Number(clampNumber(l, 0, 100).toFixed(1))}%)`;
}

/**
 * 生成标准 CSS hsla() 字符串
 * @param h 色相 (0~360)
 * @param s 饱和度 (0~100)
 * @param l 明度 (0~100)
 * @param alpha 不透明度 (0~1)
 */
function formatHsla(h: number, s: number, l: number, alpha: number): string {
  return `hsla(${Math.round(normalizeHue(h))}, ${Math.round(clampNumber(s, 0, 100))}%, ${Number(clampNumber(l, 0, 100).toFixed(1))}%, ${Number(clampNumber(alpha, 0, 1).toFixed(3))})`;
}

// 获取复用的低分辨率采样上下文
function getSampleContext(): CanvasRenderingContext2D | null {
  if (sharedSampleCtx) return sharedSampleCtx;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = SAMPLE_SIZE;
  canvas.height = SAMPLE_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  sharedSampleCanvas = canvas;
  sharedSampleCtx = ctx;
  return ctx;
}

// 生成中性无彩色封面兜底画像
function createNeutralProfile(warmthBias: number = 0): CoverColorProfile {
  const hue = warmthBias > 0.04 ? 34 : 216;
  const sat = warmthBias > 0.04 ? 14 : 12;
  return {
    primary: { h: hue, s: sat, l: 42 },
    accent: { h: hue, s: sat + 6, l: 55 },
    isNeutral: true,
  };
}

/**
 * 从封面图像中提取主题色画像（主色与点缀色）
 * 结果基于源图像引用弱引用缓存，同封面同采样模式重复调用零计算开销
 * @param frontImage 封面图像元素或离屏 Canvas
 * @param sampleRegion 采样区域：full 为整图采样，front-right 为宽幅封套右半正页采样
 * @param coverRatio 可选自定义封面比例配置
 * @returns 提取后的封面色彩画像
 */
export function extractCoverColorProfile(
  frontImage?: HTMLCanvasElement | HTMLImageElement,
  sampleRegion: CoverSampleRegion = 'full',
  coverRatio: CoverAspectRatio = DEFAULT_COVER_ASPECT_RATIO
): CoverColorProfile {
  if (!frontImage) {
    return createNeutralProfile(0);
  }

  const ratioMetrics = getCoverRatioMetrics(coverRatio);
  const ratioCacheKey = `${ratioMetrics.frontWidthRatio.toFixed(4)}:${ratioMetrics.spreadAspectThreshold.toFixed(4)}`;

  const getCachedProfile = (): CoverColorProfile | undefined => {
    if (sampleRegion === 'front-right') {
      return profileCacheFrontRight.get(frontImage)?.get(ratioCacheKey);
    }
    return profileCacheFull.get(frontImage);
  };

  const setCachedProfile = (profile: CoverColorProfile): void => {
    if (sampleRegion === 'front-right') {
      let byRatio = profileCacheFrontRight.get(frontImage);
      if (!byRatio) {
        byRatio = new Map();
        profileCacheFrontRight.set(frontImage, byRatio);
      }
      byRatio.set(ratioCacheKey, profile);
    } else {
      profileCacheFull.set(frontImage, profile);
    }
  };

  const cached = getCachedProfile();
  if (cached) {
    return cached;
  }

  const ctx = getSampleContext();
  if (!ctx || !sharedSampleCanvas) {
    return createNeutralProfile(0);
  }

  let data: Uint8ClampedArray;
  try {
    ctx.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    const srcW =
      frontImage instanceof HTMLImageElement
        ? frontImage.naturalWidth || frontImage.width
        : frontImage.width;
    const srcH =
      frontImage instanceof HTMLImageElement
        ? frontImage.naturalHeight || frontImage.height
        : frontImage.height;

    if (
      sampleRegion === 'front-right' &&
      srcW > 0 &&
      srcH > 0 &&
      srcW / srcH > ratioMetrics.spreadAspectThreshold
    ) {
      // 单页封面模式下仅采样宽幅封套右半正页区域，与实际展示画面主色保持一致
      const frontWidth = srcW * ratioMetrics.frontWidthRatio;
      const sourceX = Math.max(0, srcW - frontWidth);
      ctx.drawImage(frontImage, sourceX, 0, frontWidth, srcH, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    } else {
      ctx.drawImage(frontImage, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    }
    data = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
  } catch {
    const fallback = createNeutralProfile(0);
    setCachedProfile(fallback);
    return fallback;
  }

  interface HueBucket {
    score: number;
    weight: number;
    rSum: number;
    gSum: number;
    bSum: number;
  }

  const buckets: HueBucket[] = Array.from({ length: HUE_BUCKET_COUNT }, () => ({
    score: 0,
    weight: 0,
    rSum: 0,
    gSum: 0,
    bSum: 0,
  }));

  let totalWeight = 0;
  let chromaticWeight = 0;
  let warmthSum = 0;

  for (let y = 0; y < SAMPLE_SIZE; y++) {
    const ny = (y + 0.5) / SAMPLE_SIZE - 0.5;
    for (let x = 0; x < SAMPLE_SIZE; x++) {
      const idx = (y * SAMPLE_SIZE + x) * 4;
      const alpha = data[idx + 3];
      if (alpha < 140) continue;

      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      // 中心主体权重略高于四周边缘，降低黑边/白边对主色的干扰
      const nx = (x + 0.5) / SAMPLE_SIZE - 0.5;
      const radialDist = Math.sqrt(nx * nx + ny * ny);
      const spatialWeight = 1.15 - clampNumber(radialDist * 0.7, 0, 0.5);

      totalWeight += spatialWeight;
      warmthSum += ((r - b) / 255) * spatialWeight;

      const hsl = rgbToHsl(r, g, b);

      // 过滤纯黑、纯白及低饱和灰噪像素
      if (hsl.s < 14 || hsl.l < 7 || hsl.l > 93) continue;

      chromaticWeight += spatialWeight;
      const satNorm = hsl.s / 100;
      const lumBalance = 1 - Math.abs(hsl.l / 100 - 0.5) * 0.92;
      const pixelScore = spatialWeight * (0.3 + satNorm * 1.45) * clampNumber(lumBalance, 0.25, 1);

      const bucketIndex = Math.floor(hsl.h / (360 / HUE_BUCKET_COUNT)) % HUE_BUCKET_COUNT;
      const bucket = buckets[bucketIndex];
      bucket.score += pixelScore;
      bucket.weight += spatialWeight;
      bucket.rSum += r * spatialWeight;
      bucket.gSum += g * spatialWeight;
      bucket.bSum += b * spatialWeight;
    }
  }

  // 有效彩色像素占比过低时视为黑白/中性封面
  const chromaticRatio = totalWeight > 0 ? chromaticWeight / totalWeight : 0;
  if (chromaticRatio < 0.06) {
    const neutral = createNeutralProfile(totalWeight > 0 ? warmthSum / totalWeight : 0);
    setCachedProfile(neutral);
    return neutral;
  }

  // 将有效桶按得分降序排序并计算各桶加权平均 HSL
  const rankedBuckets = buckets
    .filter((b) => b.weight > 0 && b.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((b) => ({
      score: b.score,
      hsl: rgbToHsl(b.rSum / b.weight, b.gSum / b.weight, b.bSum / b.weight),
    }));

  if (rankedBuckets.length === 0) {
    const neutral = createNeutralProfile(totalWeight > 0 ? warmthSum / totalWeight : 0);
    setCachedProfile(neutral);
    return neutral;
  }

  const primary = rankedBuckets[0].hsl;

  // 寻找与主色色相拉开距离（>= 32°）的次亮点缀色；单色系封面则取临近和谐偏移色
  const distinctAccent = rankedBuckets.find(
    (entry) => hueDistance(entry.hsl.h, primary.h) >= 32 && entry.score >= rankedBuckets[0].score * 0.12
  );
  const accent: HslColor = distinctAccent
    ? distinctAccent.hsl
    : {
        h: normalizeHue(primary.h + 24),
        s: clampNumber(primary.s + 10, 32, 78),
        l: clampNumber(primary.l + 8, 38, 66),
      };

  const profile: CoverColorProfile = {
    primary,
    accent,
    isNeutral: false,
  };
  setCachedProfile(profile);
  return profile;
}

/**
 * 计算人眼对不同色相的感知亮度偏移量
 * 黄/绿/青色系（45°~190°）感知亮度较高，深蓝/紫系（215°~285°）感知亮度较低
 * @param hue 色相角 (0~360)
 */
function getPerceptualHueOffset(hue: number): number {
  const h = normalizeHue(hue);
  if (h >= 45 && h <= 190) {
    // 黄绿色系略压明度避免刺眼或发灰
    const mid = 115;
    const proximity = 1 - Math.abs(h - mid) / 75;
    return -1.6 * clampNumber(proximity, 0, 1);
  }
  if (h >= 215 && h <= 285) {
    // 蓝紫色系略微抬升 1% 明度避免在深色模式下塌缩为纯黑
    const mid = 250;
    const proximity = 1 - Math.abs(h - mid) / 35;
    return 1.2 * clampNumber(proximity, 0, 1);
  }
  return 0;
}

/**
 * 基于封面色彩画像与当前深浅主题模式生成完整的书本内页动态配色板
 * 深色模式下整体底色更沉邃深暗，浅色模式下呈现温润克制的特种艺术纸质感
 * @param profile 封面色彩画像（为空时回退至默认主题配色）
 * @param isDark 是否为暗色主题
 */
export function createBookThemePalette(
  profile: CoverColorProfile | null | undefined,
  isDark: boolean
): BookThemePalette {
  if (!profile) {
    const base = getBookThemeColors(isDark);
    return {
      ...base,
      caseEdge: base.pageBg,
      accent: isDark ? '#cbd5e1' : '#475569',
      accentSoft: isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(71, 85, 105, 0.09)',
      textMuted: isDark ? 'rgba(203, 213, 225, 0.5)' : 'rgba(51, 65, 85, 0.55)',
      recessInner: isDark ? 'rgba(0, 0, 0, 0.25)' : 'rgba(0, 0, 0, 0.03)',
      spineShadow: isDark ? 'rgba(0, 0, 0, 0.42)' : 'rgba(15, 23, 42, 0.16)',
    };
  }

  const h = profile.primary.h;
  const ah = profile.accent.h;
  const primarySat = profile.isNeutral ? 10 : profile.primary.s;
  const accentSat = profile.isNeutral ? 14 : profile.accent.s;
  const hueOffset = getPerceptualHueOffset(h);
  const accentHueOffset = getPerceptualHueOffset(ah);

  if (isDark) {
    // 深色模式：压低明度至 9%~12% 呈现更深邃沉静的封面专属底色，避免发灰或刺眼
    const bgSat = profile.isNeutral ? 11 : clampNumber(primarySat * 0.44, 18, 38);
    const bgL = clampNumber(10.5 + hueOffset * 0.9, 8.8, 12.2);
    const caseEdgeL = clampNumber(bgL + 2.2, 10.5, 14.5);
    const accSat = profile.isNeutral ? 16 : clampNumber(accentSat * 0.76, 36, 70);
    const accL = clampNumber(68 + accentHueOffset * 1.4, 62, 74);

    return {
      pageBg: formatHsl(h, bgSat, bgL),
      caseEdge: formatHsl(h, clampNumber(bgSat * 0.9, 10, 32), caseEdgeL),
      border: formatHsla(h, clampNumber(bgSat * 0.9, 12, 34), 78, 0.17),
      borderAccent: formatHsla(ah, accSat, accL, 0.44),
      borderFaint: formatHsla(h, clampNumber(bgSat * 0.75, 10, 28), 76, 0.08),
      accent: formatHsl(ah, accSat, accL),
      accentSoft: formatHsla(ah, accSat, 58, 0.16),
      highlight: formatHsla(h, 28, 92, 0.15),
      textPrimary: formatHsl(h, profile.isNeutral ? 8 : 18, 94),
      textSecondary: formatHsl(h, profile.isNeutral ? 10 : 22, 68),
      textBody: formatHsla(h, profile.isNeutral ? 8 : 16, 90, 0.82),
      textMuted: formatHsla(h, profile.isNeutral ? 8 : 18, 72, 0.56),
      recessBg: formatHsla(h, clampNumber(bgSat + 8, 12, 42), 4.5, 0.56),
      recessInner: formatHsla(h, bgSat, 7.5, 0.4),
      recessBorder: 'rgba(0, 0, 0, 0.58)',
      centerHole: formatHsl(h, clampNumber(bgSat * 0.8, 10, 32), 5.5),
      holeShadow: 'rgba(0, 0, 0, 0.68)',
      spindleTeeth: formatHsl(h, clampNumber(bgSat * 0.9, 12, 34), 16.5),
      spineShadow: 'rgba(0, 0, 0, 0.5)',
      discRimInner: formatHsla(h, 24, 92, 0.09),
      discRimOuter: formatHsla(h, 24, 94, 0.18),
      discHub: formatHsla(h, clampNumber(bgSat * 0.9, 12, 34), 12.5, 0.94),
      discMirrorRing: formatHsla(ah, clampNumber(accSat * 0.5, 10, 36), 88, 0.25),
      discFallbackStart: formatHsl(h, clampNumber(bgSat + 6, 14, 38), 22),
      discFallbackEnd: formatHsl(h, clampNumber(bgSat + 2, 12, 34), 9),
      discShadow: BOOK_COLOR_CONFIG.discShadow,
    };
  }

  // 浅色模式：以封面主色色相生成温润高雅的特种艺术纸底色，同时保持高阅读对比度
  const bgSat = profile.isNeutral ? 10 : clampNumber(primarySat * 0.34, 14, 28);
  const bgL = clampNumber(91.5 + hueOffset * 0.5, 89.5, 93.0);
  const caseEdgeL = clampNumber(bgL - 5.5, 84.0, 87.5);
  const accSat = profile.isNeutral ? 18 : clampNumber(accentSat * 0.7, 36, 66);
  const accL = clampNumber(36 + accentHueOffset * 2.2, 30, 42);

  return {
    pageBg: formatHsl(h, bgSat, bgL),
    caseEdge: formatHsl(h, clampNumber(bgSat * 0.9, 10, 26), caseEdgeL),
    border: formatHsla(h, clampNumber(bgSat + 8, 12, 34), 22, 0.15),
    borderAccent: formatHsla(ah, accSat, accL, 0.38),
    borderFaint: formatHsla(h, clampNumber(bgSat + 4, 10, 28), 24, 0.075),
    accent: formatHsl(ah, accSat, accL),
    accentSoft: formatHsla(ah, accSat, 42, 0.1),
    highlight: 'rgba(255, 255, 255, 0.68)',
    textPrimary: formatHsl(h, profile.isNeutral ? 12 : 26, 15),
    textSecondary: formatHsl(h, profile.isNeutral ? 12 : 20, 38),
    textBody: formatHsla(h, profile.isNeutral ? 12 : 22, 17, 0.84),
    textMuted: formatHsla(h, profile.isNeutral ? 10 : 18, 34, 0.58),
    recessBg: formatHsla(h, clampNumber(bgSat + 8, 12, 34), 24, 0.078),
    recessInner: formatHsla(h, clampNumber(bgSat + 4, 10, 30), 20, 0.045),
    recessBorder: formatHsla(h, clampNumber(bgSat + 6, 12, 32), 18, 0.17),
    centerHole: formatHsl(h, clampNumber(bgSat * 0.8, 10, 24), 78),
    holeShadow: formatHsla(h, clampNumber(bgSat + 6, 12, 32), 14, 0.24),
    spindleTeeth: formatHsl(h, clampNumber(bgSat * 0.85, 10, 26), 66),
    spineShadow: formatHsla(h, clampNumber(bgSat + 10, 12, 36), 14, 0.18),
    discRimInner: 'rgba(255, 255, 255, 0.24)',
    discRimOuter: 'rgba(255, 255, 255, 0.44)',
    discHub: formatHsla(h, clampNumber(bgSat * 0.9, 10, 26), 88, 0.94),
    discMirrorRing: 'rgba(255, 255, 255, 0.62)',
    discFallbackStart: formatHsl(h, clampNumber(bgSat + 4, 12, 28), 80),
    discFallbackEnd: formatHsl(h, clampNumber(bgSat + 6, 14, 30), 66),
    discShadow: BOOK_COLOR_CONFIG.discShadow,
  };
}

/**
 * 计算浅色模式下主操作按钮的目标明度（按色相人眼感知亮度动态校准）
 * 黄/绿/青色系适度压低明度以确保白字高对比度，蓝/紫色系适度提亮避免塌缩为深灰黑
 * @param hue 色相角 (0~360)
 */
function getLightCtaLightness(hue: number): number {
  const h = normalizeHue(hue);
  if (h >= 35 && h <= 195) {
    const proximity = 1 - Math.abs(h - 105) / 90;
    return clampNumber(38.5 - 4.5 * clampNumber(proximity, 0, 1), 34, 39);
  }
  if (h >= 210 && h <= 290) {
    const proximity = 1 - Math.abs(h - 248) / 42;
    return clampNumber(46 + 4.5 * clampNumber(proximity, 0, 1), 45, 50.5);
  }
  return 44;
}

/**
 * 基于封面色彩画像与当前深浅主题模式生成翻转预览卡片背面的语义配色板
 * 深色模式下进一步压低底色明度以呈现深邃沉静的暗调层次，浅色模式下呈现清润高可读的封面主色纸感
 * @param profile 封面色彩画像（为空时回退至默认中性配色）
 * @param isDark 是否为深色主题
 */
export function createCoverCardBackPalette(
  profile: CoverColorProfile | null | undefined,
  isDark: boolean
): CoverCardBackPalette {
  const effectiveProfile = profile ?? createNeutralProfile(0);
  const h = effectiveProfile.primary.h;
  const ah = effectiveProfile.accent.h;
  const primarySat = effectiveProfile.isNeutral ? 10 : effectiveProfile.primary.s;
  const accentSat = effectiveProfile.isNeutral ? 14 : effectiveProfile.accent.s;
  const hueOffset = getPerceptualHueOffset(h);
  const accentHueOffset = getPerceptualHueOffset(ah);

  if (isDark) {
    // 深色模式：底色明度压低至 7.5%~10.5%（底部进一步下探至 ~6%），呈现深邃沉稳的封面主题暗色
    const bgSat = effectiveProfile.isNeutral ? 10 : clampNumber(primarySat * 0.46, 18, 40);
    const bgL = clampNumber(9.2 + hueOffset * 0.85, 7.6, 10.8);
    const bgDeepL = clampNumber(bgL - 2.6, 5.2, 8.2);
    const accSat = effectiveProfile.isNeutral ? 16 : clampNumber(accentSat * 0.78, 38, 72);
    const accL = clampNumber(70 + accentHueOffset * 1.4, 65, 76);
    const ctaSat = effectiveProfile.isNeutral ? 14 : clampNumber(accentSat * 0.76, 38, 70);
    const ctaL = effectiveProfile.isNeutral
      ? 90
      : clampNumber(72 + accentHueOffset * 1.6, 67, 78);

    return {
      bgBase: formatHsl(h, bgSat, bgL),
      bgDeep: formatHsl(h, clampNumber(bgSat + 4, 12, 44), bgDeepL),
      bgGlow: formatHsla(ah, accSat, 52, 0.14),
      surface: formatHsla(h, clampNumber(bgSat * 0.85, 10, 34), 84, 0.08),
      surfaceHover: formatHsla(h, clampNumber(bgSat * 0.85, 10, 34), 88, 0.14),
      border: formatHsla(h, clampNumber(bgSat * 0.9, 12, 36), 80, 0.16),
      borderFaint: formatHsla(h, clampNumber(bgSat * 0.8, 10, 30), 78, 0.09),
      textPrimary: formatHsl(h, effectiveProfile.isNeutral ? 8 : 16, 95),
      textSecondary: formatHsl(h, effectiveProfile.isNeutral ? 10 : 20, 72),
      textBody: formatHsla(h, effectiveProfile.isNeutral ? 8 : 14, 91, 0.85),
      textMuted: formatHsla(h, effectiveProfile.isNeutral ? 8 : 16, 76, 0.66),
      accent: formatHsl(ah, accSat, accL),
      accentSoft: formatHsla(ah, accSat, 58, 0.17),
      accentBorder: formatHsla(ah, accSat, accL, 0.3),
      ctaBg: formatHsl(effectiveProfile.isNeutral ? h : ah, ctaSat, ctaL),
      ctaBgHover: formatHsl(
        effectiveProfile.isNeutral ? h : ah,
        ctaSat,
        clampNumber(ctaL + 5, 72, 95)
      ),
      ctaText: formatHsl(h, effectiveProfile.isNeutral ? 12 : 26, 9),
      iconBtnBg: formatHsla(h, clampNumber(bgSat * 0.85, 10, 34), 88, 0.11),
      iconBtnBgHover: formatHsla(h, clampNumber(bgSat * 0.85, 10, 34), 92, 0.2),
    };
  }

  // 浅色模式：以封面主色生成温润清透的微着色底色，主按钮提取封面鲜明主题色并按色相校准明度
  const bgSat = effectiveProfile.isNeutral ? 10 : clampNumber(primarySat * 0.36, 15, 32);
  const bgL = clampNumber(92.2 + hueOffset * 0.5, 90.2, 93.8);
  const bgDeepL = clampNumber(bgL - 4.4, 86.0, 89.6);
  const accSat = effectiveProfile.isNeutral ? 18 : clampNumber(accentSat * 0.78, 42, 72);
  const accL = clampNumber(37 + accentHueOffset * 2.4, 31, 44);
  const ctaHue = effectiveProfile.isNeutral ? h : ah;
  const ctaSat = effectiveProfile.isNeutral ? 16 : clampNumber(accentSat * 0.84, 52, 76);
  const ctaL = effectiveProfile.isNeutral ? 28 : getLightCtaLightness(ctaHue);
  const tintedNeutralSat = effectiveProfile.isNeutral ? 12 : clampNumber(bgSat + 14, 18, 46);

  return {
    bgBase: formatHsl(h, bgSat, bgL),
    bgDeep: formatHsl(h, clampNumber(bgSat + 4, 12, 36), bgDeepL),
    bgGlow: formatHsla(ah, accSat, 62, 0.14),
    surface: formatHsla(h, tintedNeutralSat, 26, 0.075),
    surfaceHover: formatHsla(h, tintedNeutralSat, 26, 0.135),
    border: formatHsla(h, clampNumber(bgSat + 10, 12, 38), 22, 0.16),
    borderFaint: formatHsla(h, clampNumber(bgSat + 6, 10, 32), 24, 0.1),
    textPrimary: formatHsl(h, effectiveProfile.isNeutral ? 12 : 28, 13),
    textSecondary: formatHsl(h, effectiveProfile.isNeutral ? 12 : 22, 34),
    textBody: formatHsla(h, effectiveProfile.isNeutral ? 12 : 22, 16, 0.86),
    textMuted: formatHsla(h, effectiveProfile.isNeutral ? 10 : 18, 30, 0.72),
    accent: formatHsl(ah, accSat, accL),
    accentSoft: formatHsla(ah, accSat, 46, 0.13),
    accentBorder: formatHsla(ah, accSat, accL, 0.28),
    ctaBg: formatHsl(ctaHue, ctaSat, ctaL),
    ctaBgHover: formatHsl(ctaHue, clampNumber(ctaSat + 4, 16, 82), clampNumber(ctaL - 5, 22, 46)),
    ctaText: '#ffffff',
    iconBtnBg: formatHsla(h, tintedNeutralSat, 26, 0.085),
    iconBtnBgHover: formatHsla(h, tintedNeutralSat, 26, 0.16),
  };
}
