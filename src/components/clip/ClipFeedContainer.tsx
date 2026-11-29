import React, { useState, useRef, useEffect, useCallback } from 'react';
import { ShuffleItem } from '@/types/clip';
import { ShuffleQueue } from '@/services/shuffle';
import { VideoPlayer } from '@/components/video/VideoPlayer';
import { EmptyState } from '@/components/video/EmptyState';
import { usePlayerStore } from '@/stores/playerStore';
import { toggleFullscreen } from '@/utils/fullscreen';
import { cn } from '@/utils/cn';
import { debounce, throttle } from '@/utils/common';

/** -------------------------------------------------------------
 *  手势、阈值与动画相关配置常量
 * ------------------------------------------------------------*/

/** 鼠标滚轮单格防抖冷却时长（ms），防止滚轮连续滚动过快跳过多集 */
const MOUSE_WHEEL_THROTTLE_MS = 380;

/** 传统物理鼠标滚轮判定：标准物理步长（100 或 120 像素刻度） */
const MOUSE_WHEEL_STANDARD_STEPS = [100, 120] as const;

export interface MediaSourceData {
  file?: File | null;
  src?: string | null;
}

interface ClipFeedContainerProps {
  shuffleQueue: ShuffleQueue;
  /** 队列版本号（队列全量重洗时递增，用于触发预加载与位置同步） */
  queueVersion?: number;
  loadMediaSource: (item: ShuffleItem) => Promise<MediaSourceData | null>;
  initialIndex?: number;
  initialTime?: number;
  onCurrentTimeChange?: (time: number) => void;
  onCurrentClipChange?: (item: ShuffleItem | null) => void;
  /** 在文件管理器中打开视频所在目录（仅 Tauri 环境） */
  onRevealInExplorer?: (item: ShuffleItem) => void;
  /** 跳转到视频详情页编辑当前片段 */
  onGoToVideoDetail?: (item: ShuffleItem, currentTime: number) => void;
  /** 刷新重看回调（已看完当前片段列表时触发） */
  onRefresh?: () => void;
}

/**
 * 识别是否为物理鼠标滚轮单格滚动（区别于触控板连续手势）。
 * 触控板手势放行由原生 CSS Scroll Snap 处理；物理鼠标滚轮单格则拦截并触发翻页。
 */
function isPhysicalMouseWheel(e: WheelEvent): boolean {
  if (e.deltaMode !== 0) return true;
  if (e.deltaX !== 0) return false;

  const anyEvent = e as WheelEvent & { wheelDeltaY?: number; wheelDelta?: number };
  const wheelDelta = anyEvent.wheelDeltaY ?? anyEvent.wheelDelta;
  if (typeof wheelDelta === 'number' && wheelDelta !== 0 && Math.abs(wheelDelta) % 120 === 0) {
    const absY = Math.abs(e.deltaY);
    for (const step of MOUSE_WHEEL_STANDARD_STEPS) {
      if (absY % step === 0 && absY > 0) return true;
    }
  }

  return false;
}

/**
 * TikClip 虚拟流式视频容器组件。
 * 1. 确定性序列平铺 + CSS Scroll Snap：通过原生吸附保持丝滑过渡，消除回弹抖动；
 * 2. 稳定的 DOM 实例映射：每个视频项保持自身独立的 Key，首帧渲染与实际播放画面 100% 保持一致；
 * 3. 触控板与鼠标滚轮双通道分流：触控板原生硬件级跟手，鼠标滚轮防抖平滑切页；
 * 4. 纯 scrollend 驱动状态结算：滑动彻底停稳就位后再切换激活项与触发播放。
 */
