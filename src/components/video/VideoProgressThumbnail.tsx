import React, { useRef, useEffect, useState, useCallback } from 'react';
import { cn } from '@/utils/cn';
import { formatTime } from '@/utils/time';
import { debounce } from '@/utils/common';

interface VideoProgressThumbnailProps {
  /** 视频源 URL（与主播放器共享同一 Object URL 或 Tauri 资源 URL） */
  videoUrl: string;
  /** 要预览的绝对时间（秒） */
  hoverTime: number;
  /** 悬浮框水平像素位置（相对于进度条容器） */
  position: number;
  /** 进度条容器宽度，用于边界限制 */
  containerWidth: number;
  /** 当前是否处于悬停显示状态（隐藏时保留离屏 video 以避免反复重载） */
  visible?: boolean;
}

/** 缩略图基准宽度（像素），高度根据视频宽高比动态计算 */
const THUMB_BASE_WIDTH = 200;
/** 缩略图最大高度限制，防止竖屏视频缩略图过高 */
const THUMB_MAX_HEIGHT = 250;

/** 单个视频的 LRU 缓存最大容量 */
const MAX_CACHE_SIZE = 60;
/** 模块级最多保留缓存的视频数量 */
const MAX_CACHED_VIDEOS = 3;

/** 时间量化精度（秒），将 hover 时间向下取整到此精度 */
const TIME_QUANTUM = 1;

/** seek 节流间隔（毫秒） */
const THROTTLE_MS = 70;

/** 模块级跨挂载缩略图帧缓存：videoUrl -> (quantizedTime -> dataUrl) */
const globalFrameCache = new Map<string, Map<number, string>>();
/** 模块级视频缩略图尺寸缓存：videoUrl -> { width, height } */
const globalThumbSizeCache = new Map<string, { width: number; height: number }>();

/**
 * 获取或创建指定视频 URL 对应的帧缓存 Map（按最近使用维护视频级 LRU）
 * @param videoUrl 视频源 URL
 */
function getVideoFrameCache(videoUrl: string): Map<number, string> {
  let cache = globalFrameCache.get(videoUrl);
  if (cache) {
    // 刷新 LRU 顺序
    globalFrameCache.delete(videoUrl);
    globalFrameCache.set(videoUrl, cache);
    return cache;
  }

  cache = new Map<number, string>();
  globalFrameCache.set(videoUrl, cache);
  if (globalFrameCache.size > MAX_CACHED_VIDEOS) {
    const oldestUrl = globalFrameCache.keys().next().value;
    if (oldestUrl !== undefined) {
      globalFrameCache.delete(oldestUrl);
      globalThumbSizeCache.delete(oldestUrl);
    }
  }
  return cache;
}

/**
 * 视频进度条缩略图预览组件
 *
 * 使用离屏 <video> + <canvas> 按需捕获视频帧，
 * 并通过模块级 LRU 缓存 + 节流 seek 保持跨悬停流畅性。
 */
