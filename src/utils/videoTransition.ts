import { flushSync } from 'react-dom';
import type { NavigateFunction } from 'react-router-dom';
import type { Video } from '@/types/video';
import { useVideosPageStore } from '@/stores/videosPageStore';

export type VideoDetailTransitionSource = 'videos' | 'coverflow';

export interface VideoDetailLocationState {
  initialTime?: number;
  preloadedVideo?: Video;
  preloadedSrc?: string | null;
  preloadedFile?: File | null;
  transitionSource?: VideoDetailTransitionSource;
  /** 不支持 View Transitions API 时启用 CSS 分层入场降级动画 */
  useFallbackEntrance?: boolean;
}

export interface NavigateToVideoDetailOptions {
  navigate: NavigateFunction;
  videoId: string;
  source: VideoDetailTransitionSource;
  state?: Omit<VideoDetailLocationState, 'transitionSource' | 'useFallbackEntrance'>;
  /** 视频库卡片或封面翻转预览卡片 DOM 节点，用于共享元素变形 */
  sourceElement?: HTMLElement | null;
  /** 在路由切换前同步执行的 UI 清理（如卸载封面翻转预览层） */
  beforeNavigate?: () => void;
}

export interface NavigateBackToVideosOptions {
  navigate: NavigateFunction;
  videoId: string;
  /** 详情页播放器容器 DOM 节点，作为反向缩回的起点 */
  playerElement?: HTMLElement | null;
  /** 是否存在可回退的历史记录（为 true 时执行 navigate(-1) 保持历史栈整洁） */
  hasHistoryBack: boolean;
}

interface ViewTransitionLike {
  finished: Promise<void>;
  ready?: Promise<void>;
  updateCallbackDone?: Promise<void>;
}

type StartViewTransitionFn = (callback: () => void | Promise<void>) => ViewTransitionLike;

// 单调递增令牌，避免并发或快速连续跳转时旧过渡的清理逻辑覆盖新过渡状态
let activeTransitionToken = 0;

// 反向返回视频库时用于等待 VideosPage 恢复滚动位置与可见卡片挂载的一次性解析器
let pendingVideosReturnResolver: (() => void) | null = null;

// 进场过渡动画进行中的共享 Promise 与解析器（用于在动画落定后再挂载视频解码器，避免 4K 解码抢占合成线程）
let pendingEntranceTransitionPromise: Promise<void> | null = null;
let resolvePendingEntranceTransition: (() => void) | null = null;
let entranceTransitionTimeoutId: ReturnType<typeof setTimeout> | null = null;

// 结束当前进场过渡门控并通知等待中的播放页挂载视频源
function finishEntranceTransition(): void {
  if (entranceTransitionTimeoutId !== null) {
    clearTimeout(entranceTransitionTimeoutId);
    entranceTransitionTimeoutId = null;
  }
  const resolver = resolvePendingEntranceTransition;
  pendingEntranceTransitionPromise = null;
  resolvePendingEntranceTransition = null;
  resolver?.();
}

// 开启进场过渡门控（附带超时兜底，防止极端异常下阻塞视频加载）
function beginEntranceTransition(maxDurationMs = 700): void {
  finishEntranceTransition();
  pendingEntranceTransitionPromise = new Promise<void>((resolve) => {
    resolvePendingEntranceTransition = resolve;
  });
  entranceTransitionTimeoutId = setTimeout(() => {
    finishEntranceTransition();
  }, maxDurationMs);
}

// 在 View Transition 结束并提交末帧绘制后放行视频解码器挂载
function settleEntranceTransitionAfterPaint(token: number): void {
  if (activeTransitionToken !== token) return;
  if (
    typeof window !== 'undefined' &&
    typeof window.requestAnimationFrame === 'function' &&
    typeof document !== 'undefined' &&
    !document.hidden
  ) {
    window.requestAnimationFrame(() => {
      if (activeTransitionToken === token) {
        finishEntranceTransition();
      }
    });
    return;
  }
  finishEntranceTransition();
}

// 查询当前是否处于视频详情页进场 View Transition 期间
export function isVideoDetailEntranceTransitioning(): boolean {
  return pendingEntranceTransitionPromise !== null;
}

// 等待当前视频详情页进场 View Transition 完成（无活跃过渡时立即返回）
export function waitForVideoDetailEntranceTransition(): Promise<void> {
  return pendingEntranceTransitionPromise ?? Promise.resolve();
}

// 通知视频库页面已完成反向过渡前的滚动恢复与可见缩略图挂载
export function notifyVideosPageReturnReady(): void {
  const resolver = pendingVideosReturnResolver;
  pendingVideosReturnResolver = null;
  resolver?.();
}

// 等待 VideosPage 完成反向返回首帧布局准备（带 280ms 安全超时）
function createVideosPageReturnWaiter(): { promise: Promise<void>; cancel: () => void } {
  pendingVideosReturnResolver?.();
  pendingVideosReturnResolver = null;

  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const promise = new Promise<void>((resolve) => {
    const done = () => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      if (pendingVideosReturnResolver === done) {
        pendingVideosReturnResolver = null;
      }
      resolve();
    };
    pendingVideosReturnResolver = done;
    timeoutId = setTimeout(done, 280);
  });

  const cancel = () => {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    const resolver = pendingVideosReturnResolver;
    pendingVideosReturnResolver = null;
    resolver?.();
  };

  return { promise, cancel };
}

