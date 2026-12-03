/**
 * @file bookCanvasGenerators.ts
 * @description 3D Coverflow 书本内页与实体光盘 2D Canvas 贴图生成器
 * 负责基于封面主题色自适应的精装特种纸底纹、书脊装订阴影、四角典藏框线、
 * 左侧精致压印碟片凹槽/简介与精选片段章节目录、右侧立体碟托凹槽与隐藏底托丝印、
 * 以及具备真实聚碳酸酯透明外沿与各向异性激光彩虹反光的独立 3D 光盘贴图绘制。
 */

import { Clip } from '@/types/clip';
import { parseTagList } from '@/utils/common';
import { FONT_FAMILY, FONT_SERIF } from '@/utils/constants';
import i18n from '@/i18n';
import { CoverflowMovie } from '../types';
import { BOOK_ANIM_CONFIG } from './config';
import {
  BookThemePalette,
  createBookThemePalette,
  extractCoverColorProfile,
} from './coverThemePalette';
import { ThemeMode } from './types';

// 缓存的程序化特种纸颗粒平铺画布（暗色/亮色各一份，避免重复像素生成）
let cachedPaperGrainDark: HTMLCanvasElement | null = null;
let cachedPaperGrainLight: HTMLCanvasElement | null = null;

/** 左内页可点击精选片段行的 2D Canvas 逻辑坐标热区（自适应内页设计空间） */
export interface LeftInsideClipHitRegion {
  clip: Clip;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 根据当前 3D 封面页宽高比派生的内页逻辑画布尺寸与排版坐标 */
export interface BookPageLayout {
  width: number;
  height: number;
  discCenterY: number;
  discOuterRadius: number;
  discRecessOffset: number;
  discHoleRadius: number;
  discHubRadius: number;
  discMirrorRadius: number;
  headerY: number;
  footerY: number;
  contentStartY: number;
  contentMaxWidth: number;
  clipLeftX: number;
  clipRightX: number;
  clipHitX: number;
  clipHitWidth: number;
}

const DEFAULT_PAGE_ASPECT = BOOK_ANIM_CONFIG.canvas.width / BOOK_ANIM_CONFIG.canvas.height;
const MAX_BOOK_TEXTURE_DIM = 2560;

/**
 * 依据 3D 单页封面宽高比（cardWidth / cardHeight）计算等比无形变的内页逻辑画布尺寸与排版坐标
 * 始终保持画布宽高比与 3D 网格面严格一致，且 width >= 600、height >= 850，杜绝过宽或过窄时的挤压拉伸
 * @param pageAspect 目标单页宽高比（默认使用 600 / 850）
 */
export function resolveBookPageLayout(pageAspect: number = DEFAULT_PAGE_ASPECT): BookPageLayout {
  const { canvas: canvasCfg, disc } = BOOK_ANIM_CONFIG;
  const baseW = canvasCfg.width;
  const baseH = canvasCfg.height;
  const safeAspect =
    Number.isFinite(pageAspect) && pageAspect > 0
      ? Math.min(3.2, Math.max(0.25, pageAspect))
      : DEFAULT_PAGE_ASPECT;

  let width: number;
  let height: number;
  if (Math.abs(safeAspect - DEFAULT_PAGE_ASPECT) < 0.005) {
    width = baseW;
    height = baseH;
  } else if (safeAspect < DEFAULT_PAGE_ASPECT) {
    width = baseW;
    height = Math.round(baseW / safeAspect);
  } else {
    height = baseH;
    width = Math.round(baseH * safeAspect);
  }

  const extraH = Math.max(0, height - baseH);
  const discCenterY = Math.round(disc.centerY + extraH * 0.36);
  const contentStartY = Math.round(582 + extraH * 0.52);
  const headerY = 66;
  const footerY = height - 52;
  const contentMaxWidth = Math.min(width - 156, 600);
  const clipListWidth = Math.min(width - 164, 540);
  const clipLeftX = Math.round((width - clipListWidth) / 2);
  const clipRightX = clipLeftX + clipListWidth;
  const clipHitX = Math.max(48, clipLeftX - 10);
  const clipHitWidth = Math.min(width - clipHitX * 2, clipListWidth + 20);

  return {
    width,
    height,
    discCenterY,
    discOuterRadius: disc.outerRadius,
    discRecessOffset: disc.recessOffset,
    discHoleRadius: disc.holeRadius,
    discHubRadius: disc.hubRadius,
    discMirrorRadius: disc.mirrorRadius,
    headerY,
    footerY,
    contentStartY,
    contentMaxWidth,
    clipLeftX,
    clipRightX,
    clipHitX,
    clipHitWidth,
  };
}

/** 左内页精选片段章节排版参数 */
interface LeftChaptersLayout {
  sortedClips: Clip[];
  visibleClips: Clip[];
  headerY: number;
  listStartY: number;
  rowPitch: number;
  maxRows: number;
  hitRegions: LeftInsideClipHitRegion[];
}

/**
 * 计算左内页精选片段章节的统一排版参数与可点击热区（绘制与 3D 射线拾取共享单一数据源）
 * @param movie 电影数据
 * @param pageLayout 内页自适应排版尺寸
 */
function resolveLeftChaptersLayout(
  movie: CoverflowMovie,
  pageLayout: BookPageLayout
): LeftChaptersLayout | null {
  const sortedClips = Array.isArray(movie?.clips)
    ? [...movie.clips].sort((a, b) => a.startTime - b.startTime)
    : [];
  if (sortedClips.length === 0) return null;

  const description = (movie?.description ?? movie?.video?.description ?? '').trim();
  const hasDesc = description.length > 0;

  const headerY = hasDesc ? pageLayout.contentStartY + 112 : pageLayout.contentStartY;
  const listStartY = hasDesc ? pageLayout.contentStartY + 140 : pageLayout.contentStartY + 38;
  const rowPitch = hasDesc ? 26 : 30;
  const maxRows = hasDesc ? 2 : 5;
  const visibleClips = sortedClips.slice(0, maxRows);

  // 为每行构造略微宽裕的水平与垂直点击热区，提升 3D 透视下鼠标点击命中率
  const hitRegions: LeftInsideClipHitRegion[] = visibleClips.map((clip, idx) => {
    const rowY = listStartY + idx * rowPitch;
    return {
      clip,
      x: pageLayout.clipHitX,
      y: rowY - rowPitch * 0.62,
      width: pageLayout.clipHitWidth,
      height: rowPitch,
    };
  });

  return {
    sortedClips,
    visibleClips,
    headerY,
    listStartY,
    rowPitch,
    maxRows,
    hitRegions,
  };
}

/**
 * 获取左内页当前展示的精选片段可点击热区列表（与自适应内页画布坐标对齐）
 * @param movie 电影数据
 * @param pageAspect 目标单页宽高比
 */
export function getLeftInsideClipHitRegions(
  movie: CoverflowMovie,
  pageAspect: number = DEFAULT_PAGE_ASPECT
): LeftInsideClipHitRegion[] {
  const pageLayout = resolveBookPageLayout(pageAspect);
  return resolveLeftChaptersLayout(movie, pageLayout)?.hitRegions ?? [];
}

/**
 * 按当前屏幕 DPR 与逻辑画布尺寸自适应内页贴图超采样倍率，同时限制单边像素上限以控制显存占用
 * @param width 逻辑画布宽度
 * @param height 逻辑画布高度
 */
function getBookCanvasScale(width: number, height: number): number {
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const desiredScale = Math.min(BOOK_ANIM_CONFIG.canvas.scale, Math.max(2, Math.ceil(dpr)));
  const maxDim = Math.max(width, height, 1);
  return Math.min(desiredScale, MAX_BOOK_TEXTURE_DIM / maxDim);
}

/**
 * 解析并生成当前封面与主题模式对应的内页动态配色板
 * @param themeMode 当前主题模式
 * @param frontImage 正面封面原始图像
 * @param paletteOverride 可选外部预计算配色板
 */
function resolveBookPalette(
  themeMode: ThemeMode,
  frontImage?: HTMLCanvasElement | HTMLImageElement,
  paletteOverride?: BookThemePalette
): BookThemePalette {
  if (paletteOverride) return paletteOverride;
  const profile = frontImage ? extractCoverColorProfile(frontImage) : null;
  return createBookThemePalette(profile, themeMode === 'dark');
}

// 获取程序化生成的特种艺术纸细腻颗粒平铺纹理（模块级缓存）
function getPaperGrainTile(isDark: boolean): HTMLCanvasElement | null {
  if (isDark && cachedPaperGrainDark) return cachedPaperGrainDark;
  if (!isDark && cachedPaperGrainLight) return cachedPaperGrainLight;
  if (typeof document === 'undefined') return null;

  const size = 128;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const tctx = tile.getContext('2d');
  if (!tctx) return null;

  const imgData = tctx.createImageData(size, size);
  const data = imgData.data;

  // 确定性伪随机序列生成均匀柔和的纸纤维颗粒
  let seed = isDark ? 1337 : 7331;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let i = 0; i < data.length; i += 4) {
    const v = nextRand();
    const tone = v > 0.5 ? 255 : 0;
    const alpha = Math.round(
      (isDark ? (v > 0.5 ? 11 : 14) : v > 0.5 ? 12 : 9) * (0.45 + nextRand() * 0.55)
    );
    data[i] = tone;
    data[i + 1] = tone;
    data[i + 2] = tone;
    data[i + 3] = alpha;
  }
  tctx.putImageData(imgData, 0, 0);

