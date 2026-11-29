import React, { useRef, useState, useCallback, useEffect } from 'react';
import { formatTime } from '@/utils/time';
import { cn } from '@/utils/cn';
import { throttle } from '@/utils/common';
import { VideoProgressThumbnail } from '@/components/video/VideoProgressThumbnail';

/** 拖拽进度条时主视频 seek 的节流间隔（毫秒） */
const SCRUB_SEEK_THROTTLE_MS = 80;

interface VideoProgressBarProps {
  currentTime: number;
  duration: number;
  onSeek: (targetTime: number) => void;
  // 片段模式的可选偏移量（用于显示相对时间）
  startTimeOffset?: number;
  clipDuration?: number;
  /** 视频源 URL，传入后启用悬停缩略图预览 */
  videoUrl?: string | null;
  /** 稳定的视频缓存标识（优先传 videoId） */
  videoCacheKey?: string;
}

export const VideoProgressBar: React.FC<VideoProgressBarProps> = ({
  currentTime,
  duration,
  onSeek,
  startTimeOffset = 0,
  clipDuration,
  videoUrl,
  videoCacheKey,
}) => {
  const barRef = useRef<HTMLDivElement>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const onSeekRef = useRef(onSeek);
  const throttledSeekRef = useRef<
    (((time: number) => void) & { cancel: () => void; flush: () => void }) | null
  >(null);

  const [isDragging, setIsDragging] = useState(false);
  const [dragRelativeTime, setDragRelativeTime] = useState<number | null>(null);
  const [hoverPosition, setHoverPosition] = useState<number | null>(null);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hasHovered, setHasHovered] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);

  useEffect(() => {
    onSeekRef.current = onSeek;
  }, [onSeek]);

  useEffect(() => {
    const throttled = throttle(
      (targetTime: number) => {
        onSeekRef.current(targetTime);
      },
      SCRUB_SEEK_THROTTLE_MS,
      { leading: true, trailing: true }
    );
    throttledSeekRef.current = throttled;

    return () => {
      throttled.cancel();
      throttledSeekRef.current = null;
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  // 有效边界计算
  const totalLength = clipDuration !== undefined && clipDuration > 0 ? clipDuration : duration;
  const relativeTime =
    clipDuration !== undefined
      ? Math.max(0, Math.min(currentTime - startTimeOffset, totalLength))
      : currentTime;

  // 拖拽时即时使用内部 dragRelativeTime，确保滑块圆点与进度填充柱 100% 毫无延迟完全同步
  const rawTime = isDragging && dragRelativeTime !== null ? dragRelativeTime : relativeTime;
  const activeRelativeTime = Math.max(0, Math.min(totalLength, rawTime));

  // 滑块圆点与进度填充柱百分比 (0% ~ 100%)
  const percentage = totalLength > 0 ? (activeRelativeTime / totalLength) * 100 : 0;

  const calculateTargetTime = useCallback(
    (
      e: React.MouseEvent | MouseEvent
    ): { relativeTime: number; absoluteTime: number; position: number; width: number } => {
      if (!barRef.current || totalLength <= 0) {
        return { relativeTime: 0, absoluteTime: startTimeOffset, position: 0, width: 0 };
      }
      const rect = barRef.current.getBoundingClientRect();
      const clickX = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
      const ratio = rect.width > 0 ? clickX / rect.width : 0;
      const calcRelativeTime = Math.max(0, Math.min(totalLength, ratio * totalLength));
      return {
        relativeTime: calcRelativeTime,
        absoluteTime: startTimeOffset + calcRelativeTime,
        position: clickX,
        width: rect.width,
      };
    },
    [totalLength, startTimeOffset]
  );

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    dragCleanupRef.current?.();
    setIsDragging(true);
    if (!hasHovered) setHasHovered(true);
    const target = calculateTargetTime(e);
    setDragRelativeTime(target.relativeTime);
    setHoverPosition(target.position);
    setHoverTime(target.relativeTime);
    setContainerWidth(target.width);
    onSeek(target.absoluteTime);

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const moveTarget = calculateTargetTime(moveEvent);
      setDragRelativeTime(moveTarget.relativeTime);
      setHoverPosition(moveTarget.position);
      setHoverTime(moveTarget.relativeTime);
      setContainerWidth(moveTarget.width);
      throttledSeekRef.current?.(moveTarget.absoluteTime);
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('blur', handleMouseUp);
      dragCleanupRef.current = null;
    };

    const handleMouseUp = (upEvent: MouseEvent | FocusEvent) => {
      throttledSeekRef.current?.flush();
      setIsDragging(false);
      setDragRelativeTime(null);
      cleanup();

      // 拖拽结束后若指针已不在进度条区域内，同步收起预览态
      if (
        !('target' in upEvent) ||
        !(upEvent.target instanceof Node) ||
        !barRef.current?.contains(upEvent.target)
      ) {
        setHoverPosition(null);
        setHoverTime(null);
      }
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('blur', handleMouseUp);
  };

  const handleMouseMoveOver = (e: React.MouseEvent) => {
    if (isDragging || !barRef.current || totalLength <= 0) return;
    const rect = barRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    const ratio = rect.width > 0 ? x / rect.width : 0;
    if (!hasHovered) setHasHovered(true);
    setHoverPosition(x);
    setHoverTime(ratio * totalLength);
    setContainerWidth(rect.width);
  };

  const handleMouseLeave = () => {
    if (!isDragging) {
      setHoverPosition(null);
      setHoverTime(null);
    }
  };

  // 是否处于悬停或拖拽激活态
  const isInteractive = isDragging || hoverPosition !== null;
  // 悬停位置对应的进度百分比（用于渲染幽灵预览轨与游标细线）
  const hoverPercentage =
    hoverPosition !== null && containerWidth > 0
      ? Math.max(0, Math.min(100, (hoverPosition / containerWidth) * 100))
      : null;

  // 是否展示缩略图预览（需要 videoUrl 存在且处于悬停或拖拽态）
  const showThumbnail = !!videoUrl && hoverPosition !== null && hoverTime !== null;
  // 缩略图解码使用的绝对时间 = startTimeOffset + 相对 hoverTime
  const thumbnailAbsoluteTime = hoverTime !== null ? startTimeOffset + hoverTime : 0;
  // 无缩略图时的纯文字时间胶囊安全边界（避免贴边溢出）
  const clampedFallbackLeft =
    hoverPosition !== null && containerWidth > 48
      ? Math.max(24, Math.min(hoverPosition, containerWidth - 24))
      : (hoverPosition ?? 0);

  return (
    <div
      ref={barRef}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMoveOver}
      onMouseLeave={handleMouseLeave}
      className="group relative flex h-7 flex-1 cursor-pointer items-center py-2"
    >
      {/* 进度条背景轨道：静默纤细、悬停/拖拽平滑增厚，仅高度参与过渡 */}
      <div
        className={cn(
          'bg-foreground/15 relative w-full overflow-hidden rounded-full transition-[height] duration-150 ease-out motion-reduce:transition-none',
          isInteractive ? 'h-1.5' : 'h-1 group-hover:h-1.5'
        )}
      >
        {/* 悬停幽灵预览段：指示鼠标指向的目标进度位置 */}
        {hoverPercentage !== null && (
          <div
            className="bg-foreground/20 pointer-events-none absolute inset-y-0 left-0 rounded-full transition-none"
            style={{ width: `${hoverPercentage}%` }}
          />
        )}

        {/* 已播放进度填充柱（零延迟即时响应） */}
        <div
          className="bg-foreground/90 group-hover:bg-foreground relative z-1 h-full rounded-full transition-colors duration-150"
          style={{ width: `${percentage}%` }}
        />

        {/* 悬停细微游标刻度线（非拖拽时锚定上方缩略图位置） */}
        {!isDragging && hoverPercentage !== null && (
          <div
            className="bg-foreground/45 pointer-events-none absolute inset-y-0 z-[2] w-[2px] -translate-x-1/2 rounded-full"
            style={{ left: `${hoverPercentage}%` }}
          />
        )}
      </div>

      {/* 进度滑块圆点：静默态克制隐藏，悬停/拖拽平滑浮现，GPU 合成层避免亚像素椭圆变形 */}
      <div
        className="pointer-events-none absolute top-1/2 h-0 w-0 z-10"
        style={{ left: `${percentage}%` }}
      >
        <div
          className={cn(
            'bg-foreground absolute -top-1.75 -left-1.75 size-3.5 rounded-full',
            'shadow-[0_1px_4px_rgba(0,0,0,0.28)]',
            'transition-[scale,opacity,box-shadow] duration-150 ease-out motion-reduce:transition-none',
            isDragging
              ? 'ring-foreground/22 scale-115 opacity-100 ring-4'
              : isInteractive
                ? 'ring-surface/85 scale-100 opacity-100 ring-2'
                : 'ring-surface/85 scale-50 opacity-0 ring-2 group-hover:scale-100 group-hover:opacity-100'
          )}
          style={{ transform: 'translateZ(0)' }}
        />
      </div>

      {/* 悬停/拖拽缩略图预览（离屏解码器跨显隐周期复用，避免频繁重载） */}
      {videoUrl && hasHovered && (
        <VideoProgressThumbnail
          videoUrl={videoUrl}
          cacheKey={videoCacheKey}
          hoverTime={thumbnailAbsoluteTime}
          displayTime={hoverTime ?? 0}
          position={hoverPosition ?? 0}
          containerWidth={containerWidth}
          visible={showThumbnail}
        />
      )}

      {/* 无 videoUrl 时降级为精致时间胶囊 */}
      {!videoUrl && hoverPosition !== null && hoverTime !== null && (
        <div
          className="bg-surface/95 border-border/60 shadow-floating text-foreground pointer-events-none absolute -top-8 -translate-x-1/2 rounded-full border px-2.5 py-0.5 text-[11px] font-medium tabular-nums select-none"
          style={{ left: `${clampedFallbackLeft}px` }}
        >
          {formatTime(hoverTime)}
        </div>
      )}
    </div>
  );
};
