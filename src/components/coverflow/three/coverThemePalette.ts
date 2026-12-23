/**
 * @file coverThemePalette.ts
 * @description 封面主题色提取与 3D 书本内页 / 翻转卡片深浅色动态调色板生成器
 * 优先从正面封面区域采样，通过 OKLab / OKLCH 感知色彩空间、强肤色抑制与基于封面视觉指纹的多候选加权挑选，
 * 提取高辨识度且封面间富有区分度的主色与点缀色；在浅色模式下可依据封面自身明暗氛围自适应呈现深色或浅色内页。
 */

import { CoverAspectRatio } from '@/types/settings';
import { DEFAULT_COVER_ASPECT_RATIO, getCoverRatioMetrics } from '@/utils/coverAspectRatio';
import { BOOK_COLOR_CONFIG, getBookThemeColors } from './config';

/** OKLCH 感知色彩三元组（l: 0~1, c: 0~0.4, h: 0~360） */
export interface OklchColor {
  l: number;
  c: number;
  h: number;
}

/** 封面图像提取出的色彩画像 */
export interface CoverColorProfile {
  /** 主色调（用于内页底色、边框与装订阴影色相） */
  primary: OklchColor;
  /** 点缀色调（用于分割线、角标、按钮与章节序号） */
  accent: OklchColor;
  /** 是否为黑白/极低饱和度中性封面 */
  isNeutral: boolean;
  /** 正面封面整体感知明度均值（0~1） */
  coverLightness: number;
  /** 正面封面暗调区域面积占比（L < 0.36，0~1） */
  darkRatio: number;
  /** 基于封面像素特征生成的确定性视觉指纹（0~1，用于多候选自然区分与微调明度层次） */
  visualSeed: number;
}