  if (isDark) {
    cachedPaperGrainDark = tile;
  } else {
    cachedPaperGrainLight = tile;
  }
  return tile;
}

/**
 * 格式化紧凑时长字符串（小于 1 小时显示 MM:SS，达到 1 小时显示 HH:MM:SS）
 * @param seconds 秒数
 */
function formatCompactTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => n.toString().padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(secs)}`;
  }
  return `${pad(minutes)}:${pad(secs)}`;
}

/**
 * 为双字中文短标签增加典藏排版字距（如 "简介" -> "简 介"）
 * @param text 原始标签文本
 */
function formatSpacedHeading(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 2 && /[\u4e00-\u9fa5]{2}/.test(trimmed)) {
    return trimmed.split('').join(' ');
  }
  if (trimmed.length === 4 && /[\u4e00-\u9fa5]{4}/.test(trimmed)) {
    return trimmed.split('').join(' ');
  }
  return trimmed;
}

/**
 * 在指定最大宽度内截断单行文本并追加省略号
 * @param ctx 2D Canvas 上下文
 * @param text 原始文本
 * @param maxWidth 最大允许宽度 (px)
 */
function truncateCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let truncated = text;
  while (truncated.length > 0 && ctx.measureText(truncated + '...').width > maxWidth) {
    truncated = truncated.slice(0, -1);
  }
  return truncated ? truncated + '...' : '';
}

/**
 * 绘制圆角矩形路径（兼容所有 Canvas 2D 环境）
 * @param ctx 2D Canvas 上下文
 * @param x 左上角 X
 * @param y 左上角 Y
 * @param width 宽度
 * @param height 高度
 * @param radius 圆角半径
 */
function traceRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

/**
 * 绘制精致的水平渐隐装饰分割线（可选中央菱形徽记）
 * @param ctx 2D Canvas 上下文
 * @param cx 中心 X 坐标
 * @param y 垂直 Y 坐标
 * @param halfWidth 单侧延伸长度 (px)
 * @param color 线条颜色
 * @param withDiamond 是否绘制中央小菱形节点
 */
function drawOrnamentalRule(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  halfWidth: number,
  color: string,
  withDiamond: boolean = true
): void {
  ctx.save();
  const grad = ctx.createLinearGradient(cx - halfWidth, y, cx + halfWidth, y);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
  grad.addColorStop(0.28, color);
  grad.addColorStop(0.72, color);
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

  ctx.strokeStyle = grad;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx - halfWidth, y);
  ctx.lineTo(cx + halfWidth, y);
  ctx.stroke();

  if (withDiamond) {
    const d = 2.8;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx, y - d);
    ctx.lineTo(cx + d, y);
    ctx.lineTo(cx, y + d);
    ctx.lineTo(cx - d, y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/**
 * 绘制页面顶部极简典藏眉标（左右微细线 + 中央小号字）
 * @param ctx 2D Canvas 上下文
 * @param width 画布宽度
 * @param y 基线 Y 坐标
 * @param text 眉标文案
 * @param palette 配色板
 */
function drawPageMicroHeader(
  ctx: CanvasRenderingContext2D,
  width: number,
  y: number,
  text: string,
  palette: BookThemePalette
): void {
  const cx = width / 2;
  ctx.save();
  ctx.font = `600 10px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = palette.textMuted;
  ctx.fillText(text, cx, y);

  const textW = ctx.measureText(text).width;
  const lineGap = 14;
  const lineLen = Math.min(96, Math.max(44, Math.round(width * 0.073)));

  ctx.strokeStyle = palette.borderAccent;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(cx - textW / 2 - lineGap - lineLen, y);
  ctx.lineTo(cx - textW / 2 - lineGap, y);
  ctx.moveTo(cx + textW / 2 + lineGap, y);
  ctx.lineTo(cx + textW / 2 + lineGap + lineLen, y);
  ctx.stroke();
  ctx.restore();
}

/**
 * 绘制页面底部极简典藏页脚
 * @param ctx 2D Canvas 上下文
 * @param width 画布宽度
 * @param y 基线 Y 坐标
 * @param text 页脚文案
 * @param palette 配色板
 */
