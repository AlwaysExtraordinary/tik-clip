import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { Video } from '@/types/video';
import { CoverAspectRatio } from '@/types/settings';
import { isTauri } from '@/services/fileSystem/index';
import { useDesktopFullscreen } from '@/hooks/useFullscreen';
import { useIsDarkTheme } from '@/hooks/useTheme';
import { useSettingsStore } from '@/stores/settingsStore';
import { getCoverRatioMetrics } from '@/utils/coverAspectRatio';
import {
  CoverColorProfile,
  createCoverCardBackPalette,
  extractCoverColorProfile,
} from '@/components/coverflow/three/coverThemePalette';
import { CoverFlipCardBack } from '@/components/video/CoverFlipCardBack';
import { cn } from '@/utils/cn';

export interface CoverFlipSource {
  /** 当前预览的视频对象 */
  video: Video;
  /** 原网格封面卡片容器节点，用于测量起点与关闭回落终点坐标 */
  sourceEl: HTMLElement;
  /** 触发放大的按钮节点，用于关闭后恢复键盘焦点 */
  triggerEl: HTMLElement | null;
  /** 缩略图已解码的 Object URL，确保首帧无缝衔接 */
  initialImageUrl: string | null;
  /** 封面原图自然宽度 */
  naturalWidth: number;
  /** 封面原图自然高度 */
  naturalHeight: number;
  /** 原缩略图是否处于单页正面裁剪状态 */
  isFrontCoverCropped: boolean;
  /** 点击瞬间测量的源卡片矩形 */
  initialRect: DOMRect;
  /** 点击瞬间测量的源卡片圆角半径（px） */
  initialBorderRadius: number;
}

interface CoverFlipPreviewProps {
  source: CoverFlipSource | null;
  /** 实时视频对象（编辑详情后同步更新背面，不重置打开动画） */
  video?: Video | null;
  /** 卡片缩小回落完成后的回调 */
  onClosed: () => void;
  /** 点击卡片背面播放视频按钮回调（附带当前卡片 DOM 节点供过渡动画锚定） */
  onPlayVideo?: (video: Video, sourceEl?: HTMLElement | null) => void;
  /** 点击卡片背面编辑详情按钮回调 */
  onEditVideo?: (video: Video) => void;
  /** 点击卡片背面在文件夹中显示按钮回调 */
  onRevealVideo?: (video: Video) => void;
  /** 上层存在编辑弹窗等模态框时挂起预览层快捷键与层级 */
  isSuspended?: boolean;
}

interface RectBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

type PreviewPhase = 'opening' | 'open' | 'flipping' | 'closing';
type CardSide = 'front' | 'back';
type ClosingMode = 'cover' | 'info';

const OPEN_DURATION_MS = 720;
const FLIP_DURATION_MS = 620;
const CLOSE_DURATION_MS = 600;
const REDUCED_MOTION_DURATION_MS = 160;
const FALLBACK_FADE_DURATION_MS = 240;
const TARGET_BORDER_RADIUS = 16;
const THUMBNAIL_BLUR_PX = 16;
const TAURI_TITLEBAR_HEIGHT = 32;
const CLICK_DRAG_THRESHOLD_PX = 6;

// 按卡片当前尺寸相对源缩略图尺寸的等比缩放系数计算 CSS 模糊半径，确保缩放与翻转全程视觉模糊度恒定
function computeProportionalBlurPx(
  currentWidth: number,
  currentHeight: number,
  from: RectBox
): number {
  const fromArea = from.width * from.height;
  const currentArea = currentWidth * currentHeight;
  if (fromArea <= 0 || currentArea <= 0) return THUMBNAIL_BLUR_PX;
  const ratio = Math.sqrt(currentArea / fromArea);
  return clamp(THUMBNAIL_BLUR_PX * ratio, THUMBNAIL_BLUR_PX, 72);
}

// 线性插值
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// 数值夹紧至 [min, max]
function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * 求解标准三次贝塞尔曲线在 x 处对应的 y 值
 * @param x 归一化时间进度 [0, 1]
 * @param x1 控制点 1 横坐标
 * @param y1 控制点 1 纵坐标
 * @param x2 控制点 2 横坐标
 * @param y2 控制点 2 纵坐标
 */
function cubicBezier(x: number, x1: number, y1: number, x2: number, y2: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  const sampleX = (t: number) =>
    3 * (1 - t) * (1 - t) * t * x1 + 3 * (1 - t) * t * t * x2 + t * t * t;
  const sampleY = (t: number) =>
    3 * (1 - t) * (1 - t) * t * y1 + 3 * (1 - t) * t * t * y2 + t * t * t;
  const sampleDX = (t: number) =>
    3 * (1 - t) * (1 - t) * x1 + 6 * (1 - t) * t * (x2 - x1) + 3 * t * t * (1 - x2);

  let t = x;
  for (let i = 0; i < 6; i++) {
    const err = sampleX(t) - x;
    if (Math.abs(err) < 1e-5) return sampleY(t);
    const dx = sampleDX(t);
    if (Math.abs(dx) < 1e-5) break;
    t = clamp(t - err / dx, 0, 1);
  }

  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) * 0.5;
    if (sampleX(mid) < x) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return sampleY((lo + hi) * 0.5);
}

// 从容柔和的卡片翻转缓动曲线 cubic-bezier(0.28, 0.72, 0.12, 1)
function easeCardFlip(t: number): number {
  return cubicBezier(t, 0.28, 0.72, 0.12, 1);
}

// 检查用户是否开启系统级减少动态效果偏好
function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 计算封面放大后在视口可用区域内的居中目标矩形（自动避让桌面端标题栏并适配单页/完整封面比例）
 * @param viewportWidth 视口宽度
 * @param viewportHeight 视口高度
 * @param topInset 顶部安全偏移（如 Tauri 标题栏高度）
 * @param naturalWidth 原图自然宽度
 * @param naturalHeight 原图自然高度
 * @param hasImage 是否存在有效封面图
 * @param isSinglePageCropped 是否按单页正面封面比例展示
 * @param coverRatio 当前自定义封面比例配置
 */