// 检测系统级减少动态效果偏好
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// 检测当前运行环境是否支持原生 View Transitions API
export function supportsViewTransitions(): boolean {
  if (typeof document === 'undefined') return false;
  return (
    typeof (document as Document & { startViewTransition?: StartViewTransitionFn })
      .startViewTransition === 'function'
  );
}

// 清除文档中残留的共享元素过渡标记，确保任意时刻仅存在唯一命名节点
function clearHeroTransitionMarkers(): void {
  if (typeof document === 'undefined') return;
  document.querySelectorAll<HTMLElement>('[data-vt-hero="true"]').forEach((el) => {
    el.removeAttribute('data-vt-hero');
  });
}

// 过渡结束后将程序焦点安全引导至播放页标题节点（不触发鼠标点击的可见焦点环）
function routeFocusToVideoDetailHeading(): void {
  if (typeof document === 'undefined') return;
  const heading = document.querySelector<HTMLElement>('[data-video-detail-heading="true"]');
  heading?.focus({ preventScroll: true });
}

// 等待过渡首帧封面底图完成解码（带 80ms 上限），确保 View Transition 新快照首帧即包含已绘制的封面底图
async function waitForTransitionCoverDecode(): Promise<void> {
  if (typeof document === 'undefined') return;
  const img = document.querySelector<HTMLImageElement>('[data-vt-cover-img="true"]');
  if (!img || (img.complete && img.naturalWidth > 0)) return;
  await Promise.race([
    img.decode().catch(() => undefined),
    new Promise<void>((resolve) => {
      setTimeout(resolve, 80);
    }),
  ]);
}

// 等待返回视频库时首屏可见缩略图完成解码（带 90ms 上限），避免新快照中卡片呈灰色占位
async function waitForReturnThumbnailsDecode(): Promise<void> {
  if (typeof document === 'undefined') return;
  const imgs = Array.from(
    document.querySelectorAll<HTMLImageElement>(
      '[data-vt-hero="true"] img, [data-vt-eager-img="true"]'
    )
  ).filter((img) => !(img.complete && img.naturalWidth > 0));

  if (imgs.length === 0) return;

  await Promise.race([
    Promise.all(imgs.map((img) => img.decode().catch(() => undefined))),
    new Promise<void>((resolve) => {
      setTimeout(resolve, 90);
    }),
  ]);
}

// 安全转义属性选择器中的视频 ID
function escapeAttrValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

/**
 * 携带过渡动画导航至视频详情播放页
 * - 支持 View Transitions API 时：视频库走共享元素卡片展开，封面流走镜头穿透交叉溶解
 * - 不支持时：自动降级为详情页 CSS 分层入场动画
 * - 开启 prefers-reduced-motion 时：跳过装饰性动画直接跳转
 * @param options 导航目标、来源及共享元素上下文
 */
export function navigateToVideoDetail({
  navigate,
  videoId,
  source,
  state,
  sourceElement,
  beforeNavigate,
}: NavigateToVideoDetailOptions): void {
  const targetPath = `/videos/${videoId}`;
  const reducedMotion = prefersReducedMotion();

  // 清理可能残留的返回标记与旧进场门控
  useVideosPageStore.getState().setReturningVideoId(null);
  finishEntranceTransition();

  // 尊重系统减少动态效果设置：零动画直达
  if (reducedMotion) {
    beforeNavigate?.();
    navigate(targetPath, {
      state: {
        ...state,
      } satisfies VideoDetailLocationState,
    });
    return;
  }

  // 不支持 View Transitions API：启用详情页分层入场降级动画
  if (!supportsViewTransitions()) {
    beforeNavigate?.();
    navigate(targetPath, {
      state: {
        ...state,
        transitionSource: source,
        useFallbackEntrance: true,
      } satisfies VideoDetailLocationState,
    });
    return;
  }

  const root = document.documentElement;
  const token = ++activeTransitionToken;
  const validSourceEl =
    source === 'videos' && sourceElement && sourceElement.isConnected ? sourceElement : null;

  clearHeroTransitionMarkers();

  // 写入本次过渡类型与源卡片圆角（供共享元素圆角插值对齐）
  root.dataset.videoTransition = source;
  root.style.removeProperty('--vt-hero-end-radius');
  if (validSourceEl) {
    const computedRadius = getComputedStyle(validSourceEl).borderRadius;
    if (computedRadius && computedRadius !== '0px') {
      root.style.setProperty('--vt-hero-start-radius', computedRadius);
    } else {
      root.style.setProperty('--vt-hero-start-radius', '0.5rem');
    }
    validSourceEl.setAttribute('data-vt-hero', 'true');
  } else {
    root.style.removeProperty('--vt-hero-start-radius');
  }

  const startViewTransition = (
    document as Document & { startViewTransition: StartViewTransitionFn }
  ).startViewTransition.bind(document);

  const nextState: VideoDetailLocationState = {
    ...state,
    transitionSource: source,
    useFallbackEntrance: false,
  };

  // 在触发路由挂载前开启进场门控，确保详情页首帧即可感知活跃过渡并延后视频解码器初始化
  beginEntranceTransition();

  let transition: ViewTransitionLike;
  try {
    transition = startViewTransition(async () => {
      if (beforeNavigate) {
        flushSync(() => {
          beforeNavigate();
        });
      }
      await Promise.resolve(
        navigate(targetPath, {
          state: nextState,
          flushSync: true,
        })
      );
      if (source === 'videos') {
        await waitForTransitionCoverDecode();
      }
    });
  } catch {
    // 极端环境下若 startViewTransition 抛错，安全清理并回退至降级入场
    if (activeTransitionToken === token) {
      finishEntranceTransition();
      delete root.dataset.videoTransition;
      root.style.removeProperty('--vt-hero-start-radius');
    }
    validSourceEl?.removeAttribute('data-vt-hero');
    beforeNavigate?.();
    navigate(targetPath, {
      state: {
        ...state,
        transitionSource: source,
        useFallbackEntrance: true,
      } satisfies VideoDetailLocationState,
    });
    return;
  }

  transition.finished.finally(() => {
    validSourceEl?.removeAttribute('data-vt-hero');
    if (activeTransitionToken === token) {
      delete root.dataset.videoTransition;
      root.style.removeProperty('--vt-hero-start-radius');
      settleEntranceTransitionAfterPaint(token);
      routeFocusToVideoDetailHeading();
    }
  });
}

