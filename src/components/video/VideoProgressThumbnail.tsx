import React, { useRef, useEffect, useState, useCallback } from 'react';
import { cn } from '@/utils/cn';
import { formatTime } from '@/utils/time';
import { debounce } from '@/utils/common';
import {
  THUMB_BASE_WIDTH,
  THUMB_MAX_HEIGHT,
  MAX_CACHE_SIZE,
  globalThumbSizeCache,
  OffscreenDecoderEntry,
  acquireOffscreenDecoder,
  scheduleOffscreenDecoderRelease,
  getVideoFrameCache,
} from '@/services/progressThumbnailCache';

interface VideoProgressThumbnailProps {
  /** 视频源 URL（与主播放器共享同一 Object URL 或 Tauri 流式 URL） */
  videoUrl: string;
  /** 稳定的视频缓存标识（优先传 videoId，避免 Web 端 Blob URL 变化导致缓存失效） */
  cacheKey?: string;
  /** 要预览解码的绝对时间（秒） */
  hoverTime: number;
  /** 标签展示的时间（秒，片段模式下为相对时间；未传时回退至 hoverTime） */
  displayTime?: number;
  /** 悬浮框水平像素位置（相对于进度条容器） */
  position: number;
  /** 进度条容器宽度，用于边界限制 */
  containerWidth: number;
  /** 当前是否处于悬停显示状态 */
  visible?: boolean;
}

/** 时间量化精度（秒），将 hover 时间向下取整到此精度 */
const TIME_QUANTUM = 1;

/** seek 节流间隔（毫秒） */
const THROTTLE_MS = 70;

/**
 * 视频进度条缩略图预览组件
 *
 * 使用可跨控制栏显隐周期复用的离屏 <video> + <canvas> 按需捕获视频帧，
 * 并通过基于稳定 videoId 的模块级 LRU 缓存 + 节流 seek 减少重复磁盘读取。
 */
