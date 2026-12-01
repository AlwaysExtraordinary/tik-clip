import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { Video } from '@/types/video';
import { isTauri } from '@/services/fileSystem/index';
import { useDesktopFullscreen } from '@/hooks/useFullscreen';
import { useSettingsStore } from '@/stores/settingsStore';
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
  /** 卡片翻转缩小回落完成后的回调 */
  onClosed: () => void;
}

interface RectBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

type PreviewPhase = 'opening' | 'open' | 'closing';

const OPEN_DURATION_MS = 720;
const CLOSE_DURATION_MS = 600;
const REDUCED_MOTION_DURATION_MS = 160;
const FALLBACK_FADE_DURATION_MS = 240;
const TARGET_BORDER_RADIUS = 16;
const TAURI_TITLEBAR_HEIGHT = 32;
const COVER_SPINE_WIDTH_RATIO = 41 / 800;
const SINGLE_PAGE_FALLBACK_RATIO = 379.5 / 540;
const SPREAD_ASPECT_THRESHOLD = 1.25;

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
 */
function computeTargetRect(
  viewportWidth: number,
  viewportHeight: number,
  topInset: number,
  naturalWidth: number,
  naturalHeight: number,
  hasImage: boolean,
  isSinglePageCropped: boolean
): RectBox {
  const usableHeight = Math.max(200, viewportHeight - topInset);
  const padX = Math.max(20, Math.min(56, viewportWidth * 0.05));
  const padY = Math.max(20, Math.min(48, usableHeight * 0.06));
  const maxWidth = Math.min(1040, Math.max(200, viewportWidth - padX * 2));
  const maxHeight = Math.min(820, Math.max(200, usableHeight - padY * 2));

  let width: number;
  let height: number;

  if (!hasImage) {
    width = Math.min(360, maxWidth);
    height = Math.min(260, maxHeight);
  } else if (naturalWidth > 0 && naturalHeight > 0) {
    // 单页封面模式下按右半正页实际像素宽高计算展示比例，与网格及 3D Coverflow 保持一致
    const displayNaturalW = isSinglePageCropped
      ? naturalWidth * ((1 - COVER_SPINE_WIDTH_RATIO) / 2)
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
    const fallbackRatio = isSinglePageCropped ? SINGLE_PAGE_FALLBACK_RATIO : 800 / 540;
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

/**
 * 视频封面 3D 卡片翻转放大预览层
 * 从原网格缩略图位置翻转放大至视口居中，放大期间原位置留白，关闭时翻转缩小精准落回原位置
 */
export const CoverFlipPreview: React.FC<CoverFlipPreviewProps> = ({ source, onClosed }) => {
  const { t } = useTranslation();
  const showSinglePageCover = useSettingsStore((state) => state.showSinglePageCover);
  const isDesktopFullscreen = useDesktopFullscreen();
  const topInset = isTauri() && !isDesktopFullscreen ? TAURI_TITLEBAR_HEIGHT : 0;

  const [phase, setPhase] = useState<PreviewPhase>('opening');
  const [isReducedMotion, setIsReducedMotion] = useState<boolean>(false);
  const [fallbackImageUrl, setFallbackImageUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  const overlayRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const frontShadeRef = useRef<HTMLDivElement>(null);
  const backShadeRef = useRef<HTMLDivElement>(null);
  const backSheenRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const rafIdRef = useRef<number | null>(null);
  const progressRef = useRef<number>(0);
  const phaseRef = useRef<PreviewPhase>('opening');
  const fromRectRef = useRef<RectBox>({ left: 0, top: 0, width: 0, height: 0 });
  const toRectRef = useRef<RectBox>({ left: 0, top: 0, width: 0, height: 0 });
  const fromRadiusRef = useRef<number>(8);
  const pressedOutsideRef = useRef<boolean>(false);
  const reducedMotionRef = useRef<boolean>(false);
  const topInsetRef = useRef<number>(topInset);
  const showSinglePageCoverRef = useRef<boolean>(showSinglePageCover);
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
    effectiveNaturalWidth / effectiveNaturalHeight > SPREAD_ASPECT_THRESHOLD;
  // 开启单页封面且为宽幅展开封套时，放大卡片同样保持单页正面展示
  const isSinglePageDisplay = Boolean(
    showSinglePageCover &&
    (source?.isFrontCoverCropped || (Boolean(source?.video.hasCover) && isSpreadCover))
  );

  // 取消当前进行中的翻转帧动画
  const cancelAnimation = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }, []);

  /**
   * 将归一化进度 p ∈ [0, 1] 直接映射至各视觉层样式，避免逐帧触发 React 重渲染
   * @param p 归一化进度（0 = 原位缩略图，1 = 居中放大态）
   * @param isReduced 是否处于减少动态效果模式
   */
  const applyVisualFrame = useCallback((p: number, isReduced: boolean) => {
    const cardEl = cardRef.current;
    const backdropEl = backdropRef.current;
    const frontShadeEl = frontShadeRef.current;
    const backShadeEl = backShadeRef.current;
    const backSheenEl = backSheenRef.current;
    const closeBtnEl = closeBtnRef.current;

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
      cardEl.style.borderRadius = `${TARGET_BORDER_RADIUS}px`;
      cardEl.style.opacity = `${clamp(p, 0, 1)}`;
      cardEl.style.transform = 'none';
      cardEl.style.boxShadow =
        '0 24px 60px -12px rgba(0, 0, 0, 0.36), 0 8px 24px -6px rgba(0, 0, 0, 0.2)';
      if (closeBtnEl) {
        closeBtnEl.style.opacity = `${clamp(p, 0, 1)}`;
        closeBtnEl.style.transform = 'scale(1)';
      }
      return;
    }

    const fromCx = from.left + from.width * 0.5;
    const fromCy = from.top + from.height * 0.5;
    const toCx = to.left + to.width * 0.5;
    const toCy = to.top + to.height * 0.5;

    const width = lerp(from.width, to.width, p);
    const height = lerp(from.height, to.height, p);
    const cx = lerp(fromCx, toCx, p);
    const cy = lerp(fromCy, toCy, p);
    const radius = lerp(fromRadiusRef.current, TARGET_BORDER_RADIUS, p);

    // 3D 翻转角度与中段轻微抬升弧线
    const arc = Math.sin(Math.PI * p);
    const rotateY = -180 * p;
    const rotateX = arc * 4.5;
    const translateZ = arc * 48;

    cardEl.style.left = `${cx - width * 0.5}px`;
    cardEl.style.top = `${cy - height * 0.5}px`;
    cardEl.style.width = `${width}px`;
    cardEl.style.height = `${height}px`;
    cardEl.style.borderRadius = `${radius}px`;
    cardEl.style.opacity = '1';
    cardEl.style.transform = `perspective(1600px) translate3d(0, 0, ${translateZ.toFixed(2)}px) rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg)`;

    const shadowAlpha = lerp(0.08, 0.34, p) + arc * 0.1;
    const shadowBlur = lerp(12, 56, p) + arc * 16;
    const shadowY = lerp(4, 22, p) + arc * 10;
    cardEl.style.boxShadow = `0 ${shadowY.toFixed(1)}px ${shadowBlur.toFixed(1)}px -8px rgba(0, 0, 0, ${shadowAlpha.toFixed(3)})`;

    // 正面转离光源时逐渐微暗，背面转向视口时由暗渐明并伴随柔和扫光
    if (frontShadeEl) {
      const shade = p < 0.5 ? (p / 0.5) * 0.28 : 0.28;
      frontShadeEl.style.opacity = `${shade.toFixed(3)}`;
    }
    if (backShadeEl) {
      const shade = p > 0.5 ? ((1 - p) / 0.5) * 0.24 : 0.24;
      backShadeEl.style.opacity = `${shade.toFixed(3)}`;
    }
    if (backSheenEl) {
      const sheenProgress = clamp((p - 0.5) / 0.5, 0, 1);
      const sheenOpacity = Math.sin(Math.PI * sheenProgress) * 0.32;
      const sheenShift = -110 + sheenProgress * 220;
      backSheenEl.style.opacity = `${sheenOpacity.toFixed(3)}`;
      backSheenEl.style.transform = `translate3d(${sheenShift.toFixed(1)}%, 0, 0) skewX(-18deg)`;
    }

    // 关闭按钮仅在接近完全展开态时柔和浮现，开始收合时立即隐去
    if (closeBtnEl) {
      const btnAlpha = clamp((p - 0.76) / 0.24, 0, 1);
      closeBtnEl.style.opacity = `${btnAlpha.toFixed(3)}`;
      closeBtnEl.style.transform = `scale(${(0.84 + 0.16 * btnAlpha).toFixed(3)})`;
    }
  }, []);

  // 将已完全展开的卡片切换至 2D 平铺定态，消除 WebView/Chromium 下 3D 变换残留的微弱模糊
  const applySettledFrame = useCallback(() => {
    const cardEl = cardRef.current;
    const backdropEl = backdropRef.current;
    const closeBtnEl = closeBtnRef.current;
    const to = toRectRef.current;

    if (backdropEl) {
      backdropEl.style.opacity = '1';
    }
    if (cardEl) {
      cardEl.style.left = `${to.left}px`;
      cardEl.style.top = `${to.top}px`;
      cardEl.style.width = `${to.width}px`;
      cardEl.style.height = `${to.height}px`;
      cardEl.style.borderRadius = `${TARGET_BORDER_RADIUS}px`;
      cardEl.style.opacity = '1';
      cardEl.style.transform = 'none';
      cardEl.style.boxShadow =
        '0 24px 60px -12px rgba(0, 0, 0, 0.36), 0 8px 24px -6px rgba(0, 0, 0, 0.2)';
    }
    if (closeBtnEl) {
      closeBtnEl.style.opacity = '1';
      closeBtnEl.style.transform = 'scale(1)';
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

  // 触发翻转缩小返回原位置动画（支持从展开态或半途打开态无缝衔接反向收合）
  const requestClose = useCallback(() => {
    if (!source || phaseRef.current === 'closing') return;

    cancelAnimation();
    phaseRef.current = 'closing';
    setPhase('closing');

    const startP = clamp(progressRef.current, 0.01, 1);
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
        progressRef.current = currentP;
        applyVisualFrame(currentP, isReduced);

        if (t < 1) {
          rafIdRef.current = requestAnimationFrame(step);
        } else {
          progressRef.current = 0;
          finishClose();
        }
      };

      step(performance.now());
    };

    // 在双面结构挂载后的下一帧即刻推进反向翻转动画
    rafIdRef.current = requestAnimationFrame(runReverse);
  }, [applyVisualFrame, cancelAnimation, finishClose, source]);

  // 打开预览时在首帧绘制前定位至源卡片矩形并启动 3D 翻转放大动画
  useLayoutEffect(() => {
    if (!source) return;

    cancelAnimation();
    phaseRef.current = 'opening';
    setPhase('opening');
    setNaturalSize({
      width: source.naturalWidth,
      height: source.naturalHeight,
    });

    const isReduced = prefersReducedMotion();
    reducedMotionRef.current = isReduced;
    setIsReducedMotion(isReduced);

    const initialIsSpread =
      source.naturalWidth > 0 &&
      source.naturalHeight > 0 &&
      source.naturalWidth / source.naturalHeight > SPREAD_ASPECT_THRESHOLD;
    const initialSinglePage =
      showSinglePageCoverRef.current &&
      (source.isFrontCoverCropped || (Boolean(source.video.hasCover) && initialIsSpread));

    fromRectRef.current = toRectBox(source.initialRect);
    fromRadiusRef.current = source.initialBorderRadius || 8;
    toRectRef.current = computeTargetRect(
      window.innerWidth,
      window.innerHeight,
      topInsetRef.current,
      source.naturalWidth,
      source.naturalHeight,
      Boolean(source.initialImageUrl || source.video.thumbnail),
      initialSinglePage
    );

    progressRef.current = 0;
    applyVisualFrame(0, isReduced);

    const duration = isReduced ? REDUCED_MOTION_DURATION_MS : OPEN_DURATION_MS;
    const startTime = performance.now();

    const step = (now: number) => {
      if (phaseRef.current !== 'opening') return;
      const elapsed = now - startTime;
      const t = clamp(elapsed / duration, 0, 1);
      const p = isReduced ? t : easeCardFlip(t);
      progressRef.current = p;
      applyVisualFrame(p, isReduced);

      if (t < 1) {
        rafIdRef.current = requestAnimationFrame(step);
      } else {
        rafIdRef.current = null;
        progressRef.current = 1;
        phaseRef.current = 'open';
        setPhase('open');
      }
    };

    rafIdRef.current = requestAnimationFrame(step);

    return () => {
      cancelAnimation();
    };
  }, [applyVisualFrame, cancelAnimation, source]);

  // 切换至完全展开定态后，在绘制前切换为无 3D 模糊的平铺展示并将焦点移至关闭按钮
  useLayoutEffect(() => {
    if (!source) return;

    if (phase === 'open') {
      applySettledFrame();
      closeBtnRef.current?.focus({ preventScroll: true });
    } else if (phase === 'closing' && !reducedMotionRef.current) {
      // 从定态切换回 3D 双面结构的同一帧立刻同步旋转角，防止单帧跳变
      applyVisualFrame(progressRef.current, false);
    }
  }, [applySettledFrame, applyVisualFrame, phase, source]);

  // 若封面自然尺寸或单页展示状态在打开后更新，实时修正居中目标矩形
  useEffect(() => {
    if (!source) return;

    toRectRef.current = computeTargetRect(
      window.innerWidth,
      window.innerHeight,
      topInset,
      effectiveNaturalWidth,
      effectiveNaturalHeight,
      Boolean(coverUrl),
      isSinglePageDisplay
    );

    if (phaseRef.current === 'open') {
      applySettledFrame();
    }
  }, [
    applySettledFrame,
    coverUrl,
    effectiveNaturalHeight,
    effectiveNaturalWidth,
    isSinglePageDisplay,
    source,
    topInset,
  ]);

  // 监听窗口尺寸变化，展开态下保持封面自适应居中
  useEffect(() => {
    if (!source) return;

    const handleResize = () => {
      toRectRef.current = computeTargetRect(
        window.innerWidth,
        window.innerHeight,
        topInset,
        effectiveNaturalWidth,
        effectiveNaturalHeight,
        Boolean(coverUrl),
        isSinglePageDisplay
      );
      if (phaseRef.current === 'open') {
        applySettledFrame();
      }
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [
    applySettledFrame,
    coverUrl,
    effectiveNaturalHeight,
    effectiveNaturalWidth,
    isSinglePageDisplay,
    source,
    topInset,
  ]);

  // 监听 Esc 键关闭预览，并阻止底层视频网格滚轮/触控滚动错位
  useEffect(() => {
    if (!source) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        requestClose();
      }
    };

    const overlayEl = overlayRef.current;
    const preventBackgroundScroll = (e: Event) => {
      e.preventDefault();
    };

    window.addEventListener('keydown', handleKeyDown, true);
    overlayEl?.addEventListener('wheel', preventBackgroundScroll, { passive: false });
    overlayEl?.addEventListener('touchmove', preventBackgroundScroll, { passive: false });

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      overlayEl?.removeEventListener('wheel', preventBackgroundScroll);
      overlayEl?.removeEventListener('touchmove', preventBackgroundScroll);
    };
  }, [requestClose, source]);

  if (!source) return null;

  const isSettled = phase === 'open';
  const showFlatCard = isSettled || isReducedMotion;

  // 判断指针事件是否落在卡片外部（用于可靠的点击背景关闭）
  const isOutsideCard = (e: React.PointerEvent<HTMLDivElement>): boolean => {
    const cardEl = cardRef.current;
    if (!cardEl) return true;
    return !cardEl.contains(e.target as Node);
  };

  return createPortal(
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-label={source.video.name || t('videos.viewCover')}
      onPointerDown={(e) => {
        pressedOutsideRef.current = isOutsideCard(e);
      }}
      onPointerUp={(e) => {
        // 需按下与松开均位于背景遮罩上才关闭，避免拖拽误触
        if (pressedOutsideRef.current && isOutsideCard(e)) {
          requestClose();
        }
        pressedOutsideRef.current = false;
      }}
      className="fixed inset-0 z-100 select-none overscroll-contain"
    >
      {/* 柔和磨砂背景遮罩（随翻转进度同步淡入淡出） */}
      <div
        ref={backdropRef}
        aria-hidden="true"
        className="absolute inset-0 bg-black/55 dark:bg-black/65 backdrop-blur-md"
        style={{ opacity: 0 }}
      />

      {/* 3D 翻转放大卡片主体 */}
      <div
        ref={cardRef}
        className="fixed will-change-transform"
        style={{
          transformStyle: showFlatCard ? 'flat' : 'preserve-3d',
          borderRadius: `${source.initialBorderRadius || 8}px`,
        }}
      >
        {/* 卡片正面：与原网格缩略图视觉一致（无外白边，展开定态时隐藏） */}
        {!showFlatCard && (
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
                className={cn(
                  'h-full w-full object-cover',
                  source.isFrontCoverCropped ? 'object-right' : 'object-center'
                )}
              />
            ) : (
              <div className="text-foreground-muted flex flex-col items-center justify-center gap-1">
                <Icon icon="lucide:film" className="h-8 w-8 opacity-40" />
              </div>
            )}
            {/* 正面翻转背光阴影层 */}
            <div
              ref={frontShadeRef}
              className="pointer-events-none absolute inset-0 bg-black"
              style={{ opacity: 0 }}
            />
          </div>
        )}

        {/* 卡片背面（展开后的封面展示面，边缘无白边，单页模式下同步保持单页正面裁剪） */}
        <div
          className={cn(
            'absolute inset-0 overflow-hidden flex items-center justify-center',
            coverUrl ? 'bg-transparent' : 'bg-surface'
          )}
          style={{
            borderRadius: 'inherit',
            backfaceVisibility: showFlatCard ? 'visible' : 'hidden',
            WebkitBackfaceVisibility: showFlatCard ? 'visible' : 'hidden',
            transform: showFlatCard ? 'none' : 'rotateY(180deg) translateZ(0.5px)',
          }}
        >
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={source.video.name || t('videos.viewCover')}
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
              }}
              className={cn(
                'h-full w-full object-cover select-none',
                isSinglePageDisplay ? 'object-right' : 'object-center'
              )}
            />
          ) : (
            <div className="flex flex-col items-center justify-center text-foreground-muted gap-2 p-8">
              <Icon icon="lucide:image-off" className="size-10" aria-hidden="true" />
              <span className="text-xs">{t('videos.noCover')}</span>
            </div>
          )}

          {/* 背面转入时的阴影与扫光层（仅动画期间渲染） */}
          {!showFlatCard && (
            <>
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
            </>
          )}

          {/* 右上角关闭按钮 */}
          <button
            ref={closeBtnRef}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              requestClose();
            }}
            aria-label={t('common.back')}
            className="absolute top-2.5 right-2.5 z-10 size-8 rounded-full bg-surface/65 hover:bg-surface/90 active:scale-95 text-foreground backdrop-blur-md shadow-subtle flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-accent"
            style={{ opacity: showFlatCard ? 1 : 0 }}
          >
            <Icon icon="lucide:x" className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

// 原地淡出兜底时设置缩放变换
function cardElTransformScale(el: HTMLElement, scale: number): void {
  el.style.transform = `scale(${scale.toFixed(4)})`;
}