export const VideoProgressThumbnail: React.FC<VideoProgressThumbnailProps> = ({
  videoUrl,
  hoverTime,
  position,
  containerWidth,
  visible = true,
}) => {
  const offscreenVideoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastSeekTimeRef = useRef<number>(-1);
  const debouncedSeekRef = useRef<(((time: number) => void) & { cancel: () => void }) | null>(null);
  const seekTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isSeeking = useRef(false);
  const pendingTimeRef = useRef<number | null>(null);

  const quantizedTime = Math.floor(hoverTime / TIME_QUANTUM) * TIME_QUANTUM;

  const [thumbnailSrc, setThumbnailSrc] = useState<string | null>(
    () => getVideoFrameCache(videoUrl).get(quantizedTime) ?? null
  );
  const [isReady, setIsReady] = useState(false);
  const [thumbSize, setThumbSize] = useState(
    () => globalThumbSizeCache.get(videoUrl) ?? { width: THUMB_BASE_WIDTH, height: 90 }
  );

  // 初始化离屏 video 和 canvas
  useEffect(() => {
    setIsReady(false);
    const cachedSize = globalThumbSizeCache.get(videoUrl);
    if (cachedSize) {
      setThumbSize(cachedSize);
    }

    const video = document.createElement('video');
    // 设置 crossOrigin 为 anonymous，防止 Tauri asset 协议跨域污染 Canvas 导致 toDataURL 失败
    video.crossOrigin = 'anonymous';
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    // 隐藏在 DOM 外，不可见不可交互
    video.style.position = 'fixed';
    video.style.top = '-9999px';
    video.style.left = '-9999px';
    video.style.width = '1px';
    video.style.height = '1px';
    video.style.opacity = '0';
    video.style.pointerEvents = 'none';
    video.src = videoUrl;
    document.body.appendChild(video);
    offscreenVideoRef.current = video;

    const canvas = document.createElement('canvas');
    canvas.width = cachedSize?.width ?? THUMB_BASE_WIDTH;
    canvas.height = cachedSize?.height ?? 90; // 初始值，loadedmetadata 后按实际比例更新
    canvasRef.current = canvas;

    const handleLoaded = () => {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (vw > 0 && vh > 0) {
        const aspect = vh / vw;
        const computedHeight = Math.round(THUMB_BASE_WIDTH * aspect);
        const finalHeight = Math.min(computedHeight, THUMB_MAX_HEIGHT);
        const finalWidth =
          finalHeight < computedHeight ? Math.round(finalHeight / aspect) : THUMB_BASE_WIDTH;
        canvas.width = finalWidth;
        canvas.height = finalHeight;
        const nextSize = { width: finalWidth, height: finalHeight };
        globalThumbSizeCache.set(videoUrl, nextSize);
        setThumbSize(nextSize);
      }
      setIsReady(true);
    };

    if (video.readyState >= 1) {
      handleLoaded();
    } else {
      video.addEventListener('loadedmetadata', handleLoaded);
      video.addEventListener('loadeddata', handleLoaded);
    }

    return () => {
      video.removeEventListener('loadedmetadata', handleLoaded);
      video.removeEventListener('loadeddata', handleLoaded);
      if (seekTimeoutRef.current) {
        clearTimeout(seekTimeoutRef.current);
        seekTimeoutRef.current = null;
      }
      isSeeking.current = false;
      pendingTimeRef.current = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
      if (video.parentNode) {
        document.body.removeChild(video);
      }
      offscreenVideoRef.current = null;
      canvasRef.current = null;

      // 清理防抖定时器
      debouncedSeekRef.current?.cancel();
    };
  }, [videoUrl]);

  /** 将当前 video 帧绘制到 canvas 并返回 data URL */
  const captureFrame = useCallback((): string | null => {
    const video = offscreenVideoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < 2) return null;

    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.7);
    } catch (err) {
      console.warn('Failed to capture frame from video canvas:', err);
      return null;
    }
  }, []);

  /** LRU 写入并淘汰最早插入的 key */
  const saveCachedFrame = useCallback(
    (time: number, dataUrl: string) => {
      const cache = getVideoFrameCache(videoUrl);
      if (cache.has(time)) {
        cache.delete(time);
      }
      cache.set(time, dataUrl);
      if (cache.size > MAX_CACHE_SIZE) {
        const firstKey = cache.keys().next().value;
        if (firstKey !== undefined) {
          cache.delete(firstKey);
        }
      }
    },
    [videoUrl]
  );

  const doSeekRef = useRef<(time: number) => void>(() => {});

  /** 实际执行 seek 并在完成后捕获帧 */
  const doSeek = useCallback(
    (targetQuantizedTime: number) => {
      const video = offscreenVideoRef.current;
      if (!video) return;

      // 如果尚未准备好元数据，记录待 seek 的时间，等 handleLoaded 触发时处理
      if (!isReady) {
        pendingTimeRef.current = targetQuantizedTime;
        return;
      }

      // 已缓存则直接使用
      const cached = getVideoFrameCache(videoUrl).get(targetQuantizedTime);
      if (cached) {
        setThumbnailSrc(cached);
        return;
      }

      // 若当前帧时间与目标时间相差极小且 readyState >= 2，直接捕获
      if (Math.abs(video.currentTime - targetQuantizedTime) < 0.05 && video.readyState >= 2) {
        const frame = captureFrame();
        if (frame) {
          saveCachedFrame(targetQuantizedTime, frame);
          setThumbnailSrc(frame);
          return;
        }
      }

      // 标记正在 seek
      isSeeking.current = true;
      lastSeekTimeRef.current = targetQuantizedTime;

      if (seekTimeoutRef.current) {
        clearTimeout(seekTimeoutRef.current);
        seekTimeoutRef.current = null;
      }

      const handleSeeked = () => {
        video.removeEventListener('seeked', handleSeeked);
        if (seekTimeoutRef.current) {
          clearTimeout(seekTimeoutRef.current);
          seekTimeoutRef.current = null;
        }

        const frame = captureFrame();
        if (frame) {
          saveCachedFrame(targetQuantizedTime, frame);
          setThumbnailSrc(frame);
        }
        isSeeking.current = false;

        // 处理排队中的下一次 seek
        if (pendingTimeRef.current !== null && pendingTimeRef.current !== targetQuantizedTime) {
          const next = pendingTimeRef.current;
          pendingTimeRef.current = null;
          doSeekRef.current(next);
        }
      };

      // 兜底超时，防止特定格式/协议下 seeked 未触发导致永久死锁
      seekTimeoutRef.current = setTimeout(() => {
        video.removeEventListener('seeked', handleSeeked);
        seekTimeoutRef.current = null;
        isSeeking.current = false;
        if (pendingTimeRef.current !== null) {
          const next = pendingTimeRef.current;
          pendingTimeRef.current = null;
          doSeekRef.current(next);
        }
      }, 1500);

      video.addEventListener('seeked', handleSeeked);
      try {
        video.currentTime = targetQuantizedTime;
      } catch (err) {
        console.warn('Failed to set video.currentTime:', err);
        video.removeEventListener('seeked', handleSeeked);
        if (seekTimeoutRef.current) {
          clearTimeout(seekTimeoutRef.current);
          seekTimeoutRef.current = null;
        }
        isSeeking.current = false;
      }
    },
    [isReady, videoUrl, captureFrame, saveCachedFrame]
  );

  useEffect(() => {
    doSeekRef.current = doSeek;
    if (isReady && pendingTimeRef.current !== null) {
      const next = pendingTimeRef.current;
      pendingTimeRef.current = null;
      doSeek(next);
    }
  }, [doSeek, isReady]);

  // 初始化 seek 防抖调用器，卸载时取消
  useEffect(() => {
    const debounced = debounce((targetTime: number) => {
      doSeekRef.current(targetTime);
    }, THROTTLE_MS);
    debouncedSeekRef.current = debounced;

    return () => {
      debounced.cancel();
      debouncedSeekRef.current = null;
    };
  }, []);

  // 响应量化时间变化与显隐状态，仅在可见且目标时间桶变化时调度 seek
  useEffect(() => {
    if (!visible) {
      debouncedSeekRef.current?.cancel();
      return;
    }

    // 缓存命中：立即展示，无需 seek，并取消挂起的防抖请求
    const cached = getVideoFrameCache(videoUrl).get(quantizedTime);
    if (cached) {
      debouncedSeekRef.current?.cancel();
      setThumbnailSrc(cached);
      return;
    }

    // 与上次 seek 目标相同，无需重复
    if (quantizedTime === lastSeekTimeRef.current && isSeeking.current) {
      return;
    }

    // 正在 seek 中，排队等待
    if (isSeeking.current) {
      pendingTimeRef.current = quantizedTime;
      return;
    }

    // 防抖调度 seek 请求
    debouncedSeekRef.current?.(quantizedTime);

    return () => {
      debouncedSeekRef.current?.cancel();
    };
  }, [quantizedTime, videoUrl, visible]);

  if (!visible) {
    return null;
  }

  // 计算缩略图位置（居中于悬浮位置，并限制不超出容器边界）
  const clampedLeft = Math.max(0, Math.min(position, containerWidth));

  return (
    <div
      className="absolute -translate-x-1/2 pointer-events-none select-none z-50"
      style={{
        left: `${clampedLeft}px`,
        bottom: '22px',
      }}
    >
      {/* 缩略图容器 */}
      <div
        className={cn(
          'rounded-lg overflow-hidden',
          'bg-surface shadow-card backdrop-blur-sm',
          'transition-opacity duration-150',
          thumbnailSrc ? 'opacity-100' : 'opacity-60'
        )}
        style={{ width: thumbSize.width, height: thumbSize.height }}
      >
        {thumbnailSrc ? (
          <img src={thumbnailSrc} alt="" className="w-full h-full object-cover" draggable={false} />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-surface">
            <div className="size-4 rounded-full border-2 border-foreground/30 border-t-foreground/80 animate-spin" />
          </div>
        )}
      </div>

      {/* 时间标签 */}
      <div className="mt-1 flex justify-center">
        <span
          className={cn(
            'px-2 py-0.5 rounded-md text-[11px] font-semibold',
            'bg-surface border border-border shadow-card text-foreground/80'
          )}
        >
          {formatTime(quantizedTime)}
        </span>
      </div>
    </div>
  );
};
