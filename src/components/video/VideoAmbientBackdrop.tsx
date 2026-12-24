import React, { useEffect, useRef, useState } from 'react';
import { cn } from '@/utils/cn';

/** 采样与高斯模糊网格尺寸（40×40 各向同性网格，兼顾横竖屏与极低 CPU/GPU 开销） */
const GRID_SIZE = 40;
const PIXEL_COUNT = GRID_SIZE * GRID_SIZE;
const CHANNEL_BUFFER_LENGTH = PIXEL_COUNT * 3;

/** 内缩比例（过滤视频画面最外侧 3% 可能存在的 1~2px 编码黑边） */
const EDGE_INSET_RATIO = 0.03;

/** 3 趟可分离盒式模糊半径（等效高斯 σ ≈ 5.48 格，占视口宽高的 13.7%） */
const BLUR_RADIUS = 5;
const BLUR_PASSES = 3;

/** 温和色彩饱和度增强系数，防止大半径模糊后边缘发灰 */
const SATURATION_BOOST = 1.22;

/** 播放态帧采样间隔（毫秒） */
const SAMPLE_INTERVAL_MS = 125;
/** 系统开启减少动态效果时的采样间隔（毫秒） */
const REDUCED_MOTION_SAMPLE_INTERVAL_MS = 600;
/** 帧间颜色指数平滑时间常数（毫秒），消除快速切镜闪烁 */
const SMOOTH_TAU_MS = 240;
/** 颜色收敛判定阈值（每通道 0~255 差值低于此值时停止插值 rAF） */
const CONVERGE_EPSILON = 0.35;

interface VideoAmbientBackdropProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  videoUrl: string | null;
  isPlaying: boolean;
  isPreloading?: boolean;
  isExiting?: boolean;
}

/**
 * 判断适应模式（contain）下播放器容器是否存在可见空白边缘
 * @param container 播放器容器节点
 * @param video 视频元素节点
 * @returns 是否存在超过 1.5px 的上下或左右空白边缘
 */
function computeHasBlankEdges(
  container: HTMLElement | null,
  video: HTMLVideoElement | null
): boolean {
  if (!container || !video) return false;
  const cw = container.clientWidth;
  const ch = container.clientHeight;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (cw <= 0 || ch <= 0 || vw <= 0 || vh <= 0) return false;

  const scale = Math.min(cw / vw, ch / vh);
  const renderedW = vw * scale;
  const renderedH = vh * scale;
  return cw - renderedW > 1.5 || ch - renderedH > 1.5;
}

/**
 * 水平方向 O(1) 滑动窗口边界钳制盒式模糊
 * @param src 输入 RGB 浮点缓冲区
 * @param dst 输出 RGB 浮点缓冲区
 */
function boxBlurHorizontal(src: Float32Array, dst: Float32Array): void {
  const invWindow = 1 / (BLUR_RADIUS * 2 + 1);
  const maxIdx = GRID_SIZE - 1;

  for (let y = 0; y < GRID_SIZE; y++) {
    const rowOffset = y * GRID_SIZE * 3;
    const firstR = src[rowOffset];
    const firstG = src[rowOffset + 1];
    const firstB = src[rowOffset + 2];

    let sumR = firstR * (BLUR_RADIUS + 1);
    let sumG = firstG * (BLUR_RADIUS + 1);
    let sumB = firstB * (BLUR_RADIUS + 1);

    for (let k = 1; k <= BLUR_RADIUS; k++) {
      const idx = rowOffset + Math.min(k, maxIdx) * 3;
      sumR += src[idx];
      sumG += src[idx + 1];
      sumB += src[idx + 2];
    }

    for (let x = 0; x < GRID_SIZE; x++) {
      const outIdx = rowOffset + x * 3;
      dst[outIdx] = sumR * invWindow;
      dst[outIdx + 1] = sumG * invWindow;
      dst[outIdx + 2] = sumB * invWindow;

      const removeIdx = rowOffset + Math.max(0, x - BLUR_RADIUS) * 3;
      const addIdx = rowOffset + Math.min(maxIdx, x + BLUR_RADIUS + 1) * 3;
      sumR += src[addIdx] - src[removeIdx];
      sumG += src[addIdx + 1] - src[removeIdx + 1];
      sumB += src[addIdx + 2] - src[removeIdx + 2];
    }
  }
}