function computeTargetRect(
  viewportWidth: number,
  viewportHeight: number,
  topInset: number,
  naturalWidth: number,
  naturalHeight: number,
  hasImage: boolean,
  isSinglePageCropped: boolean,
  coverRatio: CoverAspectRatio
): RectBox {
  const ratioMetrics = getCoverRatioMetrics(coverRatio);
  const usableHeight = Math.max(200, viewportHeight - topInset);
  const padX = Math.max(20, Math.min(56, viewportWidth * 0.05));
  const padY = Math.max(20, Math.min(48, usableHeight * 0.06));
  const maxWidth = Math.min(1040, Math.max(200, viewportWidth - padX * 2));
  const maxHeight = Math.min(820, Math.max(200, usableHeight - padY * 2));

  let width: number;
  let height: number;

  if (!hasImage) {
    width = Math.min(isSinglePageCropped ? 420 : 620, maxWidth);
    height = Math.min(isSinglePageCropped ? 580 : 420, maxHeight);
  } else if (naturalWidth > 0 && naturalHeight > 0) {
    // 单页封面模式下按自定义单封面宽度占比计算展示比例，与网格及 3D Coverflow 保持一致
    const displayNaturalW = isSinglePageCropped
      ? naturalWidth * ratioMetrics.frontWidthRatio
      : naturalWidth;
    const displayNaturalH = naturalHeight;
    const aspectRatio = displayNaturalW / displayNaturalH;

    const maxUpscaledWidth = Math.max(displayNaturalW * 1.85, Math.min(640, maxWidth));
    const maxUpscaledHeight = Math.max(displayNaturalH * 1.85, Math.min(720, maxHeight));
    const boundW = Math.min(maxWidth, maxUpscaledWidth);
    const boundH = Math.min(maxHeight, maxUpscaledHeight);

    if (boundW / boundH > aspectRatio) {
      height = boundH;
      width = height * aspectRatio;
    } else {
      width = boundW;
      height = width / aspectRatio;
    }
  } else {
    const fallbackRatio = isSinglePageCropped
      ? ratioMetrics.singleAspectRatio
      : ratioMetrics.fullAspectRatio;
    if (maxWidth / maxHeight > fallbackRatio) {
      height = maxHeight;
      width = height * fallbackRatio;
    } else {
      width = maxWidth;
      height = width / fallbackRatio;
    }
  }

  return {
    left: (viewportWidth - width) / 2,
    top: topInset + (usableHeight - height) / 2,
    width,
    height,
  };
}

// 从 DOMRect 提取纯坐标对象
function toRectBox(rect: DOMRect): RectBox {
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

// 判断事件目标是否落在交互控件上（点击此类元素时不触发卡片翻转）
function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest('button, a, input, textarea, [role="button"], [data-no-flip="true"]')
  );
}

/**
 * 视频封面 3D 卡片翻转放大预览层
 * 展开后显示高清封面，点击卡片可 3D 翻转查看背面影片详情（基于封面提取主题色与单页/完整封面自适应排版），
 * 关闭时平滑缩小（若处于背面则同步翻回封面）精准落回原网格位置。
 */