/** 书本内页与光盘动态渲染配色板 */
export interface BookThemePalette {
  /** 当前内页是否采用深色基底（浅色主题下深色封面也会自适应启用深色基底） */
  isDarkSurface: boolean;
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

/** 封面采样区域模式（front-right = 优先采样宽幅封套右半正面封面，full = 整图采样） */
export type CoverSampleRegion = 'full' | 'front-right';

/** 视频封面翻转卡片背面动态配色板 */
export interface CoverCardBackPalette {
  /** 当前卡片背面是否采用深色基底 */
  isDarkSurface: boolean;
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

// 采样离屏画布尺寸与环形色相分桶数（64x64 保留封面细节且单次提取低于 1ms）
const SAMPLE_SIZE = 64;
const HUE_BIN_COUNT = 36;
const EDGE_INSET_RATIO = 0.03;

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

// 单通道 sRGB (0~255) 转线性光强度 (0~1)
function srgbChannelToLinear(channel: number): number {
  const v = channel / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

// 单通道线性光强度 (0~1) 转 sRGB (0~255)
function linearToSrgbChannel(linear: number): number {
  const clamped = clampNumber(linear, 0, 1);
  const encoded =
    clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(clampNumber(encoded, 0, 1) * 255);
}

/**
 * 将 sRGB (0~255) 转换为 OKLab (L, a, b) 与 OKLCH (l, c, h)
 * @param r 红色通道
 * @param g 绿色通道
 * @param b 蓝色通道
 */
function rgbToOklabLch(
  r: number,
  g: number,
  b: number
): { l: number; a: number; b: number; c: number; h: number } {
  const lr = srgbChannelToLinear(r);
  const lg = srgbChannelToLinear(g);
  const lb = srgbChannelToLinear(b);

  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;

  const lRoot = Math.cbrt(l);
  const mRoot = Math.cbrt(m);
  const sRoot = Math.cbrt(s);

  const L = 0.2104542553 * lRoot + 0.793617785 * mRoot - 0.0040720468 * sRoot;
  const A = 1.9779984951 * lRoot - 2.428592205 * mRoot + 0.4505937099 * sRoot;
  const B = 0.0259040371 * lRoot + 0.7827717662 * mRoot - 0.808675766 * sRoot;

  const C = Math.hypot(A, B);
  const H = C > 1e-6 ? normalizeHue((Math.atan2(B, A) * 180) / Math.PI) : 0;

  return { l: L, a: A, b: B, c: C, h: H };
}

/**
 * 将 OKLab (L, a, b) 转换为线性 sRGB 三元组（可能超出 [0, 1] 色域）
 * @param L 感知明度
 * @param a 绿红轴分量
 * @param b 蓝黄轴分量
 */
function oklabToLinearRgb(L: number, a: number, b: number): [number, number, number] {
  const lRoot = L + 0.3963377774 * a + 0.2158037573 * b;
  const mRoot = L - 0.1055613458 * a - 0.0638541728 * b;
  const sRoot = L - 0.0894841775 * a - 1.291485548 * b;

  const l = lRoot * lRoot * lRoot;
  const m = mRoot * mRoot * mRoot;
  const s = sRoot * sRoot * sRoot;

  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

// 判定线性 sRGB 三元组是否位于标准 sRGB 色域内
function isLinearRgbInGamut(rgb: [number, number, number]): boolean {
  return rgb[0] >= 0 && rgb[0] <= 1 && rgb[1] >= 0 && rgb[1] <= 1 && rgb[2] >= 0 && rgb[2] <= 1;
}

/**
 * 二分求解指定 OKLCH 明度与色相下的最大可用 sRGB 色度上限
 * @param L 感知明度 (0~1)
 * @param cosH 色相余弦值
 * @param sinH 色相正弦值
 */
function findMaxGamutChroma(L: number, cosH: number, sinH: number): number {
  let lo = 0;
  let hi = 0.38;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) * 0.5;
    if (isLinearRgbInGamut(oklabToLinearRgb(L, mid * cosH, mid * sinH))) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * 将 OKLCH 安全映射到 sRGB 整数通道（按色域余量钳制色度，杜绝通道裁切与色相偏移）
 * @param l 感知明度 (0~1)
 * @param c 目标感知色度 (0~0.38)
 * @param h 感知色相角 (0~360)
 * @param gamutHeadroom 最大色域占比上限（< 1 可防止暗底/浅底通道贴边发脏）
 */
function oklchToSrgb(
  l: number,
  c: number,
  h: number,
  gamutHeadroom: number = 1
): [number, number, number] {
  const safeL = clampNumber(l, 0, 1);
  const safeC = Math.max(0, c);
  if (safeC <= 1e-5) {
    const gray = linearToSrgbChannel(oklabToLinearRgb(safeL, 0, 0)[0]);
    return [gray, gray, gray];
  }

  const rad = (normalizeHue(h) * Math.PI) / 180;
  const cosH = Math.cos(rad);
  const sinH = Math.sin(rad);

  const maxC = findMaxGamutChroma(safeL, cosH, sinH) * clampNumber(gamutHeadroom, 0.1, 1);
  const clampedC = Math.min(safeC, maxC);
  const linearRgb = oklabToLinearRgb(safeL, clampedC * cosH, clampedC * sinH);

  return [
    linearToSrgbChannel(linearRgb[0]),
    linearToSrgbChannel(linearRgb[1]),
    linearToSrgbChannel(linearRgb[2]),
  ];
}

/**
 * 将 OKLCH 格式化为标准 CSS / Three.js 兼容的 rgb() 字符串
 * @param l 感知明度 (0~1)
 * @param c 感知色度 (0~0.38)
 * @param h 感知色相角 (0~360)
 * @param gamutHeadroom 色域安全余量系数
 */
function formatOklchRgb(l: number, c: number, h: number, gamutHeadroom: number = 0.94): string {
  const [r, g, b] = oklchToSrgb(l, c, h, gamutHeadroom);
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * 将 OKLCH 格式化为标准 CSS rgba() 字符串
 * @param l 感知明度 (0~1)
 * @param c 感知色度 (0~0.38)
 * @param h 感知色相角 (0~360)
 * @param alpha 不透明度 (0~1)
 * @param gamutHeadroom 色域安全余量系数
 */
function formatOklchRgba(
  l: number,
  c: number,
  h: number,
  alpha: number,
  gamutHeadroom: number = 0.94
): string {
  const [r, g, b] = oklchToSrgb(l, c, h, gamutHeadroom);
  return `rgba(${r}, ${g}, ${b}, ${Number(clampNumber(alpha, 0, 1).toFixed(3))})`;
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

/**
 * 生成中性无彩色封面兜底画像（保留原图冷暖倾向与明暗氛围）
 * @param warmthBias 冷暖偏移量
 * @param coverLightness 封面整体明度均值
 * @param darkRatio 封面暗区面积占比
 * @param visualSeed 确定性视觉指纹
 */
function createNeutralProfile(
  warmthBias: number = 0,
  coverLightness: number = 0.55,
  darkRatio: number = 0.25,
  visualSeed: number = 0.5
): CoverColorProfile {
  const hue = warmthBias > 0.008 ? 68 : 248;
  return {
    primary: { l: coverLightness, c: 0.012, h: hue },
    accent: { l: clampNumber(coverLightness + 0.12, 0.45, 0.72), c: 0.016, h: hue },
    isNeutral: true,
    coverLightness,
    darkRatio,
    visualSeed,
  };
}

/**
 * 计算人像常见肤色与暖粉室内光区间的抑制因子
 * 覆盖 OKLCH 中红润白皙（12°~38°）、暖肤（38°~56°）、小麦/阴影肤色（45°~68°）的低中色度区间，
 * 防止人物大面积肤色压倒服装、背景与标题色，造成大量封面落入淡粉色；高色度正红/橙金不受影响
 * @param l 感知明度
 * @param c 感知色度
 * @param h 感知色相角 (0~360)
 */
function getSkinToneDampening(l: number, c: number, h: number): number {
  if (h < 10 || h > 72 || l < 0.44 || l > 0.92 || c < 0.022 || c > 0.105) {
    return 1;
  }
  const hueCenter = 1 - Math.abs(h - 38) / 34;
  const lumCenter = 1 - Math.abs(l - 0.72) / 0.28;
  const chromaCenter = 1 - Math.abs(c - 0.058) / 0.048;
  const overlap =
    clampNumber(hueCenter, 0, 1) * clampNumber(lumCenter, 0, 1) * clampNumber(chromaCenter, 0, 1);
  return 1 - 0.82 * Math.pow(overlap, 0.65);
}

/**
 * 判定聚合后的色簇是否落入常见低中饱和肤色/暖肉粉区间
 * @param color OKLCH 色簇中心
 */
function isSkinLikeCluster(color: OklchColor): boolean {
  return color.h >= 12 && color.h <= 66 && color.l >= 0.48 && color.l <= 0.91 && color.c <= 0.095;
}

/**
 * 根据封面采样像素生成确定性视觉指纹（0~1）与次级哈希，用于多候选间的自然分散
 * @param data 采样画布 RGBA 像素数据
 */
function computeVisualSeeds(data: Uint8ClampedArray): { primarySeed: number; toneSeed: number } {
  let hash1 = 2166136261;
  let hash2 = 335903614;
  const step = Math.max(1, Math.floor(SAMPLE_SIZE / 8));

  for (let y = Math.floor(step / 2); y < SAMPLE_SIZE; y += step) {
    for (let x = Math.floor(step / 2); x < SAMPLE_SIZE; x += step) {
      const idx = (y * SAMPLE_SIZE + x) * 4;
      const qr = data[idx] >> 3;
      const qg = data[idx + 1] >> 3;
      const qb = data[idx + 2] >> 3;
      const packed = (qr << 10) | (qg << 5) | qb;
      hash1 = Math.imul(hash1 ^ packed, 16777619) >>> 0;
      hash2 = Math.imul(hash2 ^ (packed + y * 31 + x * 17), 2246822519) >>> 0;
    }
  }

  // 额外雪崩混合确保相近封面也有充分区分度
  hash1 = Math.imul(hash1 ^ (hash1 >>> 16), 2246822507) >>> 0;
  hash1 = (hash1 ^ (hash1 >>> 13)) >>> 0;
  hash2 = Math.imul(hash2 ^ (hash2 >>> 15), 3266489917) >>> 0;
  hash2 = (hash2 ^ (hash2 >>> 16)) >>> 0;

  return {
    primarySeed: hash1 / 0x100000000,
    toneSeed: hash2 / 0x100000000,
  };
}

/**
 * 从封面图像中提取最具代表性的主题色画像（主色与点缀色）
 * 默认优先采样正面封面区域（宽幅封套自动裁剪右半正页，单页封面直接采样全图），
 * 结果基于源图像引用弱引用缓存，同封面同采样模式重复调用零计算开销
 * @param frontImage 封面图像元素或离屏 Canvas
 * @param sampleRegion 采样区域：front-right 为优先正面封面采样（默认），full 为整图采样
 * @param coverRatio 可选自定义封面比例配置
 * @returns 提取后的封面色彩画像
 */
export function extractCoverColorProfile(
  frontImage?: HTMLCanvasElement | HTMLImageElement,
  sampleRegion: CoverSampleRegion = 'front-right',
  coverRatio: CoverAspectRatio = DEFAULT_COVER_ASPECT_RATIO
): CoverColorProfile {
  if (!frontImage) {
    return createNeutralProfile();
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
    return createNeutralProfile();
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

    if (srcW <= 0 || srcH <= 0) {
      const fallback = createNeutralProfile();
      setCachedProfile(fallback);
      return fallback;
    }

    let cropX = 0;
    let cropY = 0;
    let cropW = srcW;
    let cropH = srcH;

    if (sampleRegion === 'front-right' && srcW / srcH > ratioMetrics.spreadAspectThreshold) {
      // 宽幅展开封套优先截取右半正面封面区域，避免封底文字/黑边/剧照干扰主题色
      cropW = srcW * ratioMetrics.frontWidthRatio;
      cropX = Math.max(0, srcW - cropW);
    }

    // 轻微内缩外缘 3%，过滤扫描白边、黑框与封套裁切出血边
    const insetX = cropW * EDGE_INSET_RATIO;
    const insetY = cropH * EDGE_INSET_RATIO;
    cropX += insetX;
    cropY += insetY;
    cropW = Math.max(1, cropW - insetX * 2);
    cropH = Math.max(1, cropH - insetY * 2);

    ctx.drawImage(frontImage, cropX, cropY, cropW, cropH, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    data = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
  } catch {
    const fallback = createNeutralProfile();
    setCachedProfile(fallback);
    return fallback;
  }

  const { primarySeed, toneSeed } = computeVisualSeeds(data);

  interface HueBin {
    areaWeight: number;
    rawScore: number;
    qualityWeight: number;
    colorWeight: number;
    lSum: number;
    aSum: number;
    bSum: number;
  }

  const bins: HueBin[] = Array.from({ length: HUE_BIN_COUNT }, () => ({
    areaWeight: 0,
    rawScore: 0,
    qualityWeight: 0,
    colorWeight: 0,
    lSum: 0,
    aSum: 0,
    bSum: 0,
  }));

  let totalWeight = 0;
  let totalLightnessSum = 0;
  let darkWeight = 0;
  let chromaticWeight = 0;
  let chromaticChromaSum = 0;
  let warmthSum = 0;

  for (let y = 0; y < SAMPLE_SIZE; y++) {
    const ny = (y + 0.5) / SAMPLE_SIZE - 0.5;
    for (let x = 0; x < SAMPLE_SIZE; x++) {
      const idx = (y * SAMPLE_SIZE + x) * 4;
      if (data[idx + 3] < 140) continue;

      const nx = (x + 0.5) / SAMPLE_SIZE - 0.5;
      const radialSq = nx * nx + ny * ny;
      // 温和空间加权：略微降低四角角标权重，避免过度偏重中心人脸区域
      const spatialWeight = 1.0 - clampNumber(radialSq * 0.42, 0, 0.2);

      const oklab = rgbToOklabLch(data[idx], data[idx + 1], data[idx + 2]);
      totalWeight += spatialWeight;
      totalLightnessSum += oklab.l * spatialWeight;
      if (oklab.l < 0.36) {
        darkWeight += spatialWeight;
      }
      warmthSum += (oklab.a * 0.45 + oklab.b) * spatialWeight;

      // 基于 OKLCH 感知色度与明度过滤纯黑、纯白与无彩色灰阶（彻底避免 HSL 暗部虚高饱和度噪声）
      if (oklab.c < 0.026 || oklab.l < 0.12 || oklab.l > 0.96) continue;

      chromaticWeight += spatialWeight;
      chromaticChromaSum += oklab.c * spatialWeight;

      const chromaNorm = clampNumber((oklab.c - 0.02) / 0.22, 0, 1.35);
      const chromaStrength = Math.pow(chromaNorm, 1.15);
      // 兼顾深沉电影暗调与清晰中明度色彩
      const lumFactor = 1 - 0.36 * Math.pow(clampNumber((oklab.l - 0.54) / 0.48, -1, 1), 2);
      const skinFactor = getSkinToneDampening(oklab.l, oklab.c, oklab.h);
      const quality = lumFactor * skinFactor;

      const rawScore = spatialWeight * (0.2 + 1.95 * chromaStrength) * quality;
      const colorWeight = spatialWeight * (0.12 + 2.2 * chromaStrength);

      const binIndex = Math.floor(oklab.h / (360 / HUE_BIN_COUNT)) % HUE_BIN_COUNT;
      const bin = bins[binIndex];
      bin.areaWeight += spatialWeight;
      bin.rawScore += rawScore;
      bin.qualityWeight += spatialWeight * quality;
      bin.colorWeight += colorWeight;
      bin.lSum += oklab.l * colorWeight;
      bin.aSum += oklab.a * colorWeight;
      bin.bSum += oklab.b * colorWeight;
    }
  }

  const coverLightness = totalWeight > 0 ? totalLightnessSum / totalWeight : 0.55;
  const darkRatio = totalWeight > 0 ? darkWeight / totalWeight : 0.25;

  // 有效彩色面积与平均色度均过低时判定为黑白/中性封面，但保留高饱和局部点缀色
  const chromaticRatio = totalWeight > 0 ? chromaticWeight / totalWeight : 0;
  const meanChromaticC = chromaticWeight > 0 ? chromaticChromaSum / chromaticWeight : 0;
  if (chromaticRatio < 0.02 || (chromaticRatio < 0.055 && meanChromaticC < 0.075)) {
    const neutral = createNeutralProfile(
      totalWeight > 0 ? warmthSum / totalWeight : 0,
      coverLightness,
      darkRatio,
      toneSeed
    );
    setCachedProfile(neutral);
    return neutral;
  }

  // 环形三点平滑得分，消除主色恰好落在色相分桶边界被腰斩的问题
  const smoothedScores = new Float64Array(HUE_BIN_COUNT);
  for (let i = 0; i < HUE_BIN_COUNT; i++) {
    const prev = bins[(i + HUE_BIN_COUNT - 1) % HUE_BIN_COUNT].rawScore;
    const curr = bins[i].rawScore;
    const next = bins[(i + 1) % HUE_BIN_COUNT].rawScore;
    smoothedScores[i] = prev * 0.25 + curr * 0.5 + next * 0.25;
  }

  interface ColorCluster {
    color: OklchColor;
    areaShare: number;
    isSkinLike: boolean;
    primaryScore: number;
    accentScore: number;
  }

  // 贪心环形峰值聚类：将每个主色峰及相邻 ±20° 连续色相合并为完整色彩簇
  const used = new Uint8Array(HUE_BIN_COUNT);
  const clusters: ColorCluster[] = [];

  for (;;) {
    let peakIndex = -1;
    let bestSmooth = 0;
    for (let i = 0; i < HUE_BIN_COUNT; i++) {
      if (used[i] || bins[i].rawScore <= 0) continue;
      if (
        smoothedScores[i] > bestSmooth ||
        (smoothedScores[i] === bestSmooth &&
          peakIndex >= 0 &&
          bins[i].rawScore > bins[peakIndex].rawScore)
      ) {
        bestSmooth = smoothedScores[i];
        peakIndex = i;
      }
    }
    if (peakIndex < 0) break;

    let areaWeight = 0;
    let qualityWeight = 0;
    let colorWeight = 0;
    let lSum = 0;
    let aSum = 0;
    let bSum = 0;

    const peakRaw = bins[peakIndex].rawScore;
    for (let offset = -2; offset <= 2; offset++) {
      const idx = (peakIndex + offset + HUE_BIN_COUNT) % HUE_BIN_COUNT;
      if (used[idx] || bins[idx].rawScore <= 0) continue;
      if (Math.abs(offset) === 2 && bins[idx].rawScore > peakRaw * 0.85) continue;

      used[idx] = 1;
      const b = bins[idx];
      areaWeight += b.areaWeight;
      qualityWeight += b.qualityWeight;
      colorWeight += b.colorWeight;
      lSum += b.lSum;
      aSum += b.aSum;
      bSum += b.bSum;
    }

    if (colorWeight <= 0 || areaWeight <= 0 || totalWeight <= 0) continue;

    const avgL = lSum / colorWeight;
    const avgA = aSum / colorWeight;
    const avgB = bSum / colorWeight;
    const avgC = Math.hypot(avgA, avgB);
    const avgH = avgC > 1e-6 ? normalizeHue((Math.atan2(avgB, avgA) * 180) / Math.PI) : 0;

    const areaShare = areaWeight / totalWeight;
    const qualityFactor = qualityWeight / areaWeight;
    const color: OklchColor = { l: avgL, c: avgC, h: avgH };

    // 主色综合评分：平衡覆盖占比与感知鲜明度，同时抑制肤色系喧宾夺主
    const presenceFactor = Math.pow(areaShare, 0.56);
    const chromaFactor = 0.22 + Math.pow(clampNumber(avgC / 0.19, 0, 1.4), 0.96) * 1.58;
    const primaryScore = presenceFactor * chromaFactor * qualityFactor;

    // 点缀色评分更偏重色彩鲜明度，并继承肤色/明度质量抑制
    const accentScore =
      Math.pow(areaShare, 0.34) * (0.2 + clampNumber(avgC, 0, 0.3) * 4.8) * qualityFactor;

    clusters.push({
      color,
      areaShare,
      isSkinLike: isSkinLikeCluster(color),
      primaryScore,
      accentScore,
    });
  }

  if (clusters.length === 0) {
    const neutral = createNeutralProfile(
      totalWeight > 0 ? warmthSum / totalWeight : 0,
      coverLightness,
      darkRatio,
      toneSeed
    );
    setCachedProfile(neutral);
    return neutral;
  }

  clusters.sort((a, b) => b.primaryScore - a.primaryScore);

  // 只要存在具备一定面积的非肤色有效色簇，便排除肤色簇参与主色角逐，彻底消除人像封面普遍发粉的问题
  const nonSkinCandidates = clusters.filter(
    (entry) => !entry.isSkinLike && entry.areaShare >= 0.022 && entry.color.c >= 0.042
  );
  const eligiblePool =
    nonSkinCandidates.length > 0
      ? nonSkinCandidates
      : clusters.filter((entry) => entry.areaShare >= 0.015);
  const basePool = eligiblePool.length > 0 ? eligiblePool : [clusters[0]];

  // 从候选中挑选最多 4 个色相拉开（>= 28°）且具代表性的竞争色簇，用确定性视觉指纹做加权选择提升封面间区分度
  const topScore = basePool[0].primaryScore;
  const diverseCandidates: ColorCluster[] = [basePool[0]];
  for (let i = 1; i < basePool.length && diverseCandidates.length < 4; i++) {
    const entry = basePool[i];
    const farEnough = diverseCandidates.every(
      (picked) => hueDistance(picked.color.h, entry.color.h) >= 28
    );
    if (!farEnough) continue;

    const isCompetitive =
      entry.primaryScore >= topScore * 0.36 ||
      (entry.color.c >= 0.09 && entry.areaShare >= 0.028 && entry.primaryScore >= topScore * 0.24);
    if (isCompetitive) {
      diverseCandidates.push(entry);
    }
  }

  let primaryCluster = diverseCandidates[0];
  if (diverseCandidates.length > 1) {
    // 若第 1 候选具备压倒性优势（> 2.3x 第 2 候选），直接忠实选用主色；否则按视觉指纹在多个真实代表色间自然分散
    const dominanceRatio =
      diverseCandidates[0].primaryScore / Math.max(diverseCandidates[1].primaryScore, 1e-6);
    if (dominanceRatio < 2.3) {
      const weights = diverseCandidates.map((entry) => {
        const relScore = entry.primaryScore / Math.max(topScore, 1e-6);
        const vibrancyBoost = 0.72 + clampNumber(entry.color.c / 0.16, 0, 1.25) * 0.68;
        // 对容易显单调的淡暖红区间略降抽中权重，让蓝/绿/青/紫/金等鲜明色更容易脱颖而出
        const pinkRedPenalty =
          entry.color.h >= 12 && entry.color.h <= 42 && entry.color.c < 0.125 ? 0.68 : 1;
        return Math.pow(relScore, 1.28) * vibrancyBoost * pinkRedPenalty;
      });
      const totalCandidateWeight = weights.reduce((sum, w) => sum + w, 0);
      let cursor = primarySeed * totalCandidateWeight;
      for (let i = 0; i < diverseCandidates.length; i++) {
        cursor -= weights[i];
        if (cursor <= 0) {
          primaryCluster = diverseCandidates[i];
          break;
        }
      }
    }
  }

  const primary = primaryCluster.color;

  // 在与主色色相拉开 >= 32° 且具备足够鲜明度的非肤色色簇中筛选点缀色；单色系封面则忠实沿用主色相
  const accentCandidates = clusters
    .filter(
      (entry) =>
        !entry.isSkinLike &&
        hueDistance(entry.color.h, primary.h) >= 32 &&
        entry.color.c >= 0.072 &&
        entry.areaShare >= 0.008 &&
        (entry.primaryScore >= primaryCluster.primaryScore * 0.14 ||
          (entry.color.c >= 0.1 && entry.areaShare >= 0.015))
    )
    .sort((a, b) => b.accentScore - a.accentScore);

  const accent: OklchColor =
    accentCandidates.length > 0
      ? accentCandidates[0].color
      : {
          l: clampNumber(primary.l, 0.48, 0.72),
          c: clampNumber(Math.max(primary.c * 1.18, 0.11), 0.11, 0.2),
          h: primary.h,
        };

  const profile: CoverColorProfile = {
    primary,
    accent,
    isNeutral: false,
    coverLightness,
    darkRatio,
    visualSeed: toneSeed,
  };
  setCachedProfile(profile);
  return profile;
}

/**
 * 针对黄绿色系在深色底下的视觉浑浊风险做温和色度收敛
 * @param hue OKLCH 感知色相角 (0~360)
 */
function getDarkBgHueChromaScale(hue: number): number {
  const h = normalizeHue(hue);
  if (h >= 75 && h <= 135) {
    const proximity = 1 - Math.abs(h - 105) / 30;
    return 1 - 0.16 * clampNumber(proximity, 0, 1);
  }
  return 1;
}

/**
 * 判定当前封面在目标主题模式下是否应呈现深色基底
 * 深色主题始终使用深色基底；浅色主题下若封面本身整体偏深暗或主色深沉，则自适应采用深色基底以忠实还原封面氛围
 * @param profile 封面色彩画像
 * @param isDark 应用当前是否处于深色主题
 */
function shouldUseDarkSurface(profile: CoverColorProfile, isDark: boolean): boolean {
  if (isDark) return true;
  if (profile.coverLightness < 0.46) return true;
  if (profile.darkRatio >= 0.46 && profile.coverLightness < 0.54) return true;
  if (!profile.isNeutral && profile.primary.l < 0.38 && profile.coverLightness < 0.58) return true;
  return false;
}

/**
 * 在浅色基底下对低中色度暖红/肉粉色相做轻微偏移，避免残余暖调统一发成单调淡粉
 * @param color 提取的主色
 */
function refineLightSurfaceHue(color: OklchColor): number {
  const h = normalizeHue(color.h);
  if (h >= 22 && h <= 46 && color.c < 0.11) {
    // 温和向暖杏/暖金方向拉开 10°~18°，呈现出温润米杏而非粉红
    const factor = 1 - Math.abs(h - 34) / 14;
    return normalizeHue(h + 15 * clampNumber(factor, 0, 1));
  }
  return h;
}

/**
 * 基于封面色彩画像与当前深浅主题模式生成完整的书本内页动态配色板
 * 采用 OKLCH 感知明度与色域余量控制，浅色模式下支持依据封面整体明暗自适应输出深色或浅色基底，
 * 同时通过封面明度特征与视觉指纹拉开不同封面之间的色阶层次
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
      isDarkSurface: isDark,
      ...base,
      caseEdge: base.pageBg,
      accent: isDark ? '#cbd5e1' : '#475569',
      accentSoft: isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(71, 85, 105, 0.09)',
      textMuted: isDark ? 'rgba(203, 213, 225, 0.5)' : 'rgba(51, 65, 85, 0.55)',
      recessInner: isDark ? 'rgba(0, 0, 0, 0.25)' : 'rgba(0, 0, 0, 0.03)',
      spineShadow: isDark ? 'rgba(0, 0, 0, 0.42)' : 'rgba(15, 23, 42, 0.16)',
    };
  }

  const useDarkSurface = shouldUseDarkSurface(profile, isDark);
  const isNeutral = profile.isNeutral;
  const h =
    useDarkSurface || isNeutral ? profile.primary.h : refineLightSurfaceHue(profile.primary);
  const ah = profile.accent.h;
  const primaryC = isNeutral ? 0.008 : profile.primary.c;
  const accentC = isNeutral ? 0.012 : profile.accent.c;
  const seedShift = (profile.visualSeed - 0.5) * 2; // [-1, 1]

  if (useDarkSurface) {
    // 深色基底（深色主题全量启用，浅色主题下对深色封面自适应启用）：明度随封面氛围与指纹在 0.195~0.275 间自然拉开
    const coverMoodDelta = clampNumber((profile.coverLightness - 0.36) * 0.11, -0.025, 0.032);
    const lightModeLift = isDark ? 0 : 0.016;
    const bgL = isNeutral
      ? clampNumber(0.208 + coverMoodDelta * 0.7 + lightModeLift + seedShift * 0.01, 0.185, 0.255)
      : clampNumber(0.228 + coverMoodDelta + lightModeLift + seedShift * 0.015, 0.195, 0.278);
    const bgC = isNeutral
      ? 0.007
      : clampNumber(0.028 + primaryC * 0.19 + (isDark ? 0 : 0.005), 0.034, isDark ? 0.054 : 0.062) *
        getDarkBgHueChromaScale(h);
    const edgeC = isNeutral ? 0.006 : clampNumber(bgC * 0.9, 0.028, 0.05);
    const accC = isNeutral ? 0.014 : clampNumber(0.092 + accentC * 0.36, 0.108, 0.16);
    const accL = isNeutral ? 0.81 : 0.78;
    const textTintC = isNeutral ? 0.005 : clampNumber(bgC * 0.34, 0.012, 0.022);

    return {
      isDarkSurface: true,
      pageBg: formatOklchRgb(bgL, bgC, h, 0.8),
      caseEdge: formatOklchRgb(bgL + 0.034, edgeC, h, 0.8),
      border: formatOklchRgba(0.85, textTintC * 1.4, h, 0.19, 0.88),
      borderAccent: formatOklchRgba(accL, accC, ah, 0.52, 0.92),
      borderFaint: formatOklchRgba(0.83, textTintC * 1.2, h, 0.095, 0.88),
      accent: formatOklchRgb(accL, accC, ah, 0.92),
      accentSoft: formatOklchRgba(0.68, accC * 0.92, ah, 0.18, 0.9),
      highlight: formatOklchRgba(0.94, textTintC, h, 0.16, 0.9),
      textPrimary: formatOklchRgb(0.96, textTintC, h, 0.9),
      textSecondary: formatOklchRgb(
        0.77,
        isNeutral ? 0.006 : clampNumber(bgC * 0.7, 0.022, 0.038),
        h,
        0.88
      ),
      textBody: formatOklchRgba(0.915, textTintC, h, 0.86, 0.9),
      textMuted: formatOklchRgba(
        0.79,
        isNeutral ? 0.005 : clampNumber(bgC * 0.48, 0.016, 0.026),
        h,
        0.62,
        0.88
      ),
      recessBg: formatOklchRgba(Math.max(0.11, bgL - 0.095), bgC * 0.85, h, 0.58, 0.76),
      recessInner: formatOklchRgba(Math.max(0.145, bgL - 0.06), bgC * 0.8, h, 0.42, 0.76),
      recessBorder: 'rgba(0, 0, 0, 0.56)',
      centerHole: formatOklchRgb(Math.max(0.12, bgL - 0.085), bgC * 0.75, h, 0.76),
      holeShadow: 'rgba(0, 0, 0, 0.68)',
      spindleTeeth: formatOklchRgb(bgL + 0.058, edgeC, h, 0.82),
      spineShadow: 'rgba(0, 0, 0, 0.48)',
      discRimInner: formatOklchRgba(0.92, textTintC, h, 0.09, 0.9),
      discRimOuter: formatOklchRgba(0.95, textTintC, h, 0.18, 0.9),
      discHub: formatOklchRgba(bgL + 0.026, bgC * 0.9, h, 0.94, 0.8),
      discMirrorRing: formatOklchRgba(0.9, accC * 0.35, ah, 0.28, 0.9),
      discFallbackStart: formatOklchRgb(bgL + 0.09, clampNumber(bgC * 1.15, 0.008, 0.06), h, 0.82),
      discFallbackEnd: formatOklchRgb(Math.max(0.15, bgL - 0.045), bgC, h, 0.78),
      discShadow: BOOK_COLOR_CONFIG.discShadow,
    };
  }

  // 浅色基底（明亮/中亮封面）：随封面实际明度与指纹在 0.868~0.936 间自然舒展，色度更鲜明，避免千篇一律浅粉灰白
  const coverBrightDelta = clampNumber((profile.coverLightness - 0.64) * 0.12, -0.032, 0.022);
  const bgL = isNeutral
    ? clampNumber(0.922 + coverBrightDelta * 0.6 + seedShift * 0.01, 0.895, 0.942)
    : clampNumber(0.904 + coverBrightDelta + seedShift * 0.015, 0.868, 0.936);
  const bgC = isNeutral
    ? 0.007
    : clampNumber(0.024 + primaryC * 0.175 + seedShift * 0.004, 0.028, 0.054);
  const edgeC = isNeutral ? 0.008 : clampNumber(bgC * 1.1, 0.03, 0.058);
  const accC = isNeutral ? 0.016 : clampNumber(0.095 + accentC * 0.36, 0.11, 0.165);
  const accL = isNeutral ? 0.42 : 0.45;
  const inkC = isNeutral ? 0.008 : clampNumber(bgC * 0.88, 0.024, 0.042);

  return {
    isDarkSurface: false,
    pageBg: formatOklchRgb(bgL, bgC, h, 0.82),
    caseEdge: formatOklchRgb(bgL - 0.055, edgeC, h, 0.82),
    border: formatOklchRgba(0.29, inkC * 1.1, h, 0.17, 0.85),
    borderAccent: formatOklchRgba(accL, accC, ah, 0.46, 0.92),
    borderFaint: formatOklchRgba(0.31, inkC, h, 0.09, 0.85),
    accent: formatOklchRgb(accL, accC, ah, 0.92),
    accentSoft: formatOklchRgba(accL + 0.06, accC * 0.9, ah, 0.13, 0.9),
    highlight: 'rgba(255, 255, 255, 0.68)',
    textPrimary: formatOklchRgb(0.21, inkC, h, 0.85),
    textSecondary: formatOklchRgb(
      0.4,
      isNeutral ? 0.008 : clampNumber(bgC * 1.05, 0.028, 0.048),
      h,
      0.85
    ),
    textBody: formatOklchRgba(0.24, inkC * 0.9, h, 0.87, 0.85),
    textMuted: formatOklchRgba(0.38, inkC * 0.85, h, 0.64, 0.85),
    recessBg: formatOklchRgba(0.3, inkC * 1.15, h, 0.09, 0.85),
    recessInner: formatOklchRgba(0.26, inkC, h, 0.052, 0.85),
    recessBorder: formatOklchRgba(0.24, inkC * 1.1, h, 0.19, 0.85),
    centerHole: formatOklchRgb(bgL - 0.11, edgeC, h, 0.82),
    holeShadow: formatOklchRgba(0.21, inkC * 1.1, h, 0.25, 0.85),
    spindleTeeth: formatOklchRgb(bgL - 0.2, edgeC * 1.05, h, 0.84),
    spineShadow: formatOklchRgba(0.21, inkC * 1.15, h, 0.2, 0.85),
    discRimInner: 'rgba(255, 255, 255, 0.26)',
    discRimOuter: 'rgba(255, 255, 255, 0.46)',
    discHub: formatOklchRgba(bgL - 0.02, bgC, h, 0.94, 0.82),
    discMirrorRing: 'rgba(255, 255, 255, 0.64)',
    discFallbackStart: formatOklchRgb(bgL - 0.08, edgeC, h, 0.82),
    discFallbackEnd: formatOklchRgb(bgL - 0.18, edgeC * 1.1, h, 0.84),
    discShadow: BOOK_COLOR_CONFIG.discShadow,
  };
}

/**
 * 基于封面色彩画像与当前深浅主题模式生成翻转预览卡片背面的语义配色板
 * 浅色模式下深色封面同样自适应呈现深色卡片背面，兼顾封面区分度与全色相高对比度
 * @param profile 封面色彩画像（为空时回退至默认中性配色）
 * @param isDark 是否为深色主题
 */
export function createCoverCardBackPalette(
  profile: CoverColorProfile | null | undefined,
  isDark: boolean
): CoverCardBackPalette {
  const effectiveProfile = profile ?? createNeutralProfile();
  const useDarkSurface = shouldUseDarkSurface(effectiveProfile, isDark);
  const isNeutral = effectiveProfile.isNeutral;
  const h =
    useDarkSurface || isNeutral
      ? effectiveProfile.primary.h
      : refineLightSurfaceHue(effectiveProfile.primary);
  const ah = effectiveProfile.accent.h;
  const primaryC = isNeutral ? 0.008 : effectiveProfile.primary.c;
  const accentC = isNeutral ? 0.012 : effectiveProfile.accent.c;
  const seedShift = (effectiveProfile.visualSeed - 0.5) * 2;

  if (useDarkSurface) {
    // 深色基底：沉静深邃的封面主题色渐变底，点缀色与主按钮具备高对比明度
    const coverMoodDelta = clampNumber(
      (effectiveProfile.coverLightness - 0.36) * 0.1,
      -0.022,
      0.03
    );
    const lightModeLift = isDark ? 0 : 0.015;
    const bgL = isNeutral
      ? clampNumber(0.2 + coverMoodDelta * 0.7 + lightModeLift + seedShift * 0.01, 0.18, 0.245)
      : clampNumber(0.218 + coverMoodDelta + lightModeLift + seedShift * 0.014, 0.188, 0.268);
    const bgC = isNeutral
      ? 0.007
      : clampNumber(0.027 + primaryC * 0.185 + (isDark ? 0 : 0.005), 0.033, isDark ? 0.052 : 0.06) *
        getDarkBgHueChromaScale(h);
    const accC = isNeutral ? 0.014 : clampNumber(0.094 + accentC * 0.36, 0.11, 0.162);
    const accL = isNeutral ? 0.82 : 0.785;
    const ctaHue = isNeutral ? h : ah;
    const ctaL = isNeutral ? 0.91 : 0.795;
    const ctaC = isNeutral ? 0.01 : accC;
    const textTintC = isNeutral ? 0.005 : clampNumber(bgC * 0.34, 0.012, 0.022);

    return {
      isDarkSurface: true,
      bgBase: formatOklchRgb(bgL, bgC, h, 0.8),
      bgDeep: formatOklchRgb(Math.max(0.14, bgL - 0.048), bgC * 0.95, h, 0.8),
      bgGlow: formatOklchRgba(0.62, accC, ah, 0.17, 0.9),
      surface: formatOklchRgba(0.86, textTintC * 1.2, h, 0.085, 0.88),
      surfaceHover: formatOklchRgba(0.9, textTintC * 1.2, h, 0.145, 0.88),
      border: formatOklchRgba(0.84, textTintC * 1.4, h, 0.17, 0.88),
      borderFaint: formatOklchRgba(0.82, textTintC * 1.2, h, 0.095, 0.88),
      textPrimary: formatOklchRgb(0.96, textTintC, h, 0.9),
      textSecondary: formatOklchRgb(
        0.77,
        isNeutral ? 0.006 : clampNumber(bgC * 0.7, 0.022, 0.038),
        h,
        0.88
      ),
      textBody: formatOklchRgba(0.92, textTintC, h, 0.86, 0.9),
      textMuted: formatOklchRgba(0.8, textTintC * 1.3, h, 0.68, 0.88),
      accent: formatOklchRgb(accL, accC, ah, 0.92),
      accentSoft: formatOklchRgba(0.68, accC * 0.92, ah, 0.18, 0.9),
      accentBorder: formatOklchRgba(accL, accC, ah, 0.34, 0.92),
      ctaBg: formatOklchRgb(ctaL, ctaC, ctaHue, 0.92),
      ctaBgHover: formatOklchRgb(clampNumber(ctaL + 0.045, 0.78, 0.95), ctaC * 0.95, ctaHue, 0.92),
      ctaText: formatOklchRgb(0.17, isNeutral ? 0.006 : 0.024, h, 0.82),
      iconBtnBg: formatOklchRgba(0.9, textTintC * 1.2, h, 0.115, 0.88),
      iconBtnBgHover: formatOklchRgba(0.94, textTintC * 1.2, h, 0.2, 0.88),
    };
  }

  // 浅色基底：清透且具层次的主题色渐变底，主按钮以感知明度 0.46 保障全色相白字高对比度
  const coverBrightDelta = clampNumber(
    (effectiveProfile.coverLightness - 0.64) * 0.12,
    -0.03,
    0.02
  );
  const bgL = isNeutral
    ? clampNumber(0.928 + coverBrightDelta * 0.6 + seedShift * 0.01, 0.9, 0.945)
    : clampNumber(0.91 + coverBrightDelta + seedShift * 0.014, 0.875, 0.938);
  const bgC = isNeutral
    ? 0.007
    : clampNumber(0.024 + primaryC * 0.17 + seedShift * 0.004, 0.028, 0.052);
  const accC = isNeutral ? 0.016 : clampNumber(0.098 + accentC * 0.38, 0.112, 0.168);
  const accL = isNeutral ? 0.43 : 0.46;
  const ctaHue = isNeutral ? h : ah;
  const ctaC = isNeutral ? 0.014 : clampNumber(accC * 1.05, 0.115, 0.175);
  const ctaL = isNeutral ? 0.28 : 0.46;
  const inkC = isNeutral ? 0.008 : clampNumber(bgC * 0.9, 0.024, 0.042);

  return {
    isDarkSurface: false,
    bgBase: formatOklchRgb(bgL, bgC, h, 0.82),
    bgDeep: formatOklchRgb(bgL - 0.046, bgC * 1.08, h, 0.82),
    bgGlow: formatOklchRgba(0.72, accC * 0.9, ah, 0.17, 0.9),
    surface: formatOklchRgba(0.31, inkC * 1.15, h, 0.08, 0.85),
    surfaceHover: formatOklchRgba(0.31, inkC * 1.15, h, 0.14, 0.85),
    border: formatOklchRgba(0.29, inkC * 1.15, h, 0.17, 0.85),
    borderFaint: formatOklchRgba(0.31, inkC, h, 0.105, 0.85),
    textPrimary: formatOklchRgb(0.2, inkC, h, 0.85),
    textSecondary: formatOklchRgb(
      0.39,
      isNeutral ? 0.008 : clampNumber(bgC * 1.08, 0.028, 0.048),
      h,
      0.85
    ),
    textBody: formatOklchRgba(0.23, inkC * 0.95, h, 0.87, 0.85),
    textMuted: formatOklchRgba(0.37, inkC * 0.9, h, 0.72, 0.85),
    accent: formatOklchRgb(accL, accC, ah, 0.92),
    accentSoft: formatOklchRgba(accL + 0.07, accC * 0.9, ah, 0.14, 0.9),
    accentBorder: formatOklchRgba(accL, accC, ah, 0.32, 0.92),
    ctaBg: formatOklchRgb(ctaL, ctaC, ctaHue, 0.92),
    ctaBgHover: formatOklchRgb(clampNumber(ctaL - 0.05, 0.22, 0.43), ctaC * 1.04, ctaHue, 0.92),
    ctaText: '#ffffff',
    iconBtnBg: formatOklchRgba(0.31, inkC * 1.15, h, 0.09, 0.85),
    iconBtnBgHover: formatOklchRgba(0.31, inkC * 1.15, h, 0.165, 0.85),
  };
}