function drawPageFooter(
  ctx: CanvasRenderingContext2D,
  width: number,
  y: number,
  text: string,
  palette: BookThemePalette
): void {
  ctx.save();
  ctx.font = `500 9.5px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = palette.textMuted;
  ctx.fillText(text, width / 2, y);
  ctx.restore();
}

/**
 * 绘制精装书本内页基底：封面主题底色、氛围柔光、特种纸纹理、书脊装订折痕阴影与四角典藏双层边框
 * @param ctx 2D Canvas 上下文
 * @param width 画布宽度
 * @param height 画布高度
 * @param isDark 是否为暗色主题
 * @param palette 封面动态配色板
 * @param side 所在书页侧（'left' 左页书脊在右侧，'right' 右页书脊在左侧）
 */
export function drawBookPageBase(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  isDark: boolean,
  palette: BookThemePalette,
  side: 'left' | 'right'
): void {
  const { borderOuterPadding, borderInnerPadding, borderLineWidth } = BOOK_ANIM_CONFIG.canvas;

  // 1. 封面主题色均匀衬纸底色
  ctx.fillStyle = palette.pageBg;
  ctx.fillRect(0, 0, width, height);

  // 2. 细腻特种纸颗粒纹理平铺（消除平板色块感，保持整体色泽均匀）
  const grainTile = getPaperGrainTile(isDark);
  if (grainTile) {
    const pattern = ctx.createPattern(grainTile, 'repeat');
    if (pattern) {
      ctx.save();
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
  }

  // 3. 双层典藏几何边框与四角精装角标装饰
  ctx.save();
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = borderLineWidth;
  ctx.strokeRect(
    borderOuterPadding,
    borderOuterPadding,
    width - borderOuterPadding * 2,
    height - borderOuterPadding * 2
  );

  ctx.strokeStyle = palette.borderFaint;
  ctx.lineWidth = 1;
  ctx.strokeRect(
    borderInnerPadding,
    borderInnerPadding,
    width - borderInnerPadding * 2,
    height - borderInnerPadding * 2
  );

  // 四角 L 形主题点缀角线与微小菱形角钉
  const arm = 16;
  const corners: [number, number, number, number][] = [
    [borderInnerPadding, borderInnerPadding, 1, 1],
    [width - borderInnerPadding, borderInnerPadding, -1, 1],
    [borderInnerPadding, height - borderInnerPadding, 1, -1],
    [width - borderInnerPadding, height - borderInnerPadding, -1, -1],
  ];
  ctx.strokeStyle = palette.borderAccent;
  ctx.fillStyle = palette.borderAccent;
  ctx.lineWidth = 1.4;
  corners.forEach(([cx, cy, dx, dy]) => {
    ctx.beginPath();
    ctx.moveTo(cx, cy + dy * arm);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + dx * arm, cy);
    ctx.stroke();

    // 内外框夹角处的微细菱形点缀
    const mx = cx - dx * 4;
    const my = cy - dy * 4;
    ctx.beginPath();
    ctx.moveTo(mx, my - 2);
    ctx.lineTo(mx + 2, my);
    ctx.lineTo(mx, my + 2);
    ctx.lineTo(mx - 2, my);
    ctx.closePath();
    ctx.fill();
  });
  ctx.restore();

  // 5. 书脊中缝装订阴影与微压痕折线（左页贴右侧边，右页贴左侧边，180° 展平时自然衔接成书沟）
  ctx.save();
  const gutterWidth = 44;
  const spineGrad =
    side === 'left'
      ? ctx.createLinearGradient(width - gutterWidth, 0, width, 0)
      : ctx.createLinearGradient(0, 0, gutterWidth, 0);
  if (side === 'left') {
    spineGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    spineGrad.addColorStop(0.68, 'rgba(0, 0, 0, 0.06)');
    spineGrad.addColorStop(1, palette.spineShadow);
  } else {
    spineGrad.addColorStop(0, palette.spineShadow);
    spineGrad.addColorStop(0.32, 'rgba(0, 0, 0, 0.06)');
    spineGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  }
  ctx.fillStyle = spineGrad;
  ctx.fillRect(side === 'left' ? width - gutterWidth : 0, 0, gutterWidth, height);

  // 精装书脊装订微压痕双线（暗线 + 高光线）
  const creaseX = side === 'left' ? width - 10 : 10;
  ctx.strokeStyle = palette.spineShadow;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(creaseX, 0);
  ctx.lineTo(creaseX, height);
  ctx.stroke();

  const highlightX = side === 'left' ? creaseX - 1.5 : creaseX + 1.5;
  ctx.strokeStyle = palette.highlight;
  ctx.globalAlpha = isDark ? 0.35 : 0.45;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(highlightX, 0);
  ctx.lineTo(highlightX, height);
  ctx.stroke();
  ctx.restore();
}

/**
 * 绘制左页上半区与右侧光盘严格对称的精致压印碟片凹槽
 * 呈现立体模压浅盆凹槽、丝缎哑光锥形光泽、同心微细音轨环、60 枚精密刻度、
 * 四向微菱形定位点、盲压环形典藏铭文及中央金属压合环与透空主轴孔
 * @param ctx 2D Canvas 上下文
 * @param pageLayout 内页自适应排版尺寸
 * @param isDark 是否为暗色主题
 * @param palette 配色板
 * @param movie 电影数据
 */
function drawLeftDiscRecess(
  ctx: CanvasRenderingContext2D,
  pageLayout: BookPageLayout,
  isDark: boolean,
  palette: BookThemePalette,
  movie: CoverflowMovie
): void {
  const cx = pageLayout.width / 2;
  const cy = pageLayout.discCenterY;
  const R_outer = pageLayout.discOuterRadius;
  const R_recess = R_outer + pageLayout.discRecessOffset;
  const R_hole = pageLayout.discHoleRadius;
  const R_hub = pageLayout.discHubRadius;
  const R_mirror = pageLayout.discMirrorRadius;

  ctx.save();

  // 1. 最外圈微妙装饰晕环与立体模压凹槽基底（与右页碟托尺寸位置完全镜像对齐）
  ctx.beginPath();
  ctx.arc(cx, cy, R_recess + 6, 0, Math.PI * 2);
  ctx.strokeStyle = palette.borderFaint;
  ctx.lineWidth = 0.75;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, R_recess, 0, Math.PI * 2);
  const recessGrad = ctx.createRadialGradient(cx, cy, R_hole * 1.3, cx, cy, R_recess);
  recessGrad.addColorStop(0, palette.recessInner);
  recessGrad.addColorStop(0.84, palette.recessBg);
  recessGrad.addColorStop(1, palette.recessBorder);
  ctx.fillStyle = recessGrad;
  ctx.fill();

  // 凹槽外缘立体内阴影与底部高光倒角
  ctx.strokeStyle = palette.recessBorder;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.strokeStyle = palette.highlight;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, R_recess + 1.2, Math.PI * 0.18, Math.PI * 0.82);
  ctx.stroke();

  // 2. 盲压碟片表面丝缎哑光锥形微反光（限定在盘面有效环形区域内）
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R_outer, 0, Math.PI * 2);
  ctx.arc(cx, cy, R_hub, 0, Math.PI * 2, true);
  ctx.closePath();
  ctx.clip();

  if (typeof ctx.createConicGradient === 'function') {
    const satin = ctx.createConicGradient(-Math.PI * 0.35, cx, cy);
    const lightPeak = isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(255, 255, 255, 0.24)';
    const darkDip = isDark ? 'rgba(0, 0, 0, 0.12)' : 'rgba(0, 0, 0, 0.025)';
    satin.addColorStop(0.0, darkDip);
    satin.addColorStop(0.18, lightPeak);
    satin.addColorStop(0.36, darkDip);
    satin.addColorStop(0.5, darkDip);
    satin.addColorStop(0.68, lightPeak);
    satin.addColorStop(0.86, darkDip);
    satin.addColorStop(1.0, darkDip);
    ctx.fillStyle = satin;
    ctx.fillRect(cx - R_outer, cy - R_outer, R_outer * 2, R_outer * 2);
  }
  ctx.restore();

  // 3. 碟片外沿双层压印轮廓与数据区同心微细音轨环
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(cx, cy, R_outer, 0, Math.PI * 2);
  ctx.stroke();

  const grooveSpecs: { r: number; width: number; accent?: boolean }[] = [
    { r: R_outer - 9, width: 0.75 },
    { r: 162, width: 0.9, accent: true },
    { r: 146, width: 0.65 },
    { r: 102, width: 0.85 },
    { r: 78, width: 0.65 },
  ];
  grooveSpecs.forEach(({ r, width: lw, accent }) => {
    ctx.strokeStyle = accent ? palette.border : palette.borderFaint;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  });

  // 4. 60 枚精密放射刻度线 + 四向主题色微菱形定位点
  const tickCount = 60;
  for (let i = 0; i < tickCount; i++) {
    const angle = (i * Math.PI * 2) / tickCount;
    const isMajor = i % 5 === 0;
    const innerR = isMajor ? 168 : 172;
    const outerR = isMajor ? 182 : 178;
    ctx.strokeStyle = isMajor ? palette.borderAccent : palette.borderFaint;
    ctx.lineWidth = isMajor ? 1.05 : 0.7;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * innerR, cy + Math.sin(angle) * innerR);
    ctx.lineTo(cx + Math.cos(angle) * outerR, cy + Math.sin(angle) * outerR);
    ctx.stroke();
  }

  // 12/3/6/9 点钟四向精装菱形刻度点
  ctx.fillStyle = palette.accent;
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2;
    const px = cx + Math.cos(angle) * 191;
    const py = cy + Math.sin(angle) * 191;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, -2.6);
    ctx.lineTo(2.6, 0);
    ctx.lineTo(0, 2.6);
    ctx.lineTo(-2.6, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // 5. 下弧盲压影片标题印刻（按字符真实像素宽度自适应排布，兼顾中文与英文舒展字距）
  ctx.font = `600 10px ${FONT_FAMILY}`;
  ctx.fillStyle = palette.textMuted;
  const rawTitle = (movie.title || 'ARCHIVAL FOLIO').trim().toUpperCase();
  drawCurvedArcText(ctx, rawTitle, cx, cy, 124, true, 3.8, Math.PI * 0.68);

  // 6. 中央透明亚克力夹持环与金属压合环
  ctx.beginPath();
  ctx.arc(cx, cy, R_hub, 0, Math.PI * 2);
  ctx.fillStyle = palette.recessInner;
  ctx.fill();
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1.1;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, R_mirror, 0, Math.PI * 2);
  ctx.strokeStyle = palette.borderAccent;
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, R_mirror - 2.5, 0, Math.PI * 2);
  ctx.strokeStyle = palette.highlight;
  ctx.globalAlpha = isDark ? 0.45 : 0.65;
  ctx.lineWidth = 0.7;
  ctx.stroke();
  ctx.globalAlpha = 1;

  // 7. 中央透空主轴圆孔与立体倒角阴影
  ctx.beginPath();
  ctx.arc(cx, cy, R_hole, 0, Math.PI * 2);
  ctx.fillStyle = palette.centerHole;
  ctx.fill();
  ctx.strokeStyle = palette.holeShadow;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, R_hole + 1.6, Math.PI * 0.15, Math.PI * 0.85);
  ctx.strokeStyle = palette.highlight;
  ctx.lineWidth = 0.9;
  ctx.stroke();

  ctx.restore();
}

/**
 * 绘制左页精选片段章节索引目录（蓝光典藏小册子风格）
 * @param ctx 2D Canvas 上下文
 * @param clips 片段数组（按起始时间排序）
 * @param pageLayout 内页自适应排版尺寸
 * @param headerY 标题 Y 坐标
 * @param listStartY 列表首行 Y 坐标
 * @param rowPitch 行间距 (px)
 * @param maxRows 最多展示行数
 * @param palette 配色板
 */
function drawLeftChaptersBlock(
  ctx: CanvasRenderingContext2D,
  clips: Clip[],
  pageLayout: BookPageLayout,
  headerY: number,
  listStartY: number,
  rowPitch: number,
  maxRows: number,
  palette: BookThemePalette
): void {
  const cx = pageLayout.width / 2;
  const leftX = pageLayout.clipLeftX;
  const rightX = pageLayout.clipRightX;
  const visibleClips = clips.slice(0, maxRows);
  const overflowCount = clips.length - visibleClips.length;

  ctx.save();
  // 1. 章节区块标题
  const heading = formatSpacedHeading(i18n.t('coverflow.featuredClips', '精选片段'));
  ctx.font = `bold 13.5px ${FONT_SERIF}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = palette.textPrimary;
  ctx.fillText(heading, cx, headerY);

  drawOrnamentalRule(ctx, cx, headerY + 11, 34, palette.borderAccent, false);

  // 2. 逐行绘制片段章节（编号 · 时间范围 · 引导点线 · 标签/时长）
  const fallbackLabel = i18n.t('coverflow.untitledClip', '精彩片段');

  visibleClips.forEach((clip, idx) => {
    const rowY = listStartY + idx * rowPitch;
    const indexText = String(idx + 1).padStart(2, '0');
    const timeText = `${formatCompactTime(clip.startTime)} – ${formatCompactTime(clip.endTime)}`;
    const tagText =
      clip.tags && clip.tags.length > 0 ? clip.tags.slice(0, 2).join(' · ') : fallbackLabel;

    // 序号与微小播放提示三角
    ctx.font = `700 11.5px ${FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.fillStyle = palette.accent;
    ctx.fillText(indexText, leftX, rowY);

    // 极简播放三角徽标（暗示片段可直接点击播放）
    const triX = leftX + 22;
    const triY = rowY - 4;
    ctx.beginPath();
    ctx.moveTo(triX, triY - 3.2);
    ctx.lineTo(triX + 5.2, triY);
    ctx.lineTo(triX, triY + 3.2);
    ctx.closePath();
    ctx.fill();

    // 时间戳区间
    const timeX = leftX + 34;
    ctx.font = `500 12px ${FONT_FAMILY}`;
    ctx.fillStyle = palette.textPrimary;
    ctx.fillText(timeText, timeX, rowY);
    const timeEndX = timeX + ctx.measureText(timeText).width;

    // 右侧标签（自动截断，防止越界）
    ctx.font = `12.5px ${FONT_SERIF}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = palette.textSecondary;
    const maxTagWidth = Math.max(80, rightX - timeEndX - 30);
    const displayTag = truncateCanvasText(ctx, tagText, maxTagWidth);
    ctx.fillText(displayTag, rightX, rowY);
    const tagStartX = rightX - ctx.measureText(displayTag).width;

    // 中间极细虚线引导线
    const leaderStartX = timeEndX + 12;
    const leaderEndX = tagStartX - 12;
    if (leaderEndX - leaderStartX > 14) {
      ctx.save();
      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 0.9;
      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      ctx.moveTo(leaderStartX, rowY - 3.5);
      ctx.lineTo(leaderEndX, rowY - 3.5);
      ctx.stroke();
      ctx.restore();
    }
  });

  // 超出展示行数时在列表底部居中显示余量提示
  if (overflowCount > 0) {
    const moreText = i18n.t('coverflow.moreClips', {
      count: overflowCount,
      defaultValue: `+${overflowCount} 更多`,
    });
    ctx.font = `500 11px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = palette.textMuted;
    ctx.fillText(moreText, cx, listStartY + visibleClips.length * rowPitch + 2);
  }

  ctx.restore();
}

/**
 * 沿圆弧路径逐字绘制典藏环形丝印文字（按字符真实像素宽度换算弧角，避免中文字距拥挤）
 * @param ctx 2D Canvas 上下文
 * @param text 待绘制文本
 * @param cx 圆心 X
 * @param cy 圆心 Y
 * @param radius 文字基线半径
 * @param isBottom 是否位于下半圆弧（下半圆弧文字保持正向可读）
 * @param letterSpacingPx 相邻字符之间的额外字距 (px)
 * @param maxSpanRad 允许占据的最大圆心角弧度，超出时自动追加省略号截断
 */
function drawCurvedArcText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  radius: number,
  isBottom: boolean,
  letterSpacingPx: number = 3.2,
  maxSpanRad: number = Math.PI * 0.68
): void {
  const rawChars = Array.from(text.trim());
  if (rawChars.length === 0) return;

  const maxArcPx = maxSpanRad * radius;
  const measureCharWidth = (ch: string) => Math.max(ctx.measureText(ch).width, 4);

  const displayChars: string[] = [];
  const charWidths: number[] = [];
  let totalPx = 0;

  for (let i = 0; i < rawChars.length; i++) {
    const ch = rawChars[i];
    const w = measureCharWidth(ch);
    const nextPx = totalPx + w + (displayChars.length > 0 ? letterSpacingPx : 0);

    if (nextPx > maxArcPx && displayChars.length > 0) {
      const ellipsisW = measureCharWidth('…');
      while (displayChars.length > 0 && totalPx + letterSpacingPx + ellipsisW > maxArcPx) {
        const poppedW = charWidths.pop() || 0;
        displayChars.pop();
        totalPx -= poppedW + (displayChars.length > 0 ? letterSpacingPx : 0);
      }
      displayChars.push('…');
      charWidths.push(ellipsisW);
      totalPx += (displayChars.length > 1 ? letterSpacingPx : 0) + ellipsisW;
      break;
    }

    displayChars.push(ch);
    charWidths.push(w);
    totalPx = nextPx;
  }

  if (displayChars.length === 0) return;

  const centerAngle = isBottom ? Math.PI / 2 : -Math.PI / 2;
  let cursorPx = -totalPx / 2;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let i = 0; i < displayChars.length; i++) {
    const w = charWidths[i];
    const charCenterPx = cursorPx + w / 2;
    const offsetAngle = charCenterPx / radius;
    const angle = isBottom ? centerAngle - offsetAngle : centerAngle + offsetAngle;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(isBottom ? angle - Math.PI / 2 : angle + Math.PI / 2);
    ctx.fillText(displayChars[i], 0, 0);
    ctx.restore();

    cursorPx += w + letterSpacingPx;
  }

  ctx.restore();
}

/**
 * Canvas 文本自适应多行折行排版测量工具
 * 支持中文、日文单字切分与英文单词按词切分，超出最大行数时在末尾追加省略号
 * @param ctx 2D Canvas 上下文
 * @param text 待排版文本
 * @param maxWidth 单行最大可用宽度 (px)
 * @param maxLines 最大允许行数
 * @param fontSize 字体大小 (px)
 * @param fontFamily 字体栈 (默认为典藏衬线字体 FONT_SERIF)
 * @param fontWeight 字重前缀（如 'bold ' 或 ''）
 * @returns 折行后的文本行数组
 */
export function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
  fontSize: number,
  fontFamily: string = FONT_SERIF,
  fontWeight: string = ''
): string[] {
  ctx.save();
  ctx.font = `${fontWeight}${fontSize}px ${fontFamily}`;
  const lines: string[] = [];
  const paragraphs = text.split(/\r?\n/);

  for (const para of paragraphs) {
    if (lines.length >= maxLines) break;
    const trimmed = para.trim();
    if (!trimmed) continue;

    // 分词：中日韩字符单字、英文/数字连续词组、其他符号或空白
    const tokens: string[] = [];
    const regex =
      /[\u4e00-\u9fa5\u3040-\u30ff\u3400-\u4dbf]|[\w-]+|[^\s\w\u4e00-\u9fa5\u3040-\u30ff\u3400-\u4dbf]+|\s+/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(trimmed)) !== null) {
      tokens.push(match[0]);
    }

    let currentLine = '';
    for (const token of tokens) {
      const testLine = currentLine + token;
      const testWidth = ctx.measureText(testLine.trim()).width;

      if (testWidth > maxWidth && currentLine.length > 0) {
        if (lines.length === maxLines - 1) {
          let truncated = currentLine.trim();
          while (truncated.length > 0 && ctx.measureText(truncated + '...').width > maxWidth) {
            truncated = truncated.slice(0, -1);
          }
          lines.push(truncated + '...');
          ctx.restore();
          return lines;
        }
        lines.push(currentLine.trim());
        currentLine = token.trimStart();
      } else {
        currentLine = testLine;
      }
    }

    if (currentLine.trim().length > 0) {
      if (lines.length >= maxLines - 1 && ctx.measureText(currentLine.trim()).width > maxWidth) {
        let truncated = currentLine.trim();
        while (truncated.length > 0 && ctx.measureText(truncated + '...').width > maxWidth) {
          truncated = truncated.slice(0, -1);
        }
        lines.push(truncated + '...');
        ctx.restore();
        return lines;
      }
      lines.push(currentLine.trim());
    }
  }

  ctx.restore();
  return lines.slice(0, maxLines);
}

/**
 * 绘制居中对齐的上下布局元数据区块（标签居上、次要色；正文居下、主要色，居中对齐）
 * @param ctx 2D Canvas 上下文
 * @param label 字段标签文本（如 "演员"）
 * @param value 字段内容文本
 * @param cx 页面水平中心点 X 坐标
 * @param labelY 标签基线 Y 坐标
 * @param valueY 正文基线 Y 坐标
 * @param subtextColor 次要文本颜色
 * @param textColor 主要文本颜色
 * @param labelFontSize 标签字号
 * @param valueFontSize 正文字号
 * @param maxWidth 最大允许宽度
 * @param fontFamily 字体栈 (默认为典藏衬线字体 FONT_SERIF)
 */
export function drawVerticalMetaBlock(
  ctx: CanvasRenderingContext2D,
  label: string,
  value: string,
  cx: number,
  labelY: number,
  valueY: number,
  subtextColor: string,
  textColor: string,
  labelFontSize: number = 12,
  valueFontSize: number = 13.5,
  maxWidth: number = 444,
  fontFamily: string = FONT_SERIF
): void {
  ctx.save();
  ctx.textAlign = 'center';

  // 1. 标签（上方居中）
  ctx.font = `bold ${labelFontSize}px ${fontFamily}`;
  ctx.fillStyle = subtextColor;
  ctx.fillText(label, cx, labelY);

  // 2. 正文（下方居中，超出宽度自动截断）
  ctx.font = `${valueFontSize}px ${fontFamily}`;
  const displayVal = truncateCanvasText(ctx, value, maxWidth);

  ctx.fillStyle = textColor;
  ctx.fillText(displayVal, cx, valueY);
  ctx.restore();
}

/**
 * 生成书本翻开后左侧内衬纸艺术纹理 Canvas
 * 包含封面主题色精装底纹、与右侧光盘严格对称的精致压印碟片凹槽，以及简介与精选片段章节目录自适应排版
 * @param movie 电影数据
 * @param themeMode 当前主题模式
 * @param frontImage 正面封面原始图像（用于主题色提取）
 * @param paletteOverride 可选外部预计算主题配色板
 * @param pageAspect 目标单页宽高比（与 3D 网格面保持一致以消除拉伸形变）
 */
export function createLeftInsideCanvas(
  movie: CoverflowMovie,
  themeMode: ThemeMode,
  frontImage?: HTMLCanvasElement | HTMLImageElement,
  paletteOverride?: BookThemePalette,
  pageAspect: number = DEFAULT_PAGE_ASPECT
): HTMLCanvasElement {
  const pageLayout = resolveBookPageLayout(pageAspect);
  const { width, height, contentStartY, contentMaxWidth } = pageLayout;
  const scale = getBookCanvasScale(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.scale(scale, scale);

  const isDark = themeMode === 'dark';
  const palette = resolveBookPalette(themeMode, frontImage, paletteOverride);
  const cx = width / 2;

  // 1. 精装内页基底（均匀主题底色、特种纸纹、四角边框、右侧书脊阴影）
  drawBookPageBase(ctx, width, height, isDark, palette, 'left');

  // 2. 顶部极简眉标（与右页严格保持一致）
  drawPageMicroHeader(ctx, width, pageLayout.headerY, 'DIGITAL MASTER', palette);

  // 3. 上半区与右侧光盘严格对称的精致压印碟片凹槽
  drawLeftDiscRecess(ctx, pageLayout, isDark, palette, movie);

  // 4. 下半区内容自适应排版：简介 / 精选片段章节 / 典藏版权扉页（起点与右页标题水平对齐）
  const description = (movie?.description ?? movie?.video?.description ?? '').trim();
  const chaptersLayout = resolveLeftChaptersLayout(movie, pageLayout);
  const hasDesc = description.length > 0;
  const hasClips = Boolean(chaptersLayout);

  if (hasDesc && chaptersLayout) {
    // 组合排版：上半紧凑简介（最多 3 行）+ 下半精选片段目录（最多 2 条）
    const synopsisTitle = formatSpacedHeading(i18n.t('coverflow.synopsis', '简介'));
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = palette.textPrimary;
    ctx.font = `bold 14px ${FONT_SERIF}`;
    ctx.fillText(synopsisTitle, cx, contentStartY);
    drawOrnamentalRule(ctx, cx, contentStartY + 11, 32, palette.borderAccent, false);

    const lines = wrapCanvasText(ctx, description, contentMaxWidth, 3, 12.5, FONT_SERIF);
    ctx.font = `12.5px ${FONT_SERIF}`;
    ctx.fillStyle = palette.textBody;
    lines.forEach((line, index) => {
      ctx.fillText(line, cx, contentStartY + 32 + index * 19.5);
    });
    ctx.restore();

    // 区块分隔饰线
    drawOrnamentalRule(ctx, cx, contentStartY + 88, 124, palette.border, true);

    // 精选片段章节目录
    drawLeftChaptersBlock(
      ctx,
      chaptersLayout.sortedClips,
      pageLayout,
      chaptersLayout.headerY,
      chaptersLayout.listStartY,
      chaptersLayout.rowPitch,
      chaptersLayout.maxRows,
      palette
    );
  } else if (hasDesc) {
    // 纯简介模式：与右侧标题/元数据区水平呼应的舒展段落排版（最多 7 行）
    const synopsisTitle = formatSpacedHeading(i18n.t('coverflow.synopsis', '简介'));
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = palette.textPrimary;
    ctx.font = `bold 15px ${FONT_SERIF}`;
    ctx.fillText(synopsisTitle, cx, contentStartY);
    drawOrnamentalRule(ctx, cx, contentStartY + 15, 40, palette.borderAccent, true);

    const lines = wrapCanvasText(ctx, description, contentMaxWidth, 7, 13.5, FONT_SERIF);
    ctx.font = `13.5px ${FONT_SERIF}`;
    ctx.fillStyle = palette.textBody;
    lines.forEach((line, index) => {
      ctx.fillText(line, cx, contentStartY + 44 + index * 23);
    });
    ctx.restore();
  } else if (hasClips && chaptersLayout) {
    // 纯章节目录模式：蓝光附册式精选片段索引（最多 5 条）
    drawLeftChaptersBlock(
      ctx,
      chaptersLayout.sortedClips,
      pageLayout,
      chaptersLayout.headerY,
      chaptersLayout.listStartY,
      chaptersLayout.rowPitch,
      chaptersLayout.maxRows,
      palette
    );
  } else {
    // 无简介且无片段时：优雅的典藏扉页铭文，杜绝大片空白
    ctx.save();
    ctx.textAlign = 'center';
    drawOrnamentalRule(ctx, cx, contentStartY + 16, 44, palette.borderAccent, true);

    const titleLines = wrapCanvasText(
      ctx,
      movie.title || 'TIKCLIP',
      Math.min(contentMaxWidth, 460),
      2,
      18.5,
      FONT_SERIF,
      'bold '
    );
    ctx.font = `bold 18.5px ${FONT_SERIF}`;
    ctx.fillStyle = palette.textPrimary;
    titleLines.forEach((line, idx) => {
      ctx.fillText(line, cx, contentStartY + 56 + idx * 26);
    });

    const bottomAfterTitle = contentStartY + 56 + (titleLines.length - 1) * 26;
    drawOrnamentalRule(ctx, cx, bottomAfterTitle + 24, 30, palette.border, false);

    const duration = movie.video?.duration ?? 0;
    const archiveTag = i18n.t('coverflow.archiveLabel', '典藏档案');
    const summaryParts = [archiveTag];
    if (duration > 0) {
      summaryParts.push(formatCompactTime(duration));
    }
    ctx.font = `12.5px ${FONT_SERIF}`;
    ctx.fillStyle = palette.textSecondary;
    ctx.fillText(summaryParts.join('  ·  '), cx, bottomAfterTitle + 52);
    ctx.restore();
  }

  // 5. 底部极简页脚
  drawPageFooter(ctx, width, pageLayout.footerY, 'TIKCLIP ARCHIVE', palette);

  return canvas;
}

/**
 * 生成书本翻开后右侧内衬纸与托盘模具 Canvas
 * 包含封面主题色精装底纹、立体托盘凹槽与底托隐藏环形丝印彩蛋、
 * 中央固定卡齿、影片典藏规格铭牌（时长/片段数）与演员/类别元数据排印
 * @param movie 电影数据
 * @param themeMode 当前主题模式
 * @param frontImage 正面封面原始图像（用于主题色提取）
 * @param paletteOverride 可选外部预计算主题配色板
 * @param pageAspect 目标单页宽高比（与 3D 网格面保持一致以消除拉伸形变）
 */
export function createRightInsideCanvas(
  movie: CoverflowMovie,
  themeMode: ThemeMode,
  frontImage?: HTMLCanvasElement | HTMLImageElement,
  paletteOverride?: BookThemePalette,
  pageAspect: number = DEFAULT_PAGE_ASPECT
): HTMLCanvasElement {
  const pageLayout = resolveBookPageLayout(pageAspect);
  const { width, height, contentMaxWidth } = pageLayout;
  const scale = getBookCanvasScale(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.scale(scale, scale);

  const isDark = themeMode === 'dark';
  const palette = resolveBookPalette(themeMode, frontImage, paletteOverride);
  const cx = width / 2;
  const cy = pageLayout.discCenterY;
  const R_outer = pageLayout.discOuterRadius;
  const R_recess = R_outer + pageLayout.discRecessOffset;
  const R_hole = pageLayout.discHoleRadius;

  // 1. 精装内页基底（主题色、氛围柔光、特种纸纹、四角边框、左侧书脊阴影）
  drawBookPageBase(ctx, width, height, isDark, palette, 'right');

  // 2. 顶部极简眉标（与左页严格水平对齐）
  drawPageMicroHeader(ctx, width, pageLayout.headerY, 'DIGITAL MASTER', palette);

  // 3. 立体托盘塑料凹槽底座 (Sculpted Recessed Tray Socket)
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R_recess, 0, Math.PI * 2);
  const trayGrad = ctx.createRadialGradient(cx, cy, R_hole * 1.4, cx, cy, R_recess);
  trayGrad.addColorStop(0, palette.recessInner);
  trayGrad.addColorStop(0.84, palette.recessBg);
  trayGrad.addColorStop(1, palette.recessBorder);
  ctx.fillStyle = trayGrad;
  ctx.fill();

  // 凹槽外缘微倒角内阴影与底部高光环
  ctx.strokeStyle = palette.recessBorder;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.strokeStyle = palette.highlight;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, R_recess + 1.2, Math.PI * 0.18, Math.PI * 0.82);
  ctx.stroke();
  ctx.restore();

  // 4. 底托隐藏丝印彩蛋（光盘悬停抬升或起飞播放瞬间显现的精密环形刻度与压印标语）
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R_recess - 2, 0, Math.PI * 2);
  ctx.clip();

  // 同心模压微细纹环
  [104, 158, 190].forEach((r, idx) => {
    ctx.strokeStyle = idx === 1 ? palette.border : palette.borderFaint;
    ctx.lineWidth = idx === 1 ? 0.9 : 0.7;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  });

  // 48 枚外圈放射精密刻度线（每 6 枚加长强调）
  const tickCount = 48;
  for (let i = 0; i < tickCount; i++) {
    const angle = (i * Math.PI * 2) / tickCount;
    const isMajor = i % 6 === 0;
    const innerR = isMajor ? 164 : 168;
    const outerR = isMajor ? 178 : 174;
    ctx.strokeStyle = isMajor ? palette.borderAccent : palette.borderFaint;
    ctx.lineWidth = isMajor ? 1.1 : 0.75;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * innerR, cy + Math.sin(angle) * innerR);
    ctx.lineTo(cx + Math.cos(angle) * outerR, cy + Math.sin(angle) * outerR);
    ctx.stroke();
  }

  // 底托上下环形蚀刻铭文
  ctx.font = `600 9.5px ${FONT_FAMILY}`;
  ctx.fillStyle = palette.textMuted;
  drawCurvedArcText(ctx, 'TIKCLIP COLLECTOR EDITION', cx, cy, 132, false, 2.8, Math.PI * 0.72);
  const bottomArcText =
    movie.video?.duration && movie.video.duration > 0
      ? `PLAYABLE DISC  •  ${formatCompactTime(movie.video.duration)}`
      : 'PLAYABLE OPTICAL DISC';
  drawCurvedArcText(ctx, bottomArcText, cx, cy, 132, true, 2.6, Math.PI * 0.72);
  ctx.restore();

  // 5. 托盘中央空位圆孔与卡齿主轴 (Center Spindle Hub & Teeth)
  ctx.save();
  ctx.fillStyle = palette.centerHole;
  ctx.beginPath();
  ctx.arc(cx, cy, R_hole, 0, Math.PI * 2);
  ctx.fill();

  // 内孔壁立体阴影与边缘高光圈
  ctx.strokeStyle = palette.holeShadow;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, R_hole, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = palette.highlight;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.arc(cx, cy, R_hole + 1.5, 0, Math.PI * 2);
  ctx.stroke();

  // 托盘中心 4 枚弹力固定卡齿 (Hub Clamping Teeth)
  const teethCount = 4;
  const teethRadius = R_hole - 1;
  for (let i = 0; i < teethCount; i++) {
    const angle = (i * Math.PI * 2) / teethCount + Math.PI / 4;
    const tx = cx + Math.cos(angle) * (teethRadius - 4);
    const ty = cy + Math.sin(angle) * (teethRadius - 4);
    ctx.beginPath();
    ctx.arc(tx, ty, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = palette.spindleTeeth;
    ctx.fill();
    ctx.strokeStyle = palette.borderAccent;
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }
  ctx.restore();

  // 7. 影片标题（自适应 1~2 行典藏排印，杜绝长标题裁切或撞边）
  let cursorY = pageLayout.contentStartY;
  if (movie.title) {
    const titleLines = wrapCanvasText(
      ctx,
      movie.title.toUpperCase(),
      contentMaxWidth,
      2,
      20.5,
      FONT_SERIF,
      'bold '
    );
    ctx.save();
    ctx.fillStyle = palette.textPrimary;
    ctx.font = `bold 20.5px ${FONT_SERIF}`;
    ctx.textAlign = 'center';
    titleLines.forEach((line, idx) => {
      ctx.fillText(line, cx, cursorY + idx * 25);
    });
    ctx.restore();
    cursorY += (titleLines.length - 1) * 25;
  }

  // 标题下方主题色菱形细分割线
  const dividerY = cursorY + 15;
  drawOrnamentalRule(ctx, cx, dividerY, 56, palette.accent, true);

  // 8. 影片典藏规格铭牌（时长与片段数量胶囊条）
  const duration = movie.video?.duration ?? 0;
  const clipsCount = movie.clips?.length ?? movie.video?.clipsCount ?? 0;
  const specItems: string[] = [];
  if (duration > 0) {
    specItems.push(formatCompactTime(duration));
  }
  if (clipsCount > 0) {
    specItems.push(
      i18n.t('coverflow.clipCountShort', {
        count: clipsCount,
        defaultValue: `${clipsCount} 片段`,
      })
    );
  }

  let nextSectionY = dividerY + 28;
  if (specItems.length > 0) {
    const specText = specItems.join('   •   ');
    const pillCenterY = dividerY + 25;
    ctx.save();
    ctx.font = `600 11px ${FONT_FAMILY}`;
    const textW = ctx.measureText(specText).width;
    const pillW = Math.min(360, textW + 28);
    const pillH = 22;
    const pillX = cx - pillW / 2;
    const pillY = pillCenterY - pillH / 2;

    traceRoundedRectPath(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fillStyle = palette.accentSoft;
    ctx.fill();
    ctx.strokeStyle = palette.borderAccent;
    ctx.lineWidth = 0.9;
    ctx.stroke();

    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(specText, cx, pillCenterY + 0.5);
    ctx.restore();

    nextSectionY = pillCenterY + 33;
  }

  // 9. 演员与类别元数据自适应排版
  const actorList = parseTagList(movie.actor ?? movie.video?.actor);
  const categoryList = parseTagList(movie.category ?? movie.video?.category);
  const actorText = actorList.join(' / ');
  const categoryText = categoryList.join(' / ');
  const hasActor = actorText.length > 0;
  const hasCategory = categoryText.length > 0;

  const actorLabel = formatSpacedHeading(i18n.t('coverflow.actors', '演员'));
  const categoryLabel = formatSpacedHeading(i18n.t('coverflow.category', '类别'));

  const labelFontSize = 11.5;
  const valueFontSize = 13.5;

  if (hasActor && hasCategory) {
    drawVerticalMetaBlock(
      ctx,
      actorLabel,
      actorText,
      cx,
      nextSectionY,
      nextSectionY + 19,
      palette.textSecondary,
      palette.textPrimary,
      labelFontSize,
      valueFontSize,
      contentMaxWidth
    );
    drawVerticalMetaBlock(
      ctx,
      categoryLabel,
      categoryText,
      cx,
      nextSectionY + 50,
      nextSectionY + 69,
      palette.textSecondary,
      palette.textPrimary,
      labelFontSize,
      valueFontSize,
      contentMaxWidth
    );
  } else if (hasActor) {
    drawVerticalMetaBlock(
      ctx,
      actorLabel,
      actorText,
      cx,
      nextSectionY + 14,
      nextSectionY + 35,
      palette.textSecondary,
      palette.textPrimary,
      labelFontSize,
      valueFontSize,
      contentMaxWidth
    );
  } else if (hasCategory) {
    drawVerticalMetaBlock(
      ctx,
      categoryLabel,
      categoryText,
      cx,
      nextSectionY + 14,
      nextSectionY + 35,
      palette.textSecondary,
      palette.textPrimary,
      labelFontSize,
      valueFontSize,
      contentMaxWidth
    );
  }

  // 10. 底部极简页脚（与左页严格保持一致）
  drawPageFooter(ctx, width, pageLayout.footerY, 'TIKCLIP ARCHIVE', palette);

  return canvas;
}

/**
 * 生成独立的 3D 实体光盘专属高清 Canvas 贴图
 * 包含真实正面封面印刷、外边缘高光倒角、与封面主题色呼应的亚克力夹持圈与中心镂空圆孔
 * @param themeMode 当前主题模式
 * @param frontImage 正面封面原始图像
 * @param paletteOverride 可选外部预计算主题配色板
 */
export function createDiscCanvas(
  themeMode: ThemeMode,
  frontImage?: HTMLCanvasElement | HTMLImageElement,
  paletteOverride?: BookThemePalette
): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const cx = size / 2;
  const cy = size / 2;
  const palette = resolveBookPalette(themeMode, frontImage, paletteOverride);
  const { disc } = BOOK_ANIM_CONFIG;

  // 缩放基准比例：根据 bookDiscOuterRadius 映射至 512 贴图空间
  const R_outer = size / 2 - 4;
  const scaleRatio = R_outer / disc.outerRadius;
  const R_hole = disc.holeRadius * scaleRatio;
  const R_hub = disc.hubRadius * scaleRatio;
  const R_mirror = disc.mirrorRadius * scaleRatio;

  // 单层透明塑料边框宽度 (约占盘片半径的 8%，对应真实光盘透明外沿)
  const rimWidth = 10 * scaleRatio;
  const R_artwork = R_outer - rimWidth;

  // 1. 聚碳酸酯单层透明塑料外边框 (Single-layer Clear Plastic Outer Rim)
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R_outer, 0, Math.PI * 2);
  ctx.arc(cx, cy, R_artwork, 0, Math.PI * 2, true);
  ctx.closePath();
  const rimGrad = ctx.createRadialGradient(cx, cy, R_artwork, cx, cy, R_outer);
  rimGrad.addColorStop(0.0, palette.discRimInner);
  rimGrad.addColorStop(1.0, palette.discRimOuter);
  ctx.fillStyle = rimGrad;
  ctx.fill();
  ctx.restore();

  // 2. 光盘封面印刷层 (Picture Disc Artwork)：精准限定在 R_artwork 以内
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R_artwork, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

  if (frontImage) {
    const imgW = frontImage.width || 600;
    const imgH = frontImage.height || 850;
    const diameter = R_artwork * 2;
    const scale = Math.max(diameter / imgW, diameter / imgH);
    const drawW = imgW * scale;
    const drawH = imgH * scale;
    const drawX = cx - drawW / 2;
    const drawY = cy - drawH / 2;
    ctx.drawImage(frontImage, drawX, drawY, drawW, drawH);
  } else {
    const fallbackGrad = ctx.createRadialGradient(cx, cy, 20, cx, cy, R_artwork);
    fallbackGrad.addColorStop(0, palette.discFallbackStart);
    fallbackGrad.addColorStop(1, palette.discFallbackEnd);
    ctx.fillStyle = fallbackGrad;
    ctx.fill();
  }

  ctx.restore();

  // 3. 单层塑料边框边缘轮廓（印刷交界线与最外沿边线）
  ctx.save();
  ctx.strokeStyle = palette.borderAccent;
  ctx.lineWidth = 1 * scaleRatio;
  ctx.beginPath();
  ctx.arc(cx, cy, R_artwork, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, R_outer, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 4. 中心透明亚克力夹持圈与金属压合环 (Transparent Hub & Mirror Ring)
  ctx.save();
  ctx.fillStyle = palette.discHub;
  ctx.beginPath();
  ctx.arc(cx, cy, R_hub, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = palette.borderAccent;
  ctx.lineWidth = 1 * scaleRatio;
  ctx.beginPath();
  ctx.arc(cx, cy, R_hub, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = palette.discMirrorRing;
  ctx.lineWidth = 3.5 * scaleRatio;
  ctx.beginPath();
  ctx.arc(cx, cy, R_mirror, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 5. 中心透空圆孔（物理打穿，彻底透明）
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.arc(cx, cy, R_hole, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 6. 内孔边缘立体反光微倒角
  ctx.save();
  ctx.strokeStyle = palette.highlight;
  ctx.lineWidth = 1 * scaleRatio;
  ctx.beginPath();
  ctx.arc(cx, cy, R_hole + 0.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  return canvas;
}

// 创建左内页精选片段行悬停圆角高亮贴图（纯白底色，供 3D 材质按封面主题色动态着色）
export function createClipHoverCanvas(): HTMLCanvasElement {
  const width = 912;
  const height = 56;
  const radius = 12;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  traceRoundedRectPath(ctx, 1, 1, width - 2, height - 2, radius);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  return canvas;
}

// 创建光盘立体悬浮投影柔和阴影贴图 (Canvas 2D 径向渐变)
export function createDiscShadowCanvas(): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.46;

  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  BOOK_ANIM_CONFIG.colors.discShadow.forEach(({ stop, color }) => {
    grad.addColorStop(stop, color);
  });

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return canvas;
}

// 创建光盘各向异性激光彩虹反射光泽独立贴图 (Canvas 2D 锥形渐变)
export function createDiscSheenCanvas(): HTMLCanvasElement {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const cx = size / 2;
  const cy = size / 2;
  const { disc } = BOOK_ANIM_CONFIG;

  const R_outer = size / 2 - 4;
  const scaleRatio = R_outer / disc.outerRadius;
  const R_hub = disc.hubRadius * scaleRatio;
  const rimWidth = 10 * scaleRatio;
  const R_artwork = R_outer - rimWidth;

  // 仅在光盘轨道有效反射区（中心透明亚克力夹持圈以外、单层塑料外沿以内）呈现彩虹激光
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R_artwork, 0, Math.PI * 2);
  ctx.arc(cx, cy, R_hub, 0, Math.PI * 2, true);
  ctx.closePath();
  ctx.clip();

  if (typeof ctx.createConicGradient === 'function') {
    const conic = ctx.createConicGradient(-Math.PI / 4, cx, cy);
    const op = disc.sheenOpacity;
    const lobeStops: [number, string][] = [
      [0.0, 'rgba(255, 255, 255, 0)'],
      [0.06, `rgba(255, 215, 170, ${op * 0.7})`],
      [0.1, `rgba(255, 235, 190, ${op * 0.9})`],
      [0.13, `rgba(180, 240, 255, ${op})`],
      [0.16, `rgba(190, 200, 255, ${op * 0.8})`],
      [0.2, 'rgba(255, 255, 255, 0)'],
    ];

    [0, 0.5].forEach((baseOffset) => {
      lobeStops.forEach(([offset, color]) => {
        conic.addColorStop(baseOffset + offset, color);
      });
    });
    conic.addColorStop(1.0, 'rgba(255, 255, 255, 0)');

    ctx.fillStyle = conic;
    ctx.fill();
  }
  ctx.restore();

  return canvas;
}