export const CoverFlipPreview: React.FC<CoverFlipPreviewProps> = ({
  source,
  video,
  onClosed,
  onPlayVideo,
  onEditVideo,
  onRevealVideo,
  isSuspended = false,
}) => {
  const { t } = useTranslation();
  const showSinglePageCover = useSettingsStore((state) => state.showSinglePageCover);
  const coverAspectRatio = useSettingsStore((state) => state.coverAspectRatio);
  const blurCovers = useSettingsStore((state) => state.blurCovers);
  const ratioMetrics = useMemo(() => getCoverRatioMetrics(coverAspectRatio), [coverAspectRatio]);
  const isDark = useIsDarkTheme();
  const isDesktopFullscreen = useDesktopFullscreen();
  const topInset = isTauri() && !isDesktopFullscreen ? TAURI_TITLEBAR_HEIGHT : 0;

  const [phase, setPhase] = useState<PreviewPhase>('opening');
  const [side, setSide] = useState<CardSide>('front');
  const [closingMode, setClosingMode] = useState<ClosingMode>('cover');
  const [isReducedMotion, setIsReducedMotion] = useState<boolean>(false);
  const [fallbackImageUrl, setFallbackImageUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [cardSize, setCardSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [colorProfile, setColorProfile] = useState<CoverColorProfile | null>(null);

  const overlayRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const frontImgRef = useRef<HTMLImageElement>(null);
  const frontShadeRef = useRef<HTMLDivElement>(null);
  const frontSheenRef = useRef<HTMLDivElement>(null);
  const backShadeRef = useRef<HTMLDivElement>(null);
  const backSheenRef = useRef<HTMLDivElement>(null);
  const frontControlsRef = useRef<HTMLDivElement>(null);
  const frontCloseBtnRef = useRef<HTMLButtonElement>(null);
  const backCloseBtnRef = useRef<HTMLButtonElement>(null);

  const rafIdRef = useRef<number | null>(null);
  const openProgressRef = useRef<number>(0);
  const flipAngleRef = useRef<number>(0);
  const phaseRef = useRef<PreviewPhase>('opening');
  const sideRef = useRef<CardSide>('front');
  const closingModeRef = useRef<ClosingMode>('cover');
  const fromRectRef = useRef<RectBox>({ left: 0, top: 0, width: 0, height: 0 });
  const toRectRef = useRef<RectBox>({ left: 0, top: 0, width: 0, height: 0 });
  const fromRadiusRef = useRef<number>(8);
  const pressedOutsideRef = useRef<boolean>(false);
  const cardPointerDownRef = useRef<{ x: number; y: number; ignored: boolean } | null>(null);
  const reducedMotionRef = useRef<boolean>(false);
  const topInsetRef = useRef<number>(topInset);
  const showSinglePageCoverRef = useRef<boolean>(showSinglePageCover);
  const coverAspectRatioRef = useRef<CoverAspectRatio>(coverAspectRatio);
  const isSuspendedRef = useRef<boolean>(isSuspended);
  const onClosedRef = useRef(onClosed);

  useEffect(() => {
    onClosedRef.current = onClosed;
  }, [onClosed]);

  useEffect(() => {
    topInsetRef.current = topInset;
  }, [topInset]);

  useEffect(() => {
    showSinglePageCoverRef.current = showSinglePageCover;
  }, [showSinglePageCover]);

  useEffect(() => {
    coverAspectRatioRef.current = coverAspectRatio;
  }, [coverAspectRatio]);

  useEffect(() => {
    isSuspendedRef.current = isSuspended;
  }, [isSuspended]);

  const activeVideo = video ?? source?.video ?? null;

  // 若调用方未传入已解码的 Object URL，则由组件兜底管理生命周期
  useEffect(() => {
    if (!source || source.initialImageUrl || !source.video.thumbnail) {
      setFallbackImageUrl(null);
      return;
    }

    const url = URL.createObjectURL(source.video.thumbnail);
    setFallbackImageUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [source]);

  const coverUrl = source?.initialImageUrl || fallbackImageUrl;
  const effectiveNaturalWidth = naturalSize.width || source?.naturalWidth || 0;
  const effectiveNaturalHeight = naturalSize.height || source?.naturalHeight || 0;
  const isSpreadCover =
    effectiveNaturalWidth > 0 &&
    effectiveNaturalHeight > 0 &&
    effectiveNaturalWidth / effectiveNaturalHeight > ratioMetrics.spreadAspectThreshold;
  // 开启单页封面且为宽幅展开封套时，放大卡片同样保持单页正面展示
  const isSinglePageDisplay = Boolean(
    showSinglePageCover &&
    (source?.isFrontCoverCropped || (Boolean(activeVideo?.hasCover) && isSpreadCover))
  );

  // 从已解码封面图提取主题色画像，宽幅封套始终优先采样右半正面封面
  const extractProfileFromImage = useCallback(
    (img: HTMLImageElement | null) => {
      if (!img || !img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) return;
      const profile = extractCoverColorProfile(img, 'front-right', coverAspectRatio);
      setColorProfile(profile);
    },
    [coverAspectRatio]
  );

  // 封面地址或单页模式变化时同步提取封面主题色（命中已缓存图像时立即生效）
  useEffect(() => {
    if (!source || !coverUrl) {
      setColorProfile(null);
      return;
    }
    extractProfileFromImage(frontImgRef.current);
  }, [coverUrl, extractProfileFromImage, source]);

  const cardBackPalette = useMemo(
    () => createCoverCardBackPalette(colorProfile, isDark),
    [colorProfile, isDark]
  );

  // 同步记录卡片目标尺寸供背面排版切换（尺寸未变时跳过重渲染）
  const syncCardSize = useCallback((rect: RectBox) => {
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    setCardSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
  }, []);

  // 取消当前进行中的帧动画
  const cancelAnimation = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }, []);

  /**
   * 将展开进度 p ∈ [0, 1] 与翻转角 angle ∈ [-180, 0] 直接映射至各视觉层样式，避免逐帧 React 重渲染
   * @param p 展开归一化进度（0 = 原位缩略图，1 = 居中放大态）
   * @param angle 绕 Y 轴翻转角度（0 = 0° 正面，-180 = 180° 背面）
   * @param isReduced 是否处于减少动态效果模式
   * @param isDualCover 是否处于原版封面展开/收合双面过渡态（180° 面为高清封面与关闭按钮）
   */
  const applyVisualFrame = useCallback(
    (p: number, angle: number, isReduced: boolean, isDualCover = false) => {
      const cardEl = cardRef.current;
      const backdropEl = backdropRef.current;
      const frontShadeEl = frontShadeRef.current;
      const frontSheenEl = frontSheenRef.current;
      const backShadeEl = backShadeRef.current;
      const backSheenEl = backSheenRef.current;
      const frontControlsEl = frontControlsRef.current;

      if (backdropEl) {
        backdropEl.style.opacity = `${clamp(p, 0, 1)}`;
      }

      if (!cardEl) return;

      const from = fromRectRef.current;
      const to = toRectRef.current;

      if (isReduced) {
        cardEl.style.left = `${to.left}px`;
        cardEl.style.top = `${to.top}px`;
        cardEl.style.width = `${to.width}px`;
        cardEl.style.height = `${to.height}px`;
        cardEl.style.setProperty(
          '--cover-blur',
          `${computeProportionalBlurPx(to.width, to.height, from).toFixed(2)}px`
        );
        cardEl.style.borderRadius = `${TARGET_BORDER_RADIUS}px`;
        cardEl.style.opacity = `${clamp(p, 0, 1)}`;
        cardEl.style.transform = 'none';
        cardEl.style.boxShadow =
          '0 24px 60px -12px rgba(0, 0, 0, 0.36), 0 8px 24px -6px rgba(0, 0, 0, 0.2)';
        if (frontControlsEl) {
          frontControlsEl.style.opacity = `${clamp(p, 0, 1)}`;
          frontControlsEl.style.transform = 'scale(1)';
        }
        return;
      }

      const clampedP = clamp(p, 0, 1);
      const flipProgress = clamp(Math.abs(angle) / 180, 0, 1);
      const openArc = Math.sin(Math.PI * clampedP);
      const flipArc = Math.sin(Math.PI * flipProgress);
      const liftArc = isDualCover ? openArc : Math.max(openArc, flipArc);

      const fromCx = from.left + from.width * 0.5;
      const fromCy = from.top + from.height * 0.5;
      const toCx = to.left + to.width * 0.5;
      const toCy = to.top + to.height * 0.5;

      const width = lerp(from.width, to.width, clampedP);
      const height = lerp(from.height, to.height, clampedP);
      const cx = lerp(fromCx, toCx, clampedP);
      const cy = lerp(fromCy, toCy, clampedP);
      const radius = lerp(fromRadiusRef.current, TARGET_BORDER_RADIUS, clampedP);

      const rotateX = isDualCover ? openArc * 4.5 : openArc * 3.5 + flipArc * 3.5;
      const translateZ = isDualCover ? openArc * 48 : openArc * 36 + flipArc * 64;

      cardEl.style.left = `${cx - width * 0.5}px`;
      cardEl.style.top = `${cy - height * 0.5}px`;
      cardEl.style.width = `${width}px`;
      cardEl.style.height = `${height}px`;
      cardEl.style.setProperty(
        '--cover-blur',
        `${computeProportionalBlurPx(width, height, from).toFixed(2)}px`
      );
      cardEl.style.borderRadius = `${radius}px`;
      cardEl.style.opacity = '1';
      cardEl.style.transform = `perspective(1600px) translate3d(0, 0, ${translateZ.toFixed(2)}px) rotateX(${rotateX.toFixed(2)}deg) rotateY(${angle.toFixed(2)}deg)`;

      const shadowAlpha = lerp(0.08, 0.34, clampedP) + liftArc * (isDualCover ? 0.1 : 0.12);
      const shadowBlur = lerp(12, 56, clampedP) + liftArc * (isDualCover ? 16 : 18);
      const shadowY = lerp(4, 22, clampedP) + liftArc * (isDualCover ? 10 : 12);
      cardEl.style.boxShadow = `0 ${shadowY.toFixed(1)}px ${shadowBlur.toFixed(1)}px -8px rgba(0, 0, 0, ${shadowAlpha.toFixed(3)})`;

      // 0° 面转离光源时逐渐微暗，翻回正前时伴随柔和扫光
      if (frontShadeEl) {
        const shade = flipProgress < 0.5 ? (flipProgress / 0.5) * 0.28 : 0.28;
        frontShadeEl.style.opacity = `${shade.toFixed(3)}`;
      }
      if (frontSheenEl) {
        const sheenProgress = clamp((0.5 - flipProgress) / 0.5, 0, 1);
        const sheenOpacity = flipProgress < 0.5 ? Math.sin(Math.PI * sheenProgress) * 0.26 : 0;
        const sheenShift = -110 + sheenProgress * 220;
        frontSheenEl.style.opacity = `${sheenOpacity.toFixed(3)}`;
        frontSheenEl.style.transform = `translate3d(${sheenShift.toFixed(1)}%, 0, 0) skewX(-18deg)`;
      }

      // 180° 面转入视口时由暗渐明并伴随柔和扫光
      if (backShadeEl) {
        const shade = flipProgress > 0.5 ? ((1 - flipProgress) / 0.5) * 0.24 : 0.24;
        backShadeEl.style.opacity = `${shade.toFixed(3)}`;
      }
      if (backSheenEl) {
        const sheenProgress = clamp((flipProgress - 0.5) / 0.5, 0, 1);
        const sheenOpacity = Math.sin(Math.PI * sheenProgress) * (isDualCover ? 0.32 : 0.28);
        const sheenShift = -110 + sheenProgress * 220;
        backSheenEl.style.opacity = `${sheenOpacity.toFixed(3)}`;
        backSheenEl.style.transform = `translate3d(${sheenShift.toFixed(1)}%, 0, 0) skewX(-18deg)`;
      }

      // 封面关闭按钮仅在接近完全展开并朝向视口时柔和浮现
      if (frontControlsEl) {
        const btnAlpha = isDualCover
          ? clamp((clampedP - 0.76) / 0.24, 0, 1)
          : clamp((clampedP - 0.74) / 0.26, 0, 1) * clamp(1 - flipProgress / 0.22, 0, 1);
        frontControlsEl.style.opacity = `${btnAlpha.toFixed(3)}`;
        frontControlsEl.style.transform = `scale(${(0.84 + 0.16 * btnAlpha).toFixed(3)})`;
      }
    },
    []
  );

  // 将已完全展开/翻转定态的卡片切换至 2D 平铺定态，消除 WebView/Chromium 下 3D 变换残留模糊
  const applySettledFrame = useCallback(() => {
    const cardEl = cardRef.current;
    const backdropEl = backdropRef.current;
    const frontControlsEl = frontControlsRef.current;
    const to = toRectRef.current;

    if (backdropEl) {
      backdropEl.style.opacity = '1';
    }
    if (cardEl) {
      cardEl.style.left = `${to.left}px`;
      cardEl.style.top = `${to.top}px`;
      cardEl.style.width = `${to.width}px`;
      cardEl.style.height = `${to.height}px`;
      cardEl.style.setProperty(
        '--cover-blur',
        `${computeProportionalBlurPx(to.width, to.height, fromRectRef.current).toFixed(2)}px`
      );
      cardEl.style.borderRadius = `${TARGET_BORDER_RADIUS}px`;
      cardEl.style.opacity = '1';
      cardEl.style.transform = 'none';
      cardEl.style.boxShadow =
        '0 24px 60px -12px rgba(0, 0, 0, 0.36), 0 8px 24px -6px rgba(0, 0, 0, 0.2)';
    }
    if (frontControlsEl) {
      frontControlsEl.style.opacity = '1';
      frontControlsEl.style.transform = 'scale(1)';
    }
  }, []);

  // 关闭动画结束后恢复触发按钮焦点并通知父组件释放留白占位
  const finishClose = useCallback(() => {
    cancelAnimation();
    const trigger = source?.triggerEl;
    onClosedRef.current();
    if (trigger && trigger.isConnected) {
      requestAnimationFrame(() => {
        trigger.focus({ preventScroll: true });
      });
    }
  }, [cancelAnimation, source]);

  // 触发正反面 3D 翻转（支持展开态及翻转中途无缝反向衔接）
  const toggleFlip = useCallback(() => {
    if (!source || isSuspendedRef.current) return;
    if (phaseRef.current === 'closing' || phaseRef.current === 'opening') return;

    const targetSide: CardSide = sideRef.current === 'front' ? 'back' : 'front';
    const targetAngle = targetSide === 'back' ? -180 : 0;
    const isReduced = prefersReducedMotion();
    reducedMotionRef.current = isReduced;
    setIsReducedMotion(isReduced);

    cancelAnimation();
    sideRef.current = targetSide;
    setSide(targetSide);

    if (isReduced) {
      flipAngleRef.current = targetAngle;
      phaseRef.current = 'open';
      setPhase('open');
      return;
    }

    const startAngle = flipAngleRef.current;
    const angleDelta = Math.abs(targetAngle - startAngle);
    const duration = Math.max(240, Math.round(FLIP_DURATION_MS * (angleDelta / 180)));

    phaseRef.current = 'flipping';
    setPhase('flipping');

    const runFlip = () => {
      const startTime = performance.now();

      const step = (now: number) => {
        if (phaseRef.current !== 'flipping') return;
        const elapsed = Math.max(0, now - startTime);
        const t = clamp(elapsed / duration, 0, 1);
        const eased = easeCardFlip(t);
        const currentAngle = lerp(startAngle, targetAngle, eased);
        flipAngleRef.current = currentAngle;
        applyVisualFrame(1, currentAngle, false);

        if (t < 1) {
          rafIdRef.current = requestAnimationFrame(step);
        } else {
          rafIdRef.current = null;
          flipAngleRef.current = targetAngle;
          phaseRef.current = 'open';
          setPhase('open');
        }
      };

      step(performance.now());
    };

    // 等双面 3D DOM 挂载后的下一帧推进动画，避免首帧闪烁
    rafIdRef.current = requestAnimationFrame(runFlip);
  }, [applyVisualFrame, cancelAnimation, source]);

  // 触发翻转缩小返回原位置动画（正面关闭还原原版 180° 翻转回落，背面关闭边翻回封面边落回原格）
  const requestClose = useCallback(() => {
    if (!source || phaseRef.current === 'closing') return;

    const prevPhase = phaseRef.current;
    const isDualCoverClose =
      prevPhase === 'opening' || (prevPhase === 'open' && sideRef.current === 'front');
    const nextClosingMode: ClosingMode = isDualCoverClose ? 'cover' : 'info';

    cancelAnimation();
    const startP = clamp(openProgressRef.current, 0.01, 1);
    const startAngle = isDualCoverClose
      ? prevPhase === 'opening'
        ? flipAngleRef.current
        : -180
      : flipAngleRef.current;

    flipAngleRef.current = startAngle;
    closingModeRef.current = nextClosingMode;
    phaseRef.current = 'closing';
    setClosingMode(nextClosingMode);
    setPhase('closing');

    const isReduced = prefersReducedMotion();
    reducedMotionRef.current = isReduced;
    setIsReducedMotion(isReduced);

    // 实时重测源卡片当前矩形，确保窗口缩放后仍精准落回原格
    const liveEl = source.sourceEl;
    const liveRect = liveEl.isConnected ? liveEl.getBoundingClientRect() : null;
    const hasValidLiveSource = Boolean(
      liveRect && liveRect.width > 0 && liveRect.height > 0 && !isReduced
    );

    if (hasValidLiveSource && liveRect) {
      fromRectRef.current = toRectBox(liveRect);
    }

    const runReverse = () => {
      if (!hasValidLiveSource && !isReduced) {
        const startTime = performance.now();
        const stepFade = (now: number) => {
          const t = clamp((now - startTime) / FALLBACK_FADE_DURATION_MS, 0, 1);
          const eased = easeCardFlip(t);
          const alpha = 1 - eased;
          if (backdropRef.current) {
            backdropRef.current.style.opacity = `${alpha.toFixed(3)}`;
          }
          if (cardRef.current) {
            cardRef.current.style.opacity = `${alpha.toFixed(3)}`;
            cardElTransformScale(cardRef.current, 1 - eased * 0.06);
          }
          if (t < 1) {
            rafIdRef.current = requestAnimationFrame(stepFade);
          } else {
            finishClose();
          }
        };
        rafIdRef.current = requestAnimationFrame(stepFade);
        return;
      }

      const duration = isReduced
        ? REDUCED_MOTION_DURATION_MS
        : Math.max(220, Math.round(CLOSE_DURATION_MS * startP));

      const startTime = performance.now();

      const step = (now: number) => {
        const elapsed = Math.max(0, now - startTime);
        const t = clamp(elapsed / duration, 0, 1);
        const eased = easeCardFlip(t);
        const currentP = startP * (1 - eased);
        const currentAngle = startAngle * (1 - eased);
        openProgressRef.current = currentP;
        flipAngleRef.current = currentAngle;
        applyVisualFrame(currentP, currentAngle, isReduced, isDualCoverClose);

        if (t < 1) {
          rafIdRef.current = requestAnimationFrame(step);
        } else {
          openProgressRef.current = 0;
          flipAngleRef.current = 0;
          finishClose();
        }
      };

      step(performance.now());
    };

    // 在双面结构挂载后的下一帧即刻推进收合动画
    rafIdRef.current = requestAnimationFrame(runReverse);
  }, [applyVisualFrame, cancelAnimation, finishClose, source]);

  // 打开预览时在首帧绘制前定位至源卡片矩形并启动原版 3D 180° 翻转放大动画（落定正面封面）
  useLayoutEffect(() => {
    if (!source) return;

    cancelAnimation();
    phaseRef.current = 'opening';
    sideRef.current = 'front';
    closingModeRef.current = 'cover';
    setPhase('opening');
    setSide('front');
    setClosingMode('cover');
    setColorProfile(null);
    setNaturalSize({
      width: source.naturalWidth,
      height: source.naturalHeight,
    });

    const isReduced = prefersReducedMotion();
    reducedMotionRef.current = isReduced;
    setIsReducedMotion(isReduced);

    const initialRatio = coverAspectRatioRef.current;
    const initialMetrics = getCoverRatioMetrics(initialRatio);
    const initialIsSpread =
      source.naturalWidth > 0 &&
      source.naturalHeight > 0 &&
      source.naturalWidth / source.naturalHeight > initialMetrics.spreadAspectThreshold;
    const initialSinglePage =
      showSinglePageCoverRef.current &&
      (source.isFrontCoverCropped || (Boolean(source.video.hasCover) && initialIsSpread));

    fromRectRef.current = toRectBox(source.initialRect);
    fromRadiusRef.current = source.initialBorderRadius || 8;
    const targetRect = computeTargetRect(
      window.innerWidth,
      window.innerHeight,
      topInsetRef.current,
      source.naturalWidth,
      source.naturalHeight,
      Boolean(source.initialImageUrl || source.video.thumbnail),
      initialSinglePage,
      initialRatio
    );
    toRectRef.current = targetRect;
    syncCardSize(targetRect);

    openProgressRef.current = 0;
    flipAngleRef.current = 0;
    applyVisualFrame(0, 0, isReduced, true);

    const duration = isReduced ? REDUCED_MOTION_DURATION_MS : OPEN_DURATION_MS;
    const startTime = performance.now();

    const step = (now: number) => {
      if (phaseRef.current !== 'opening') return;
      const elapsed = Math.max(0, now - startTime);
      const t = clamp(elapsed / duration, 0, 1);
      const p = isReduced ? t : easeCardFlip(t);
      const angle = isReduced ? 0 : -180 * p;
      openProgressRef.current = p;
      flipAngleRef.current = angle;
      applyVisualFrame(p, angle, isReduced, true);

      if (t < 1) {
        rafIdRef.current = requestAnimationFrame(step);
      } else {
        rafIdRef.current = null;
        openProgressRef.current = 1;
        flipAngleRef.current = 0;
        phaseRef.current = 'open';
        setPhase('open');
      }
    };

    rafIdRef.current = requestAnimationFrame(step);

    return () => {
      cancelAnimation();
    };
  }, [applyVisualFrame, cancelAnimation, source, syncCardSize]);

  // 切换至完全展开/翻转定态后，在绘制前切换为无 3D 模糊的平铺展示并同步焦点；切换回 3D 态时同帧对齐角度防跳变
  useLayoutEffect(() => {
    if (!source) return;

    if (phase === 'open') {
      applySettledFrame();
      if (!isSuspendedRef.current) {
        const focusTarget =
          sideRef.current === 'back' ? backCloseBtnRef.current : frontCloseBtnRef.current;
        focusTarget?.focus({ preventScroll: true });
      }
    } else if ((phase === 'flipping' || phase === 'closing') && !reducedMotionRef.current) {
      const isDualCover = phase === 'closing' && closingModeRef.current === 'cover';
      applyVisualFrame(openProgressRef.current, flipAngleRef.current, false, isDualCover);
    }
  }, [applySettledFrame, applyVisualFrame, closingMode, phase, side, source]);

  // 若封面自然尺寸、自定义封面比例或单页展示状态在打开后更新，实时修正居中目标矩形
  useEffect(() => {
    if (!source) return;

    const targetRect = computeTargetRect(
      window.innerWidth,
      window.innerHeight,
      topInset,
      effectiveNaturalWidth,
      effectiveNaturalHeight,
      Boolean(coverUrl),
      isSinglePageDisplay,
      coverAspectRatio
    );
    toRectRef.current = targetRect;
    syncCardSize(targetRect);

    if (phaseRef.current === 'open') {
      applySettledFrame();
    }
  }, [
    applySettledFrame,
    coverAspectRatio,
    coverUrl,
    effectiveNaturalHeight,
    effectiveNaturalWidth,
    isSinglePageDisplay,
    source,
    syncCardSize,
    topInset,
  ]);

  // 监听窗口尺寸变化，展开态下保持卡片自适应居中与排版同步
  useEffect(() => {
    if (!source) return;

    const handleResize = () => {
      const targetRect = computeTargetRect(
        window.innerWidth,
        window.innerHeight,
        topInset,
        effectiveNaturalWidth,
        effectiveNaturalHeight,
        Boolean(coverUrl),
        isSinglePageDisplay,
        coverAspectRatio
      );
      toRectRef.current = targetRect;
      syncCardSize(targetRect);
      if (phaseRef.current === 'open') {
        applySettledFrame();
      }
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [
    applySettledFrame,
    coverAspectRatio,
    coverUrl,
    effectiveNaturalHeight,
    effectiveNaturalWidth,
    isSinglePageDisplay,
    source,
    syncCardSize,
    topInset,
  ]);

  // 监听 Esc 键关闭预览，并在允许背面详情区内部滚动的同时阻止底层网格滚动错位
  useEffect(() => {
    if (!source) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isSuspendedRef.current) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        requestClose();
      }
    };

    const overlayEl = overlayRef.current;

    // 仅放行卡片背面可滚动区域内部的有效滚动，其余区域及边界穿透均阻止底层页面滚动
    const handleWheel = (e: WheelEvent) => {
      if (isSuspendedRef.current) return;
      const scrollable = (e.target as Element | null)?.closest<HTMLElement>(
        '[data-card-scrollable="true"]'
      );
      if (!scrollable || scrollable.scrollHeight <= scrollable.clientHeight + 1) {
        e.preventDefault();
        return;
      }
      const atTop = scrollable.scrollTop <= 0 && e.deltaY < 0;
      const atBottom =
        scrollable.scrollTop + scrollable.clientHeight >= scrollable.scrollHeight - 1 &&
        e.deltaY > 0;
      if (atTop || atBottom) {
        e.preventDefault();
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (isSuspendedRef.current) return;
      const scrollable = (e.target as Element | null)?.closest<HTMLElement>(
        '[data-card-scrollable="true"]'
      );
      if (!scrollable || scrollable.scrollHeight <= scrollable.clientHeight + 1) {
        e.preventDefault();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    overlayEl?.addEventListener('wheel', handleWheel, { passive: false });
    overlayEl?.addEventListener('touchmove', handleTouchMove, { passive: false });

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      overlayEl?.removeEventListener('wheel', handleWheel);
      overlayEl?.removeEventListener('touchmove', handleTouchMove);
    };
  }, [requestClose, source]);

  if (!source || !activeVideo) return null;

  const isSettled = phase === 'open';
  const showFlatCard = isSettled || isReducedMotion;
  const isCompactCard = cardSize.width > 0 && (cardSize.width < 420 || cardSize.height < 380);
  const isDualCoverTransition =
    !showFlatCard && (phase === 'opening' || (phase === 'closing' && closingMode === 'cover'));
  const showFrontFace = !showFlatCard || side === 'front';
  const showBackFace = !showFlatCard || side === 'back';

  // 判断指针事件是否落在卡片外部（用于可靠的点击背景关闭）
  const isOutsideCard = (e: React.PointerEvent<HTMLDivElement>): boolean => {
    const cardEl = cardRef.current;
    if (!cardEl) return true;
    return !cardEl.contains(e.target as Node);
  };

  // 处理卡片内部指针按下（记录起点并过滤按钮/链接等交互控件）
  const handleCardPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || isSuspended) {
      cardPointerDownRef.current = null;
      return;
    }
    cardPointerDownRef.current = {
      x: e.clientX,
      y: e.clientY,
      ignored: isInteractiveTarget(e.target),
    };
  };

  // 处理卡片内部指针抬起（轻点非交互空白区且未框选文本时翻转卡片）
  const handleCardPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const down = cardPointerDownRef.current;
    cardPointerDownRef.current = null;
    if (!down || down.ignored || isSuspended) return;
    if (isInteractiveTarget(e.target)) return;

    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    if (moved > CLICK_DRAG_THRESHOLD_PX) return;

    const selectedText = window.getSelection?.()?.toString().trim();
    if (selectedText) return;

    toggleFlip();
  };

  return createPortal(
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-label={activeVideo.name || t('videos.viewCover')}
      onPointerDown={(e) => {
        if (isSuspended) {
          pressedOutsideRef.current = false;
          return;
        }
        pressedOutsideRef.current = isOutsideCard(e);
      }}
      onPointerUp={(e) => {
        if (isSuspended) {
          pressedOutsideRef.current = false;
          return;
        }
        // 需按下与松开均位于背景遮罩上才关闭，避免拖拽误触
        if (pressedOutsideRef.current && isOutsideCard(e)) {
          requestClose();
        }
        pressedOutsideRef.current = false;
      }}
      className={cn('fixed inset-0 select-none overscroll-contain', isSuspended ? 'z-40' : 'z-100')}
    >
      {/* 柔和磨砂背景遮罩（随展开进度同步淡入淡出） */}
      <div
        ref={backdropRef}
        data-vt-backdrop="true"
        aria-hidden="true"
        className="absolute inset-0 bg-black/55 dark:bg-black/65 backdrop-blur-md"
        style={{ opacity: 0 }}
      />

      {/* 3D 翻转放大卡片主体 */}
      <div
        ref={cardRef}
        onPointerDown={handleCardPointerDown}
        onPointerUp={handleCardPointerUp}
        className="fixed will-change-transform"
        style={{
          transformStyle: showFlatCard ? 'flat' : 'preserve-3d',
          borderRadius: `${source.initialBorderRadius || 8}px`,
          colorScheme: isDark ? 'dark' : 'light',
        }}
      >
        {isDualCoverTransition ? (
          <>
            {/* 原版展开/收合过渡 0° 面：与网格缩略图一致，用于无缝起飞与精准归位 */}
            <div
              aria-hidden="true"
              className={cn(
                'absolute inset-0 overflow-hidden flex items-center justify-center',
                coverUrl ? 'bg-transparent' : 'bg-surface'
              )}
              style={{
                borderRadius: 'inherit',
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                transform: 'rotateY(0deg) translateZ(0.5px)',
              }}
            >
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt=""
                  draggable={false}
                  style={blurCovers ? { filter: 'blur(var(--cover-blur, 16px))' } : undefined}
                  className={cn(
                    'h-full w-full object-cover',
                    source.isFrontCoverCropped ? 'object-right' : 'object-center',
                    blurCovers && 'scale-120'
                  )}
                />
              ) : (
                <div className="text-foreground-muted flex flex-col items-center justify-center gap-1">
                  <Icon icon="lucide:film" className="h-8 w-8 opacity-40" />
                </div>
              )}
              <div
                ref={frontShadeRef}
                className="pointer-events-none absolute inset-0 bg-black"
                style={{ opacity: 0 }}
              />
            </div>

            {/* 原版展开/收合过渡 180° 面：高清放大封面展示面（同步提取主题色并伴随扫光入场） */}
            <div
              className={cn(
                'absolute inset-0 overflow-hidden flex items-center justify-center',
                coverUrl ? 'bg-transparent' : 'bg-surface'
              )}
              style={{
                borderRadius: 'inherit',
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                transform: 'rotateY(180deg) translateZ(0.5px)',
              }}
            >
              {coverUrl ? (
                <img
                  ref={frontImgRef}
                  src={coverUrl}
                  alt={activeVideo.name || t('videos.viewCover')}
                  draggable={false}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (
                      img.naturalWidth &&
                      img.naturalHeight &&
                      (img.naturalWidth !== naturalSize.width ||
                        img.naturalHeight !== naturalSize.height)
                    ) {
                      setNaturalSize({
                        width: img.naturalWidth,
                        height: img.naturalHeight,
                      });
                    }
                    extractProfileFromImage(img);
                  }}
                  style={blurCovers ? { filter: 'blur(var(--cover-blur, 16px))' } : undefined}
                  className={cn(
                    'h-full w-full object-cover select-none',
                    isSinglePageDisplay ? 'object-right' : 'object-center',
                    blurCovers && 'scale-120'
                  )}
                />
              ) : (
                <div className="flex flex-col items-center justify-center text-foreground-muted gap-2 p-8">
                  <Icon icon="lucide:image-off" className="size-10" aria-hidden="true" />
                  <span className="text-xs">{t('videos.noCover')}</span>
                </div>
              )}

              <div
                ref={backShadeRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-black"
                style={{ opacity: 0.24 }}
              />
              <div
                ref={backSheenRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 -left-1/3 w-2/3 bg-linear-to-r from-transparent via-white/35 to-transparent"
                style={{ opacity: 0 }}
              />

              <div
                ref={frontControlsRef}
                data-no-flip="true"
                className={cn(
                  'absolute z-10 flex items-center gap-1.5',
                  isCompactCard ? 'top-2 right-2' : 'top-2.5 right-2.5'
                )}
                style={{ opacity: 0 }}
              >
                <button
                  ref={frontCloseBtnRef}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    requestClose();
                  }}
                  aria-label={t('common.close')}
                  title={t('common.close')}
                  className={cn(
                    'rounded-full bg-surface/65 hover:bg-surface/90 active:scale-95 text-foreground backdrop-blur-md shadow-subtle flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-accent',
                    isCompactCard ? 'size-6.5' : 'size-8'
                  )}
                >
                  <Icon
                    icon="lucide:x"
                    className={isCompactCard ? 'size-3.5' : 'size-4'}
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            {/* 卡片正面：高清封面展示面（放大后默认显示封面，点击卡片翻转至背面影片信息） */}
            {showFrontFace && (
              <div
                className={cn(
                  'absolute inset-0 overflow-hidden flex items-center justify-center cursor-pointer',
                  coverUrl ? 'bg-transparent' : 'bg-surface'
                )}
                style={{
                  borderRadius: 'inherit',
                  backfaceVisibility: showFlatCard ? 'visible' : 'hidden',
                  WebkitBackfaceVisibility: showFlatCard ? 'visible' : 'hidden',
                  transform: showFlatCard ? 'none' : 'rotateY(0deg) translateZ(0.5px)',
                }}
              >
                {coverUrl ? (
                  <img
                    ref={frontImgRef}
                    src={coverUrl}
                    alt={activeVideo.name || t('videos.viewCover')}
                    draggable={false}
                    onLoad={(e) => {
                      const img = e.currentTarget;
                      if (
                        img.naturalWidth &&
                        img.naturalHeight &&
                        (img.naturalWidth !== naturalSize.width ||
                          img.naturalHeight !== naturalSize.height)
                      ) {
                        setNaturalSize({
                          width: img.naturalWidth,
                          height: img.naturalHeight,
                        });
                      }
                      extractProfileFromImage(img);
                    }}
                    style={blurCovers ? { filter: 'blur(var(--cover-blur, 16px))' } : undefined}
                    className={cn(
                      'h-full w-full object-cover select-none',
                      phase === 'closing'
                        ? source.isFrontCoverCropped
                          ? 'object-right'
                          : 'object-center'
                        : isSinglePageDisplay
                          ? 'object-right'
                          : 'object-center',
                      blurCovers && 'scale-120'
                    )}
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center text-foreground-muted gap-2 p-8">
                    <Icon icon="lucide:image-off" className="size-10" aria-hidden="true" />
                    <span className="text-xs">{t('videos.noCover')}</span>
                  </div>
                )}

                {/* 正面翻转阴影与扫光层（仅动画期间渲染） */}
                {!showFlatCard && (
                  <>
                    <div
                      ref={frontShadeRef}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-black"
                      style={{ opacity: 0 }}
                    />
                    <div
                      ref={frontSheenRef}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 -left-1/3 w-2/3 bg-linear-to-r from-transparent via-white/30 to-transparent"
                      style={{ opacity: 0 }}
                    />
                  </>
                )}

                {/* 正面右上角关闭按钮 */}
                <div
                  ref={frontControlsRef}
                  data-no-flip="true"
                  className={cn(
                    'absolute z-10 flex items-center gap-1.5',
                    isCompactCard ? 'top-2 right-2' : 'top-2.5 right-2.5'
                  )}
                  style={{ opacity: showFlatCard ? 1 : 0 }}
                >
                  <button
                    ref={frontCloseBtnRef}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      requestClose();
                    }}
                    aria-label={t('common.close')}
                    title={t('common.close')}
                    className={cn(
                      'rounded-full bg-surface/65 hover:bg-surface/90 active:scale-95 text-foreground backdrop-blur-md shadow-subtle flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-accent',
                      isCompactCard ? 'size-6.5' : 'size-8'
                    )}
                  >
                    <Icon
                      icon="lucide:x"
                      className={isCompactCard ? 'size-3.5' : 'size-4'}
                      aria-hidden="true"
                    />
                  </button>
                </div>
              </div>
            )}

            {/* 卡片背面：基于封面提取主题色的影片信息卡片（完整封面左右排版，单页封面上下排版） */}
            {showBackFace && (
              <div
                className="absolute inset-0 overflow-hidden"
                style={{
                  borderRadius: 'inherit',
                  backfaceVisibility: showFlatCard ? 'visible' : 'hidden',
                  WebkitBackfaceVisibility: showFlatCard ? 'visible' : 'hidden',
                  transform: showFlatCard ? 'none' : 'rotateY(180deg) translateZ(0.5px)',
                }}
              >
                <CoverFlipCardBack
                  video={activeVideo}
                  coverUrl={coverUrl}
                  isSinglePageDisplay={isSinglePageDisplay}
                  cardSize={cardSize}
                  palette={cardBackPalette}
                  onFlipBack={toggleFlip}
                  onClose={requestClose}
                  onPlay={
                    onPlayVideo
                      ? (targetVideo) => onPlayVideo(targetVideo, cardRef.current)
                      : undefined
                  }
                  onEdit={onEditVideo}
                  onReveal={onRevealVideo}
                  closeBtnRef={backCloseBtnRef}
                  controlsVisible={showFlatCard}
                />

                {/* 背面转入时的阴影与扫光层（仅动画期间渲染） */}
                {!showFlatCard && (
                  <>
                    <div
                      ref={backShadeRef}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 z-30 bg-black"
                      style={{ opacity: 0.26 }}
                    />
                    <div
                      ref={backSheenRef}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 -left-1/3 z-30 w-2/3 bg-linear-to-r from-transparent via-white/30 to-transparent"
                      style={{ opacity: 0 }}
                    />
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>,
    document.body
  );
};

// 原地淡出兜底时设置缩放变换
function cardElTransformScale(el: HTMLElement, scale: number): void {
  el.style.transform = `scale(${scale.toFixed(4)})`;
}