/**
 * 垂直方向 O(1) 滑动窗口边界钳制盒式模糊
 * @param src 输入 RGB 浮点缓冲区
 * @param dst 输出 RGB 浮点缓冲区
 */
function boxBlurVertical(src: Float32Array, dst: Float32Array): void {
  const invWindow = 1 / (BLUR_RADIUS * 2 + 1);
  const maxIdx = GRID_SIZE - 1;
  const rowStride = GRID_SIZE * 3;

  for (let x = 0; x < GRID_SIZE; x++) {
    const colOffset = x * 3;
    const firstR = src[colOffset];
    const firstG = src[colOffset + 1];
    const firstB = src[colOffset + 2];

    let sumR = firstR * (BLUR_RADIUS + 1);
    let sumG = firstG * (BLUR_RADIUS + 1);
    let sumB = firstB * (BLUR_RADIUS + 1);

    for (let k = 1; k <= BLUR_RADIUS; k++) {
      const idx = Math.min(k, maxIdx) * rowStride + colOffset;
      sumR += src[idx];
      sumG += src[idx + 1];
      sumB += src[idx + 2];
    }

    for (let y = 0; y < GRID_SIZE; y++) {
      const outIdx = y * rowStride + colOffset;
      dst[outIdx] = sumR * invWindow;
      dst[outIdx + 1] = sumG * invWindow;
      dst[outIdx + 2] = sumB * invWindow;

      const removeIdx = Math.max(0, y - BLUR_RADIUS) * rowStride + colOffset;
      const addIdx = Math.min(maxIdx, y + BLUR_RADIUS + 1) * rowStride + colOffset;
      sumR += src[addIdx] - src[removeIdx];
      sumG += src[addIdx + 1] - src[removeIdx + 1];
      sumB += src[addIdx + 2] - src[removeIdx + 2];
    }
  }
}

/**
 * 从 RGBA 像素数组读取并执行色彩润色与多趟高斯近似模糊，写入目标浮点缓冲区
 * @param rgba 源采样画布 RGBA 像素数据
 * @param target 输出目标 RGB 浮点缓冲区
 * @param scratch 复用临时 RGB 浮点缓冲区
 */
function processFrameToBlurredBuffer(
  rgba: Uint8ClampedArray,
  target: Float32Array,
  scratch: Float32Array
): void {
  for (let i = 0, p = 0; i < PIXEL_COUNT; i++, p += 4) {
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];

    // 围绕感知亮度温和提升饱和度，保留边缘色彩层次感
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let sr = lum + (r - lum) * SATURATION_BOOST;
    let sg = lum + (g - lum) * SATURATION_BOOST;
    let sb = lum + (b - lum) * SATURATION_BOOST;

    // 柔化极亮纯白高光，防止纯白画面边缘过曝刺眼
    sr = sr > 235 ? 235 + (sr - 235) * 0.45 : sr;
    sg = sg > 235 ? 235 + (sg - 235) * 0.45 : sg;
    sb = sb > 235 ? 235 + (sb - 235) * 0.45 : sb;

    const out = i * 3;
    target[out] = sr < 0 ? 0 : sr > 255 ? 255 : sr;
    target[out + 1] = sg < 0 ? 0 : sg > 255 ? 255 : sg;
    target[out + 2] = sb < 0 ? 0 : sb > 255 ? 255 : sb;
  }

  for (let pass = 0; pass < BLUR_PASSES; pass++) {
    boxBlurHorizontal(target, scratch);
    boxBlurVertical(scratch, target);
  }
}

/**
 * 适应模式视频边缘自动取色模糊填充背景层：
 * 按视频画面空间分布低分辨率采样并做边界钳制高斯模糊，配合帧间平滑插值与按需休眠，
 * 在零全屏 CSS blur 开销下实现与画面边缘自然衔接的柔和填充效果。
 */