/**
 * 从视频详情播放页执行反向卡片缩回过渡返回视频库
 * - 播放器平滑缩小并落回原网格卡片位置与圆角，视频库网格同步淡入
 * - 不支持 View Transitions API 或开启减少动态效果时，直接返回（视频库仍保持缓存与滚动位置）
 * @param options 返回导航上下文
 */
export function navigateBackToVideos({
  navigate,
  videoId,
  playerElement,
  hasHistoryBack,
}: NavigateBackToVideosOptions): void {
  finishEntranceTransition();

  const performNavigation = () => {
    if (hasHistoryBack) {
      return navigate(-1);
    }
    return navigate('/videos', { flushSync: true });
  };

  if (prefersReducedMotion() || !supportsViewTransitions()) {
    performNavigation();
    return;
  }

  const root = document.documentElement;
  const token = ++activeTransitionToken;
  const validPlayerEl = playerElement && playerElement.isConnected ? playerElement : null;

  clearHeroTransitionMarkers();

  root.dataset.videoTransition = 'videos-back';
  root.style.removeProperty('--vt-hero-start-radius');
  root.style.setProperty('--vt-hero-end-radius', '0.5rem');

  if (validPlayerEl) {
    validPlayerEl.setAttribute('data-vt-hero', 'true');
  }

  useVideosPageStore.getState().setReturningVideoId(videoId);
  const waiter = createVideosPageReturnWaiter();

  const startViewTransition = (
    document as Document & { startViewTransition: StartViewTransitionFn }
  ).startViewTransition.bind(document);

  let targetCardEl: HTMLElement | null = null;
  let transition: ViewTransitionLike;

  try {
    transition = startViewTransition(async () => {
      await Promise.resolve(performNavigation());
      await waiter.promise;

      clearHeroTransitionMarkers();
      const selector = `[data-video-card-id="${escapeAttrValue(videoId)}"]`;
      targetCardEl = document.querySelector<HTMLElement>(selector);

      if (targetCardEl) {
        // 若窗口在播放期间缩放导致目标卡片偏离视口，先瞬时校正至可视区再锚定缩回终点
        const rect = targetCardEl.getBoundingClientRect();
        const isInViewport = rect.bottom > 0 && rect.top < window.innerHeight;
        if (!isInViewport) {
          targetCardEl.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        }

        targetCardEl.setAttribute('data-vt-hero', 'true');
        const computedRadius = getComputedStyle(targetCardEl).borderRadius;
        if (computedRadius && computedRadius !== '0px') {
          root.style.setProperty('--vt-hero-end-radius', computedRadius);
        }
      }

      await waitForReturnThumbnailsDecode();
    });
  } catch {
    waiter.cancel();
    validPlayerEl?.removeAttribute('data-vt-hero');
    useVideosPageStore.getState().setReturningVideoId(null);
    if (activeTransitionToken === token) {
      delete root.dataset.videoTransition;
      root.style.removeProperty('--vt-hero-end-radius');
    }
    performNavigation();
    return;
  }

  transition.finished.finally(() => {
    waiter.cancel();
    validPlayerEl?.removeAttribute('data-vt-hero');
    targetCardEl?.removeAttribute('data-vt-hero');
    if (activeTransitionToken === token) {
      delete root.dataset.videoTransition;
      root.style.removeProperty('--vt-hero-end-radius');
      useVideosPageStore.getState().setReturningVideoId(null);
    }
  });
}