export const VideoProgressThumbnail: React.FC<VideoProgressThumbnailProps> = ({
  videoUrl,
  cacheKey,
  hoverTime,
  displayTime,
  position,
  containerWidth,
  visible = true,
}) => {
  const effectiveCacheKey = cacheKey || videoUrl;
  const decoderRef = useRef<OffscreenDecoderEntry | null>(null);
  const lastSeekTimeRef = useRef<number>(-1);
  const debouncedSeekRef = useRef<(((time: number) => void) & { cancel: () => void }) | null>(null);
  const seekTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isSeeking = useRef(false);
  const pendingTimeRef = useRef<number | null>(null);

  const quantizedTime = Math.floor(hoverTime / TIME_QUANTUM) * TIME_QUANTUM;

  const [thumbnailSrc, setThumbnailSrc] = useState<string | null>(
    () => getVideoFrameCache(effectiveCacheKey).get(quantizedTime) ?? null
  );
  const [isReady, setIsReady] = useState(false);
  const [thumbSize, setThumbSize] = useState(
    () => globalThumbSizeCache.get(effectiveCacheKey) ?? { width: THUMB_BASE_WIDTH, height: 90 }
  );

  // 获取或复用离屏 video 和 canvas，卸载时延迟回收而非立即销毁
  useEffect(() => {
    const cachedSize = globalThumbSizeCache.get(effectiveCacheKey);
    if (cachedSize) {
      setThumbSize(cachedSize);
    }

    const entry = acquireOffscreenDecoder(effectiveCacheKey, videoUrl);
    decoderRef.current = entry;
    const { video, canvas } = entry;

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
        globalThumbSizeCache.set(effectiveCacheKey, nextSize);
        setThumbSize(nextSize);
      }
      entry.isReady = true;
      setIsReady(true);
    };

    if (entry.isReady || video.readyState >= 1) {
      handleLoaded();
    } else {
      setIsReady(false);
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
      decoderRef.current = null;
      debouncedSeekRef.current?.cancel();
      scheduleOffscreenDecoderRelease(entry);
    };
  }, [effectiveCacheKey, videoUrl]);

  // 将当前 video 帧绘制到 canvas 并返回 data URL
  const captureFrame = useCallback((): string | null => {
    const entry = decoderRef.current;
    if (!entry || entry.video.readyState < 2) return null;

    try {
      const ctx = entry.canvas.getContext('2d');
      if (!ctx) return null;

      ctx.drawImage(entry.video, 0, 0, entry.canvas.width, entry.canvas.height);
      return entry.canvas.toDataURL('image/jpeg', 0.7);
    } catch (err) {
      console.warn('Failed to capture frame from video canvas:', err);
      return null;
    }
  }, []);

  /**
   * LRU 写入并淘汰最早插入的 key
   * @param time 量化后的时间戳（秒）
   * @param dataUrl 缩略图 Data URL
   */
  const saveCachedFrame = useCallback(
    (time: number, dataUrl: string) => {
      const cache = getVideoFrameCache(effectiveCacheKey);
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
    [effectiveCacheKey]
  );

  const doSeekRef = useRef<(time: number) => void>(() => {});

  /**
   * 实际执行 seek 并在完成后捕获帧
   * @param targetQuantizedTime 目标量化时间戳（秒）
   */
  const doSeek = useCallback(
    (targetQuantizedTime: number) => {
      const entry = decoderRef.current;
      if (!entry) return;
      const { video } = entry;

      // 如果尚未准备好元数据，记录待 seek 的时间，等 handleLoaded 触发时处理
      if (!isReady) {
        pendingTimeRef.current = targetQuantizedTime;
        return;
      }

      // 已缓存则直接使用
      const cached = getVideoFrameCache(effectiveCacheKey).get(targetQuantizedTime);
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
    [isReady, effectiveCacheKey, captureFrame, saveCachedFrame]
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
    const cached = getVideoFrameCache(effectiveCacheKey).get(quantizedTime);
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
  }, [quantizedTime, effectiveCacheKey, visible]);

  // 切换视频源时重置上一视频的缩略图帧，避免跨视频闪现旧画面
  useEffect(() => {
    setThumbnailSrc(getVideoFrameCache(effectiveCacheKey).get(quantizedTime) ?? null);
    // 仅在切换视频缓存键时执行重置，普通 hover 移动保留上一帧直至新帧捕获完成以消除闪烁
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveCacheKey]);

  // 计算缩略图水平位置（居中于悬浮点，并按缩略图半宽约束在容器边界内防止被裁切）
  const halfWidth = thumbSize.width / 2;
  const clampedLeft =
    containerWidth > thumbSize.width
      ? Math.max(halfWidth, Math.min(position, containerWidth - halfWidth))
      : containerWidth > 0
        ? containerWidth / 2
        : position;

  // 标签展示时间：优先使用相对展示时间，确保与控制栏显示一致
  const labelTime = displayTime !== undefined ? displayTime : hoverTime;

  return (
    <div
      aria-hidden={!visible}
      className={cn(
        'pointer-events-none absolute z-50 -translate-x-1/2 select-none',
        'transition-[opacity,translate] duration-150 ease-out motion-reduce:transition-none',
        visible ? 'translate-y-0 opacity-100' : 'translate-y-1.5 opacity-0'
      )}
      style={{
        left: `${clampedLeft}px`,
        bottom: '34px',
      }}
    >
      {/* 一体化缩略图画框（时间标签内嵌于底部渐变衬底，消除双层割裂感） */}
      <div
        className={cn(
          'relative overflow-hidden rounded-xl',
          'bg-surface border-border/60 ring-foreground/[0.08] shadow-floating border ring-1 ring-inset'
        )}
        style={{ width: thumbSize.width, height: thumbSize.height }}
      >
        {thumbnailSrc ? (
          <img
            src={thumbnailSrc}
            alt=""
            className="h-full w-full object-cover"
            draggable={false}
          />
        ) : (
          <div className="bg-surface-hover/70 flex h-full w-full items-center justify-center">
            <div className="border-foreground/20 border-t-foreground/70 size-4 animate-spin rounded-full border-2 motion-reduce:animate-none" />
          </div>
        )}

        {/* 底部渐变暗角衬底 + 内嵌时间文本，保证任意画面亮度下的高对比可读性 */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-black/80 via-black/35 to-transparent px-2 pt-5 pb-1.5">
          <span className="text-[11px] leading-none font-medium tracking-wide text-white tabular-nums drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]">
            {formatTime(labelTime)}
          </span>
        </div>
      </div>
    </div>
  );
};