export const VideoAmbientBackdrop: React.FC<VideoAmbientBackdropProps> = ({
  videoRef,
  containerRef,
  videoUrl,
  isPlaying,
  isPreloading = false,
  isExiting = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hasBlankEdges, setHasBlankEdges] = useState(false);
  const [hasPaintedFrame, setHasPaintedFrame] = useState(false);
  const [useCssBlurFallback, setUseCssBlurFallback] = useState(false);

  // 将运行态 props 镜像至 ref 供统一渲染引擎与事件监听读取
  const stateRef = useRef({
    isPlaying,
    isPreloading,
    isExiting,
    hasBlankEdges: false,
  });
  const wakeLoopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    stateRef.current.isPlaying = isPlaying;
    stateRef.current.isPreloading = isPreloading;
    stateRef.current.isExiting = isExiting;
  }, [isPlaying, isPreloading, isExiting]);

  useEffect(() => {
    const video = videoRef.current;
    const container = containerRef.current;
    const displayCanvas = canvasRef.current;

    setHasPaintedFrame(false);
    setUseCssBlurFallback(false);

    if (!videoUrl || !video || !container || !displayCanvas) {
      stateRef.current.hasBlankEdges = false;
      setHasBlankEdges(false);
      return;
    }

    const displayCtx = displayCanvas.getContext('2d', { alpha: false });
    if (!displayCtx) return;

    // 离屏采样画布与可复用浮点缓冲区（避免逐帧堆分配）
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = GRID_SIZE;
    sampleCanvas.height = GRID_SIZE;
    const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
    if (!sampleCtx) return;

    const currentBuf = new Float32Array(CHANNEL_BUFFER_LENGTH);
    const targetBuf = new Float32Array(CHANNEL_BUFFER_LENGTH);
    const scratchBuf = new Float32Array(CHANNEL_BUFFER_LENGTH);
    const outputImageData = displayCtx.createImageData(GRID_SIZE, GRID_SIZE);
    const outputPixels = outputImageData.data;

    const reducedMotionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    let isDisposed = false;
    let hasInitializedColor = false;
    let isCanvasTainted = false;
    let isDirty = false;
    let rafId: number | null = null;
    let lastSampleTime = 0;
    let lastTickTime = 0;

    // 将当前浮点色板写入展示画布
    const paintCurrentBuffer = () => {
      for (let i = 0, s = 0, d = 0; i < PIXEL_COUNT; i++, s += 3, d += 4) {
        outputPixels[d] = Math.round(currentBuf[s]);
        outputPixels[d + 1] = Math.round(currentBuf[s + 1]);
        outputPixels[d + 2] = Math.round(currentBuf[s + 2]);
        outputPixels[d + 3] = 255;
      }
      displayCtx.putImageData(outputImageData, 0, 0);
      if (!hasInitializedColor) {
        hasInitializedColor = true;
        setHasPaintedFrame(true);
      }
    };

    /**
     * 采样当前视频帧并更新目标模糊色板
     * @param snapImmediately 是否跳过渐进过渡直接贴合当前帧（用于首帧或预载定位）
     */
    const sampleCurrentVideoFrame = (snapImmediately: boolean): boolean => {
      if (isDisposed || !stateRef.current.hasBlankEdges) return false;
      if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
        return false;
      }

      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const insetX = vw * EDGE_INSET_RATIO;
      const insetY = vh * EDGE_INSET_RATIO;
      const sx = insetX;
      const sy = insetY;
      const sw = Math.max(1, vw - insetX * 2);
      const sh = Math.max(1, vh - insetY * 2);

      // 若极端环境下像素读取被跨域污染拦截，自动降级为低分辨率直绘 + CSS 模糊
      if (isCanvasTainted) {
        try {
          displayCtx.drawImage(video, sx, sy, sw, sh, 0, 0, GRID_SIZE, GRID_SIZE);
          if (!hasInitializedColor) {
            hasInitializedColor = true;
            setHasPaintedFrame(true);
          }
          return true;
        } catch {
          return false;
        }
      }

      try {
        sampleCtx.drawImage(video, sx, sy, sw, sh, 0, 0, GRID_SIZE, GRID_SIZE);
        const rgba = sampleCtx.getImageData(0, 0, GRID_SIZE, GRID_SIZE).data;
        processFrameToBlurredBuffer(rgba, targetBuf, scratchBuf);
      } catch {
        isCanvasTainted = true;
        setUseCssBlurFallback(true);
        try {
          displayCtx.drawImage(video, sx, sy, sw, sh, 0, 0, GRID_SIZE, GRID_SIZE);
          if (!hasInitializedColor) {
            hasInitializedColor = true;
            setHasPaintedFrame(true);
          }
          return true;
        } catch {
          return false;
        }
      }

      const prefersReducedMotion = Boolean(reducedMotionQuery?.matches);
      if (!hasInitializedColor || snapImmediately || prefersReducedMotion) {
        currentBuf.set(targetBuf);
        isDirty = false;
        paintCurrentBuffer();
      } else {
        isDirty = true;
      }

      return true;
    };

    // 停止按需插值循环
    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      lastTickTime = 0;
    };

    // 按需推进帧采样与帧间平滑过渡，静止收敛或后台不可见时自动休眠
    const tick = (now: number) => {
      rafId = null;
      if (isDisposed || document.hidden || !stateRef.current.hasBlankEdges) {
        lastTickTime = 0;
        return;
      }

      const { isPlaying: playing, isPreloading: preloading, isExiting: exiting } = stateRef.current;
      const activePlayback = playing && !preloading && !exiting && !video.paused;
      const sampleInterval = reducedMotionQuery?.matches
        ? REDUCED_MOTION_SAMPLE_INTERVAL_MS
        : SAMPLE_INTERVAL_MS;

      if (activePlayback && now - lastSampleTime >= sampleInterval) {
        lastSampleTime = now;
        sampleCurrentVideoFrame(false);
      }

      if (!isCanvasTainted && isDirty) {
        const dt = lastTickTime > 0 ? Math.min(100, Math.max(8, now - lastTickTime)) : 16;
        const alpha = 1 - Math.exp(-dt / SMOOTH_TAU_MS);
        let maxDiff = 0;

        for (let i = 0; i < CHANNEL_BUFFER_LENGTH; i++) {
          const diff = targetBuf[i] - currentBuf[i];
          const absDiff = diff < 0 ? -diff : diff;
          if (absDiff > maxDiff) maxDiff = absDiff;
          currentBuf[i] += diff * alpha;
        }

        if (maxDiff <= CONVERGE_EPSILON) {
          currentBuf.set(targetBuf);
          isDirty = false;
        }
        paintCurrentBuffer();
      }

      lastTickTime = now;

      if (activePlayback || (!isCanvasTainted && isDirty)) {
        rafId = requestAnimationFrame(tick);
      } else {
        lastTickTime = 0;
      }
    };

    // 确保按需循环启动（不产生常驻空转 rAF）
    const ensureLoopRunning = () => {
      if (isDisposed || document.hidden || !stateRef.current.hasBlankEdges) return;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(tick);
    };

    // 校验容器与视频宽高比是否产生空白边缘，并在出现空白边缘时立即同步采样（返回本次是否已采样）
    const syncBlankEdges = (): boolean => {
      if (isDisposed) return false;
      const nextHasBlank = computeHasBlankEdges(container, video);
      const prevHasBlank = stateRef.current.hasBlankEdges;
      stateRef.current.hasBlankEdges = nextHasBlank;
      setHasBlankEdges(nextHasBlank);

      if (!nextHasBlank) {
        stopLoop();
        return false;
      }

      let sampled = false;
      if (!prevHasBlank || !hasInitializedColor) {
        sampled = sampleCurrentVideoFrame(!hasInitializedColor);
        if (sampled) {
          lastSampleTime = performance.now();
        }
      }

      const { isPlaying: playing, isPreloading: preloading, isExiting: exiting } = stateRef.current;
      if ((playing && !preloading && !exiting && !video.paused) || isDirty) {
        ensureLoopRunning();
      }
      return sampled;
    };

    // 视频首帧就绪、跳转定位或分辨率变更时的事件回调（去重 loadeddata/canplay 连发，避免 4K 重复回读 GPU 帧）
    const handleFrameEvent = (event: Event) => {
      const sampledInSync = syncBlankEdges();
      if (!stateRef.current.hasBlankEdges) return;
      if (sampledInSync) return;
      if (event.type === 'canplay' && hasInitializedColor) return;

      const snap = !hasInitializedColor || stateRef.current.isPreloading || video.paused;
      if (sampleCurrentVideoFrame(snap)) {
        lastSampleTime = performance.now();
        if (isDirty || (stateRef.current.isPlaying && !stateRef.current.isPreloading)) {
          ensureLoopRunning();
        }
      }
    };

    const handlePlayEvent = () => {
      syncBlankEdges();
      if (stateRef.current.hasBlankEdges && !stateRef.current.isPreloading) {
        if (!hasInitializedColor && sampleCurrentVideoFrame(true)) {
          lastSampleTime = performance.now();
        }
        ensureLoopRunning();
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopLoop();
      } else if (stateRef.current.hasBlankEdges) {
        if (sampleCurrentVideoFrame(false)) {
          lastSampleTime = performance.now();
        }
        if (
          (stateRef.current.isPlaying && !stateRef.current.isPreloading && !video.paused) ||
          isDirty
        ) {
          ensureLoopRunning();
        }
      }
    };

    const resizeObserver = new ResizeObserver(syncBlankEdges);
    resizeObserver.observe(container);

    video.addEventListener('loadedmetadata', syncBlankEdges);
    video.addEventListener('loadeddata', handleFrameEvent);
    video.addEventListener('canplay', handleFrameEvent);
    video.addEventListener('seeked', handleFrameEvent);
    video.addEventListener('resize', syncBlankEdges);
    video.addEventListener('play', handlePlayEvent);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    wakeLoopRef.current = handlePlayEvent;

    // 挂载瞬间若视频已具备首帧（如中途开启设置或切换适应模式），立即完成首帧取色
    syncBlankEdges();

    return () => {
      isDisposed = true;
      wakeLoopRef.current = null;
      stopLoop();
      resizeObserver.disconnect();
      video.removeEventListener('loadedmetadata', syncBlankEdges);
      video.removeEventListener('loadeddata', handleFrameEvent);
      video.removeEventListener('canplay', handleFrameEvent);
      video.removeEventListener('seeked', handleFrameEvent);
      video.removeEventListener('resize', syncBlankEdges);
      video.removeEventListener('play', handlePlayEvent);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [videoRef, containerRef, videoUrl]);

  // 当播放状态从暂停/预载切回活跃播放时，唤醒按需采样循环
  useEffect(() => {
    if (!isPlaying || isPreloading || isExiting || !hasBlankEdges) return;
    wakeLoopRef.current?.();
  }, [isPlaying, isPreloading, isExiting, hasBlankEdges]);

  const isVisible = hasBlankEdges && hasPaintedFrame;

  return (
    <div
      aria-hidden="true"
      className={cn(
        'video-ambient-backdrop pointer-events-none absolute inset-0 z-0 overflow-hidden transition-opacity duration-300 ease-out motion-reduce:duration-0',
        isVisible ? 'opacity-100' : 'opacity-0'
      )}
    >
      <canvas
        ref={canvasRef}
        width={GRID_SIZE}
        height={GRID_SIZE}
        className={cn('block h-full w-full', useCssBlurFallback && 'scale-115 blur-2xl')}
      />
      <div className="video-ambient-vignette pointer-events-none absolute inset-0" />
      <div className="video-ambient-grain pointer-events-none absolute inset-0" />
    </div>
  );
};