export const ClipFeedContainer: React.FC<ClipFeedContainerProps> = ({
  shuffleQueue,
  queueVersion = 0,
  loadMediaSource,
  initialIndex = 0,
  initialTime,
  onCurrentTimeChange,
  onCurrentClipChange,
  onRevealInExplorer,
  onGoToVideoDetail,
  onRefresh,
}) => {
  const { clipsFitMode, toggleClipsFitMode } = usePlayerStore();
  const containerRef = useRef<HTMLDivElement>(null);

  // 安全约束初始索引：若超出有效片段范围（>= totalCount），强制回退至第 0 项，杜绝误停在末尾提示卡片
  const safeInitialIndex =
    initialIndex >= shuffleQueue.totalCount && shuffleQueue.totalCount > 0
      ? 0
      : Math.max(0, initialIndex);

  const [currentIndex, setCurrentIndex] = useState(safeInitialIndex);
  const currentIndexRef = useRef(currentIndex);

  const [maxRenderedIndex, setMaxRenderedIndex] = useState(() => Math.max(safeInitialIndex + 3, 3));
  const [, setContainerHeight] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // 引用与标志：记录容器上一已知高度、初次挂载状态、尺寸变更防抖状态、程序化翻页预期索引等
  const prevHeightRef = useRef<number>(0);
  const isInitialMountedRef = useRef<boolean>(false);
  const isResizingRef = useRef<boolean>(false);
  const initialIndexRef = useRef<number>(safeInitialIndex);
  const pendingTargetIndexRef = useRef<number | null>(null);

  // 媒体源状态映射：videoId -> MediaSourceData（按视频 ID 共享并随滑动窗口淘汰）
  const [mediaMap, setMediaMap] = useState<Record<string, MediaSourceData>>({});

  // 保持最新 mediaMap 引用，供异步预加载回调读取最新映射
  const mediaMapRef = useRef(mediaMap);
  useEffect(() => {
    mediaMapRef.current = mediaMap;
  }, [mediaMap]);

  // 正在请求中的视频 ID 集合，避免重复并发发起相同视频的加载
  const loadingVideoIdsRef = useRef<Set<string>>(new Set());

  // 尺寸变更防抖实例引用
  const endResizingRef = useRef<((() => void) & { cancel: () => void }) | null>(null);

  // 组件挂载时初始化尺寸变更防抖实例，卸载时清理
  useEffect(() => {
    const debounced = debounce(() => {
      isResizingRef.current = false;
    }, 200);
    endResizingRef.current = debounced;

    return () => {
      debounced.cancel();
      endResizingRef.current = null;
    };
  }, []);

  // 同步当前索引到 Ref 供事件监听读取
  useEffect(() => {
    currentIndexRef.current = currentIndex;
  }, [currentIndex]);

  // 当外部洗牌队列缩容导致当前索引严格超出有效范围（含末尾提示卡 totalCount）时，自适应重置回首项
  useEffect(() => {
    if (currentIndexRef.current > shuffleQueue.totalCount && shuffleQueue.totalCount > 0) {
      pendingTargetIndexRef.current = null;
      currentIndexRef.current = 0;
      setCurrentIndex(0);
      setMaxRenderedIndex(3);
      shuffleQueue.setIndex(0);
      containerRef.current?.scrollTo({ top: 0, behavior: 'instant' });
      const firstItem = shuffleQueue.getItemAt(0);
      if (firstItem) {
        onCurrentClipChange?.(firstItem);
      }
    }
  }, [onCurrentClipChange, shuffleQueue, shuffleQueue.totalCount]);

  // 当外部全量重洗队列（如刷新重看或异常兜底重建）时，将视口与索引同步回首项
  const prevQueueVersionRef = useRef(queueVersion);
  useEffect(() => {
    if (prevQueueVersionRef.current === queueVersion) {
      return;
    }
    prevQueueVersionRef.current = queueVersion;
    pendingTargetIndexRef.current = null;
    currentIndexRef.current = 0;
    setCurrentIndex(0);
    setMaxRenderedIndex(3);
    containerRef.current?.scrollTo({ top: 0, behavior: 'instant' });
  }, [queueVersion]);

  // 标记尺寸变更（全屏切换/窗口缩放）中，暂时静默滚动结算，防止过渡帧误触发跳集
  const markResizing = useCallback(() => {
    isResizingRef.current = true;
    endResizingRef.current?.();
  }, []);

  // 视口尺寸监听与同步：容器高度变更时自动按当前片段索引重算滚动偏移量，防止全屏或缩放时误切视频
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleResize = () => {
      const newHeight = container.clientHeight;
      if (!newHeight || newHeight <= 0) return;

      const oldHeight = prevHeightRef.current;
      prevHeightRef.current = newHeight;
      setContainerHeight(newHeight);

      // 初次挂载：若有指定非 0 起始索引则执行初始定位
      if (!isInitialMountedRef.current) {
        isInitialMountedRef.current = true;
        if (initialIndexRef.current > 0) {
          container.scrollTo({
            top: initialIndexRef.current * newHeight,
            behavior: 'instant' as ScrollBehavior,
          });
        }
        return;
      }

      // 后续尺寸变更（全屏、退出全屏、窗口缩放）：立即同步滚动位置到当前播放片段
      if (oldHeight > 0 && Math.abs(oldHeight - newHeight) > 1) {
        markResizing();
        container.scrollTo({
          top: currentIndexRef.current * newHeight,
          behavior: 'instant' as ScrollBehavior,
        });
      }
    };

    handleResize();
    const observer = new ResizeObserver(handleResize);
    observer.observe(container);

    return () => {
      observer.disconnect();
      endResizingRef.current?.cancel();
    };
  }, [markResizing]);

  /**
   * 后台异步预加载当前项及前后相邻项（前后各 1 项）的视频媒体源，
   * 按 video.id 共享缓存并在滑出窗口后释放不再使用的 Blob URL
   */
  useEffect(() => {
    const preloadIndices = [currentIndex, currentIndex + 1, currentIndex - 1].filter(
      (idx) => idx >= 0 && idx < shuffleQueue.totalCount
    );

    const activeVideoIds = new Set<string>();
    const itemsToLoad: ShuffleItem[] = [];

    for (const idx of preloadIndices) {
      const item = shuffleQueue.getItemAt(idx);
      if (!item) continue;

      const videoId = item.video.id;
      activeVideoIds.add(videoId);
      if (!mediaMapRef.current[videoId] && !loadingVideoIdsRef.current.has(videoId)) {
        itemsToLoad.push(item);
      }
    }

    // 清理滑出活跃窗口（前/中/后）的媒体源缓存
    setMediaMap((prev) => {
      let changed = false;
      const next: Record<string, MediaSourceData> = {};
      for (const [vid, entry] of Object.entries(prev)) {
        if (activeVideoIds.has(vid)) {
          next[vid] = entry;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    for (const item of itemsToLoad) {
      const videoId = item.video.id;
      if (loadingVideoIdsRef.current.has(videoId)) continue;
      loadingVideoIdsRef.current.add(videoId);

      void (async () => {
        try {
          const source = await loadMediaSource(item);
          if (!source) return;

          // Web 端若已拿到 File 对象，立即释放适配器创建的临时 Blob URL，交由 VideoPlayer 统一管理生命周期
          if (source.file && source.src?.startsWith('blob:')) {
            URL.revokeObjectURL(source.src);
          }

          const normalizedSource: MediaSourceData = source.file
            ? { file: source.file, src: null }
            : { src: source.src ?? null };

          // 若加载完成时该视频已不在活跃窗口内，直接丢弃
          const latestWindow = [
            currentIndexRef.current,
            currentIndexRef.current + 1,
            currentIndexRef.current - 1,
          ];
          const stillNeeded = latestWindow.some(
            (idx) => shuffleQueue.getItemAt(idx)?.video.id === videoId
          );
          if (!stillNeeded) {
            return;
          }

          setMediaMap((prev) => {
            if (prev[videoId]) return prev;
            return {
              ...prev,
              [videoId]: normalizedSource,
            };
          });
        } catch (err) {
          console.warn(`Failed to preload media for video ${videoId}:`, err);
        } finally {
          loadingVideoIdsRef.current.delete(videoId);
        }
      })();
    }
  }, [currentIndex, loadMediaSource, queueVersion, shuffleQueue, shuffleQueue.totalCount]);

  // 滚动吸附完成结算
  const handleScrollSettle = useCallback(() => {
    // 处于全屏切换或窗口缩放中时忽略滚动结算，防止过渡帧导致跳集
    if (isResizingRef.current) return;

    const container = containerRef.current;
    if (!container) return;

    pendingTargetIndexRef.current = null;
    const h = container.clientHeight || 1;
    const maxIdx = shuffleQueue.totalCount;
    const targetIdx = Math.min(maxIdx, Math.max(0, Math.round(container.scrollTop / h)));

    if (targetIdx !== currentIndexRef.current) {
      currentIndexRef.current = targetIdx;
      setCurrentIndex(targetIdx);
      shuffleQueue.setIndex(targetIdx);
      setMaxRenderedIndex((prev) => Math.max(prev, targetIdx + 3));

      const activeItem = shuffleQueue.getItemAt(targetIdx);
      if (activeItem) {
        onCurrentClipChange?.(activeItem);
      } else if (targetIdx === shuffleQueue.totalCount) {
        onCurrentClipChange?.(null);
      }
    }
  }, [onCurrentClipChange, shuffleQueue]);

  // 程序化切换至下一个片段或末尾已看完卡片
  const triggerNext = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;

    const baseIdx = pendingTargetIndexRef.current ?? currentIndexRef.current;
    const maxIdx = shuffleQueue.totalCount;
    if (baseIdx >= maxIdx) return;

    const nextIdx = baseIdx + 1;
    pendingTargetIndexRef.current = nextIdx;
    setMaxRenderedIndex((prev) => Math.max(prev, nextIdx + 3));
    const h = container.clientHeight || 1;
    container.scrollTo({ top: nextIdx * h, behavior: 'smooth' });
  }, [shuffleQueue.totalCount]);

  // 程序化切换至上一个片段
  const triggerPrevious = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;

    const baseIdx = pendingTargetIndexRef.current ?? currentIndexRef.current;
    if (baseIdx <= 0) return;

    const prevIdx = Math.max(0, baseIdx - 1);
    pendingTargetIndexRef.current = prevIdx;
    const h = container.clientHeight || 1;
    container.scrollTo({ top: prevIdx * h, behavior: 'smooth' });
  }, []);

  // 当处于末尾已看完提示卡片时，监听键盘向上键与全局多媒体上一曲事件以返回上一片段
  useEffect(() => {
    if (currentIndex !== shuffleQueue.totalCount) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'ArrowUp') {
        e.preventDefault();
        triggerPrevious();
      }
    };

    const handleMediaPrevious = () => {
      triggerPrevious();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('tik-clip:media-previous', handleMediaPrevious);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('tik-clip:media-previous', handleMediaPrevious);
    };
  }, [currentIndex, shuffleQueue.totalCount, triggerPrevious]);

  /**
   * 传统鼠标滚轮独立分流拦截处理
   */
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // 鼠标滚轮单格翻页节流调度器（前置节流，冷却期间丢弃快速滚轮事件）
    const throttledWheelNavigate = throttle(
      (deltaY: number) => {
        if (deltaY > 0) {
          triggerNext();
        } else {
          triggerPrevious();
        }
      },
      MOUSE_WHEEL_THROTTLE_MS,
      { leading: true, trailing: false }
    );

    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.deltaY === 0 || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) {
        return;
      }

      if (isPhysicalMouseWheel(e)) {
        e.preventDefault();
        throttledWheelNavigate(e.deltaY);
      }
      // 触控板手势放行至原生 CSS Scroll Snap 处理
    };

    container.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      container.removeEventListener('wheel', handleWheel);
      throttledWheelNavigate.cancel();
    };
  }, [triggerNext, triggerPrevious]);

  /**
   * 监听原生 scrollend 事件，并在不支持 scrollend 的环境使用防抖 scroll 兜底结算
   */
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const supportsScrollEnd = 'onscrollend' in window;
    const debouncedSettle = debounce(() => {
      handleScrollSettle();
    }, 150);

    const onScrollEnd = () => {
      debouncedSettle.cancel();
      handleScrollSettle();
    };

    const onScroll = () => {
      if (!supportsScrollEnd) {
        debouncedSettle();
      }
    };

    if (supportsScrollEnd) {
      container.addEventListener('scrollend', onScrollEnd);
    } else {
      container.addEventListener('scroll', onScroll, { passive: true });
    }

    return () => {
      debouncedSettle.cancel();
      container.removeEventListener('scrollend', onScrollEnd);
      container.removeEventListener('scroll', onScroll);
    };
  }, [handleScrollSettle]);

  // 全屏切换
  const handleToggleFullscreen = useCallback(() => {
    markResizing();
    toggleFullscreen(containerRef.current);
  }, [markResizing]);

  // 全屏状态监听
  useEffect(() => {
    const handleFullscreenChange = () => {
      markResizing();
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, [markResizing]);

  // 刷新重看处理：重置容器滚动位置与当前索引，并触发外部重新洗牌
  const handleRefresh = useCallback(() => {
    pendingTargetIndexRef.current = null;
    currentIndexRef.current = 0;
    setCurrentIndex(0);
    setMaxRenderedIndex(3);
    containerRef.current?.scrollTo({ top: 0, behavior: 'instant' });
    onRefresh?.();
  }, [onRefresh]);

  const totalCount = shuffleQueue.totalCount;
  const hasEndCard = totalCount > 0;
  const totalSlides = totalCount + (hasEndCard ? 1 : 0);
  const maxIndex = Math.min(maxRenderedIndex, totalSlides - 1);

  // 生成要渲染的项目索引列表
  const renderedIndices: number[] = [];
  for (let i = 0; i <= maxIndex; i++) {
    renderedIndices.push(i);
  }

  return (
    <div
      ref={containerRef}
      className={`relative w-full h-full overflow-y-scroll overflow-x-hidden select-none snap-y snap-mandatory no-scrollbar ${
        isFullscreen ? 'rounded-none' : 'rounded-3xl'
      }`}
      style={{
        scrollSnapType: 'y mandatory',
        overscrollBehaviorY: 'contain',
      }}
    >
      {renderedIndices.map((index) => {
        // 末尾已看完提示卡片
        if (index === totalCount) {
          return (
            <div
              key="end-of-feed-card"
              style={{
                scrollSnapAlign: 'start',
                scrollSnapStop: 'always',
              }}
              className={cn('relative w-full h-full shrink-0', isFullscreen ? 'pb-0' : 'pb-2')}
            >
              <div
                className={cn(
                  'w-full h-full overflow-hidden',
                  isFullscreen ? 'rounded-none' : 'rounded-3xl'
                )}
              >
                <EmptyState type="all-watched" onAction={handleRefresh} />
              </div>
            </div>
          );
        }

        const item = shuffleQueue.getItemAt(index);
        if (!item) return null;

        // 预渲染前后各 1 项（共维持 3 个播放器实例），保证滑动切换时展示真实的起始视频帧
        const isNearCurrent = Math.abs(index - currentIndex) <= 1;
        const mediaSource = mediaMap[item.video.id];
        const isActive = index === currentIndex;

        return (
          <div
            key={`${item.clip.id}-${index}`}
            style={{
              scrollSnapAlign: 'start',
              scrollSnapStop: 'always',
            }}
            className={cn('relative w-full h-full shrink-0', isFullscreen ? 'pb-0' : 'pb-2')}
          >
            {isNearCurrent ? (
              <VideoPlayer
                key={item.clip.id}
                file={mediaSource?.file}
                src={mediaSource?.src}
                startTime={item.clip.startTime}
                endTime={item.clip.endTime}
                initialTime={index === initialIndex ? initialTime : undefined}
                onCurrentTimeChange={isActive ? onCurrentTimeChange : undefined}
                onNext={triggerNext}
                onPrevious={triggerPrevious}
                hasPrevious={currentIndex > 0}
                hasNext={currentIndex < totalCount}
                showScissorsButton={false}
                enableKeyboardShortcuts={isActive}
                isPreloading={!isActive}
                fitMode={clipsFitMode}
                onToggleFitMode={toggleClipsFitMode}
                isFullscreen={isFullscreen}
                onToggleFullscreen={handleToggleFullscreen}
                onRevealInExplorer={onRevealInExplorer ? () => onRevealInExplorer(item) : undefined}
                onGoToVideoDetail={
                  onGoToVideoDetail
                    ? (currentTime) => onGoToVideoDetail(item, currentTime ?? item.clip.startTime)
                    : undefined
                }
              />
            ) : (
              <div className="w-full h-full bg-surface" />
            )}
          </div>
        );
      })}
    </div>
  );
};
