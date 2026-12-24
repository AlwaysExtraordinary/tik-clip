import React, { useRef, useState, useEffect, useLayoutEffect, useCallback, useMemo } from 'react';
import { Icon } from '@iconify/react';
import { VideoControls } from '@/components/video/VideoControls';
import { VideoAmbientBackdrop } from '@/components/video/VideoAmbientBackdrop';
import { releaseThumbnailVideoByUrl } from '@/services/progressThumbnailCache';
import { ClipProgress } from '@/components/clip/ClipProgress';
import { usePlayerStore, VideoFitMode } from '@/stores/playerStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { useTranslation } from 'react-i18next';
import { cn } from '@/utils/cn';
import { useElementFullscreen } from '@/hooks/useFullscreen';
import { useWakeLock } from '@/hooks/useWakeLock';

// 检测当前运行环境是否为 Apple WebKit（macOS/iOS WKWebView 及 Safari）
// Tauri macOS 的 WKWebView UA 不含 "Safari"，需基于 AppleWebKit 与 Apple 平台/厂商识别并排除 Chromium/Firefox
function isAppleWebKit(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  if (/Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS|Android/i.test(ua)) {
    return false;
  }
  return (
    /AppleWebKit/i.test(ua) &&
    (/Macintosh|Mac OS X|iPhone|iPad|iPod/i.test(ua) || /Apple/i.test(navigator.vendor))
  );
}

// Apple WebKit (AVFoundation) 在 playbackRate > 2 时会强制切入仅解码关键帧（I-frame）模式，
// 导致常规 GOP 视频画面卡住不动；因此 Apple WebKit 下使用 2 倍速以保证全帧流畅解码
const FAST_FORWARD_RATE = isAppleWebKit() ? 2 : 3;

interface VideoPlayerProps {
  file?: File | null;
  src?: string | null;
  /** 稳定的视频缓存标识（优先传 videoId，用于缩略图帧缓存跨次命中） */
  videoCacheKey?: string;
  startTime?: number;
  endTime?: number;
  initialTime?: number;
  /** 随机影片模式下的初始进度比例（0~1），当 initialTime 未指定且元数据就绪后按真实时长计算起点 */
  randomStartRatio?: number;
  onPrevious?: () => void;
  onNext?: () => void;
  onClipEnded?: () => void;
  showScissorsButton?: boolean;
  onCurrentTimeChange?: (time: number) => void;
  className?: string;
  hasPrevious?: boolean;
  hasNext?: boolean;
  enableKeyboardShortcuts?: boolean;
  isExiting?: boolean;
  /** 是否处于后台预加载模式（仅预解码首帧并 seek 到起始点，不自动播放声音） */
  isPreloading?: boolean;
  /** 所在页面处于保活隐藏态（暂停解码与副作用但保留当前帧缓冲，恢复可见时无缝续播） */
  isSuspended?: boolean;
  fitMode?: VideoFitMode;
  onToggleFitMode?: () => void;
  showCountdown?: boolean;
  onToggleCountdown?: () => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  /** 在文件管理器中打开视频所在目录（仅 Tauri 下可用） */
  onRevealInExplorer?: () => void;
  /** 跳转到视频详情页编辑当前片段（仅片段流页面可用） */
  onGoToVideoDetail?: (currentTime?: number) => void;
  /** 路由过渡期间首帧未解码前展示的封面底图（仅视频库/封面流跳转传入，首帧就绪后自动淡出卸载） */
  transitionCoverBlob?: Blob | null;
  /** 路由进场过渡动画期间延后挂载 <video> 与环境取色层，避免高分辨率视频首帧解码阻塞过渡帧率 */
  deferMediaLoad?: boolean;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  file,
  src,
  videoCacheKey,
  startTime,
  endTime,
  initialTime,
  randomStartRatio,
  onPrevious,
  onNext,
  onClipEnded,
  showScissorsButton = false,
  onCurrentTimeChange,
  className = '',
  hasPrevious = true,
  hasNext = true,
  enableKeyboardShortcuts = true,
  isExiting = false,
  isPreloading = false,
  isSuspended = false,
  fitMode: fitModeProp,
  onToggleFitMode,
  showCountdown: showCountdownProp,
  onToggleCountdown,
  isFullscreen: isFullscreenProp,
  onToggleFullscreen: onToggleFullscreenProp,
  onRevealInExplorer,
  onGoToVideoDetail,
  transitionCoverBlob = null,
  deferMediaLoad = false,
}) => {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [videoUrl, setVideoUrl] = useState<string | null>(() => src ?? null);
  const activeVideoUrl = deferMediaLoad ? null : videoUrl;
  // 标记首次元数据加载与起始时间定位是否已完成（用于避免片段模式从 0 字节处浪费预读）
  const [isInitialSeekDone, setIsInitialSeekDone] = useState(false);

  // 过渡封面底图状态：在视频首帧解码完成前平滑承接画面，解码完成后淡出并卸载 DOM
  const [transitionCoverUrl, setTransitionCoverUrl] = useState<string | null>(null);
  const [isFirstFrameReady, setIsFirstFrameReady] = useState(false);
  const [isTransitionCoverMounted, setIsTransitionCoverMounted] = useState(false);

  useLayoutEffect(() => {
    if (!transitionCoverBlob) {
      setTransitionCoverUrl(null);
      setIsTransitionCoverMounted(false);
      return;
    }

    const objectUrl = URL.createObjectURL(transitionCoverBlob);
    setTransitionCoverUrl(objectUrl);
    setIsFirstFrameReady(false);
    setIsTransitionCoverMounted(true);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [transitionCoverBlob]);

  // 首帧解码后等待淡出过渡完成再卸载封面层，释放模糊图层与位图资源
  useEffect(() => {
    if (!isTransitionCoverMounted || !isFirstFrameReady) return;
    const timer = setTimeout(() => {
      setIsTransitionCoverMounted(false);
    }, 320);
    return () => clearTimeout(timer);
  }, [isTransitionCoverMounted, isFirstFrameReady]);

  // 标记视频首帧已解码就绪（供封面底图淡出）
  const handleFirstFrameReady = useCallback(() => {
    setIsFirstFrameReady(true);
  }, []);

  // 若视频源同步命中缓存且已具备首帧数据，立即放行淡出封面底图
  useEffect(() => {
    if (!isTransitionCoverMounted || !activeVideoUrl) return;
    if (videoRef.current && videoRef.current.readyState >= 2) {
      setIsFirstFrameReady(true);
    }
  }, [isTransitionCoverMounted, activeVideoUrl]);

  const [isPlaying, setIsPlaying] = useState(false);
  // 播放状态与生命周期同步引用（用于取消在途 play Promise 及防止自动播放覆盖用户暂停）
  const isPlayingRef = useRef(isPlaying);
  const isPreloadingRef = useRef(isPreloading);
  const isSuspendedRef = useRef(isSuspended);
  const isExitingRef = useRef(isExiting);
  const userPausedRef = useRef(false);
  const playRequestIdRef = useRef(0);

  useLayoutEffect(() => {
    isPlayingRef.current = isPlaying;
    isPreloadingRef.current = isPreloading;
    isSuspendedRef.current = isSuspended;
    isExitingRef.current = isExiting;
  }, [isPlaying, isPreloading, isSuspended, isExiting]);

  // 播放时阻止系统休眠 / 屏幕常亮（预加载或页面保活隐藏时不阻止休眠）
  useWakeLock(isPlaying && !isPreloading && !isSuspended);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(false);
  // 控制栏及浮层是否挂载于 DOM 中（在淡出过渡动画完全播放完毕后再卸载）
  const [isControlsMounted, setIsControlsMounted] = useState(false);
  // 控制栏实际视觉显隐状态（晚于 DOM 挂载一帧激活，确保无外层 opacity 阻断 backdrop-blur 渐显）
  const [isControlsShown, setIsControlsShown] = useState(false);
  const unmountControlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showControlsRafRef = useRef<number | null>(null);
  const [isFastForwarding, setIsFastForwarding] = useState(false);
  const wasPausedBeforeFastForwardRef = useRef(false);

  const isFullscreenControlled = isFullscreenProp !== undefined;
  const {
    isFullscreen: internalFullscreen,
    isDesktopFullscreen: isOwnDesktopFullscreen,
    toggle: toggleInternalFullscreen,
  } = useElementFullscreen(containerRef, {
    enabled: !isFullscreenControlled && !isSuspended,
  });

  // 页面切入保活隐藏态时，若当前容器仍处于 Web 原生全屏则自动退出
  useEffect(() => {
    if (!isSuspended || isFullscreenControlled) return;
    if (document.fullscreenElement && document.fullscreenElement === containerRef.current) {
      document.exitFullscreen?.().catch(() => {});
    }
  }, [isSuspended, isFullscreenControlled]);

  const isFullscreen = isFullscreenControlled ? isFullscreenProp : internalFullscreen;

  const hideControlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 鼠标是否正悬浮在控制条上
  const isHoveringControlsRef = useRef(false);

  const {
    toggleClipPanel,
    seekTargetTime,
    requestSeek,
    detailFitMode,
    toggleDetailFitMode,
    showCountdown: storeShowCountdown,
    toggleShowCountdown: storeToggleShowCountdown,
    volume,
    isMuted,
    setVolume,
    setIsMuted,
    toggleMute,
  } = usePlayerStore();

  const showThumbnailPreview = useSettingsStore((state) => state.showThumbnailPreview);
  const autoFillVideoEdges = useSettingsStore((state) => state.autoFillVideoEdges);
  const clipTimerStyle = useSettingsStore((state) => state.clipTimerStyle);
  const blurCovers = useSettingsStore((state) => state.blurCovers);

  const activeFitMode = fitModeProp ?? detailFitMode;
  const handleToggleFitMode = onToggleFitMode ?? toggleDetailFitMode;
  const isAmbientEdgeFillEnabled =
    autoFillVideoEdges && activeFitMode === 'contain' && Boolean(activeVideoUrl);

  const activeShowCountdown = showCountdownProp ?? storeShowCountdown;
  const handleToggleCountdown = onToggleCountdown ?? storeToggleShowCountdown;

  // 同步音量和静音状态到视频元素
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = volume;
      videoRef.current.muted = isMuted;
    }
  }, [volume, isMuted, activeVideoUrl]);

  // 填充模式下的画面平移偏移量（像素）
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const panOffsetRef = useRef(panOffset);

  // 是否按下了 Ctrl 键
  const [isCtrlPressed, setIsCtrlPressed] = useState(false);

  // 拖拽相关状态与引用
  const isDraggingRef = useRef(false);
  const hasDraggedRef = useRef(false);
  const dragStartRef = useRef({ mouseX: 0, mouseY: 0, panX: 0, panY: 0 });
  const rafIdRef = useRef<number | null>(null);
  const panDragCleanupRef = useRef<(() => void) | null>(null);
  const clipEndedNotifiedRef = useRef(false);

  useEffect(() => {
    panOffsetRef.current = panOffset;
  }, [panOffset]);

  // 切换视频或更新视频源时重置平移偏移量、结束标记、暂停意图与初始定位状态
  useEffect(() => {
    setPanOffset({ x: 0, y: 0 });
    clipEndedNotifiedRef.current = false;
    userPausedRef.current = false;
    playRequestIdRef.current += 1;
    setIsPlaying(false);
    setIsInitialSeekDone(false);
  }, [activeVideoUrl, startTime, endTime]);

  // 切换视频显示模式时恢复默认填充显示
  useEffect(() => {
    setPanOffset({ x: 0, y: 0 });
  }, [activeFitMode]);

  // 仅在活跃的覆盖填充模式下监听 Ctrl 键状态
  useEffect(() => {
    if (activeFitMode !== 'cover' || isPreloading || isSuspended || isExiting) {
      setIsCtrlPressed(false);
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.ctrlKey) {
        setIsCtrlPressed(true);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Control' || !e.ctrlKey) {
        setIsCtrlPressed(false);
      }
    };

    const handleWindowBlur = () => {
      setIsCtrlPressed(false);
      isDraggingRef.current = false;
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [activeFitMode, isPreloading, isSuspended, isExiting]);

  /**
   * 计算填充模式下画面允许的最大平移偏移量
   * @returns 水平与垂直方向的最大偏移距离（像素）
   */
  const calculateMaxOffsets = useCallback(() => {
    const video = videoRef.current;
    const container = containerRef.current;
    if (!video || !container || !video.videoWidth || !video.videoHeight) {
      return { maxOffsetX: 0, maxOffsetY: 0 };
    }

    const containerRect = container.getBoundingClientRect();
    const containerWidth = containerRect.width;
    const containerHeight = containerRect.height;
    if (containerWidth <= 0 || containerHeight <= 0) {
      return { maxOffsetX: 0, maxOffsetY: 0 };
    }

    const videoWidth = video.videoWidth;
    const videoHeight = video.videoHeight;

    // 在 cover 模式下，缩放比例取决于填满容器的最大维度
    const scale = Math.max(containerWidth / videoWidth, containerHeight / videoHeight);
    const renderedWidth = videoWidth * scale;
    const renderedHeight = videoHeight * scale;

    const maxOffsetX = Math.max(0, (renderedWidth - containerWidth) / 2);
    const maxOffsetY = Math.max(0, (renderedHeight - containerHeight) / 2);

    return { maxOffsetX, maxOffsetY };
  }, []);

  // 容器尺寸变动时重新校准平移边界，防止因尺寸变化露出黑边
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const resizeObserver = new ResizeObserver(() => {
      if (activeFitMode !== 'cover') return;
      setPanOffset((prev) => {
        if (prev.x === 0 && prev.y === 0) return prev;
        const { maxOffsetX, maxOffsetY } = calculateMaxOffsets();
        const clampedX = Math.max(-maxOffsetX, Math.min(maxOffsetX, prev.x));
        const clampedY = Math.max(-maxOffsetY, Math.min(maxOffsetY, prev.y));
        if (clampedX === prev.x && clampedY === prev.y) return prev;
        return { x: clampedX, y: clampedY };
      });
    });

    resizeObserver.observe(container);
    return () => resizeObserver.disconnect();
  }, [activeFitMode, calculateMaxOffsets]);

  // 组件卸载时清理动画帧与拖拽监听
  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
      }
      panDragCleanupRef.current?.();
      panDragCleanupRef.current = null;
    };
  }, []);

  const isClipMode = startTime !== undefined && endTime !== undefined;
  const clipDuration = isClipMode ? Math.max(0.1, (endTime || 0) - (startTime || 0)) : undefined;

  // 管理视频 URL 生命周期（对传入的 file 创建并自动回收 Object URL）
  useEffect(() => {
    if (src) {
      setVideoUrl(src);
      return;
    }

    if (file) {
      const objectUrl = URL.createObjectURL(file);
      setVideoUrl(objectUrl);

      return () => {
        releaseThumbnailVideoByUrl(objectUrl);
        URL.revokeObjectURL(objectUrl);
      };
    }

    setVideoUrl(null);
  }, [src, file]);

  // 处理来自外部状态的跳转请求（例如编辑片段或点击时间标签，仅当前激活可见的播放器响应）
  useEffect(() => {
    if (isSuspended || isPreloading || isExiting) return;
    if (seekTargetTime !== null && videoRef.current) {
      const minTime = isClipMode && startTime !== undefined ? startTime : 0;
      const maxTime = isClipMode && endTime !== undefined ? endTime : duration || 999999;
      const clamped = Math.max(minTime, Math.min(seekTargetTime, maxTime));
      videoRef.current.currentTime = clamped;
      setCurrentTime(clamped);
      requestSeek(null);
    }
  }, [
    isSuspended,
    isPreloading,
    isExiting,
    seekTargetTime,
    requestSeek,
    isClipMode,
    startTime,
    endTime,
    duration,
    activeVideoUrl,
  ]);

  // 清除自动隐藏定时器
  const clearHideTimer = useCallback(() => {
    if (hideControlsTimerRef.current) {
      clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
  }, []);

  // 显示控制栏并在 1 秒无操作后自动隐藏（悬浮在控制栏或剪辑按钮上时保持显示）
  const showControlsWithTimeout = useCallback(() => {
    setIsControlsMounted(true);
    setControlsVisible(true);
    clearHideTimer();
    hideControlsTimerRef.current = setTimeout(() => {
      if (!isHoveringControlsRef.current) {
        setControlsVisible(false);
      }
    }, 1000);
  }, [clearHideTimer]);

  // 控制栏及剪辑按钮的悬浮进入事件
  const handleControlsMouseEnter = useCallback(() => {
    isHoveringControlsRef.current = true;
    clearHideTimer();
    setIsControlsMounted(true);
    setControlsVisible(true);
  }, [clearHideTimer]);

  // 控制栏及剪辑按钮的悬浮离开事件
  const handleControlsMouseLeave = useCallback(() => {
    isHoveringControlsRef.current = false;
    showControlsWithTimeout();
  }, [showControlsWithTimeout]);

  // 记录上一帧鼠标真实物理坐标，避免因 DOM 卸载或重排触发浏览器伪 mousemove 导致控制栏无法自动隐藏
  const lastMousePosRef = useRef({ x: -1, y: -1 });

  // 鼠标在播放容器内移动
  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      // 保持 isCtrlPressed 状态同步
      if (e.ctrlKey !== isCtrlPressed) {
        setIsCtrlPressed(e.ctrlKey);
      }
      // 过滤掉浏览器在 DOM 卸载或样式变更时自动派发的假 mousemove 事件
      if (e.clientX === lastMousePosRef.current.x && e.clientY === lastMousePosRef.current.y) {
        return;
      }
      lastMousePosRef.current = { x: e.clientX, y: e.clientY };
      if (isHoveringControlsRef.current) return;
      showControlsWithTimeout();
    },
    [showControlsWithTimeout, isCtrlPressed]
  );

  // 鼠标移出播放区域立即隐藏
  const handleMouseLeave = useCallback(() => {
    lastMousePosRef.current = { x: -1, y: -1 };
    isHoveringControlsRef.current = false;
    clearHideTimer();
    setControlsVisible(false);
  }, [clearHideTimer]);

  // 监听 controlsVisible 状态变更：
  // 1) 唤出时先挂载 DOM 并在下一帧开启视觉显隐，确保 backdrop-blur 元素自身平滑完成 opacity 0 -> 1 过渡
  // 2) 隐藏时立即关闭视觉显隐，待 280ms 淡出完成后再卸载子组件
  useEffect(() => {
    if (showControlsRafRef.current !== null) {
      cancelAnimationFrame(showControlsRafRef.current);
      showControlsRafRef.current = null;
    }

    if (controlsVisible) {
      if (unmountControlsTimerRef.current) {
        clearTimeout(unmountControlsTimerRef.current);
        unmountControlsTimerRef.current = null;
      }
      if (!isControlsMounted) {
        setIsControlsMounted(true);
        return;
      }
      // 双帧调度确保浏览器已提交初始 opacity:0 样式帧后再触发平滑渐显
      showControlsRafRef.current = requestAnimationFrame(() => {
        showControlsRafRef.current = requestAnimationFrame(() => {
          setIsControlsShown(true);
          showControlsRafRef.current = null;
        });
      });
    } else {
      setIsControlsShown(false);
      if (isControlsMounted) {
        unmountControlsTimerRef.current = setTimeout(() => {
          setIsControlsMounted(false);
          unmountControlsTimerRef.current = null;
        }, 280);
      }
    }

    return () => {
      if (showControlsRafRef.current !== null) {
        cancelAnimationFrame(showControlsRafRef.current);
        showControlsRafRef.current = null;
      }
      if (unmountControlsTimerRef.current) {
        clearTimeout(unmountControlsTimerRef.current);
        unmountControlsTimerRef.current = null;
      }
    };
  }, [controlsVisible, isControlsMounted]);

  // 组件卸载时清理定时器与动画帧
  useEffect(() => {
    return () => {
      clearHideTimer();
      if (showControlsRafRef.current !== null) {
        cancelAnimationFrame(showControlsRafRef.current);
        showControlsRafRef.current = null;
      }
      if (unmountControlsTimerRef.current) {
        clearTimeout(unmountControlsTimerRef.current);
        unmountControlsTimerRef.current = null;
      }
    };
  }, [clearHideTimer]);

  // 尝试触发播放，携带请求序号以防止在途 play() 在用户暂停或切走后反向恢复播放
  const attemptPlay = useCallback(
    (video: HTMLVideoElement) => {
      const requestId = ++playRequestIdRef.current;

      // 校验当前播放请求是否已被用户暂停或预加载/隐藏保活/退出状态取消
      const enforcePauseIfCancelled = (): boolean => {
        if (
          playRequestIdRef.current !== requestId ||
          userPausedRef.current ||
          isPreloadingRef.current ||
          isSuspendedRef.current ||
          isExitingRef.current
        ) {
          video.pause();
          setIsPlaying(false);
          return true;
        }
        return false;
      };

      const playPromise = video.play();
      if (playPromise !== undefined) {
        playPromise
          .then(() => {
            enforcePauseIfCancelled();
          })
          .catch((err) => {
            if (enforcePauseIfCancelled()) return;
            if (err && (err.name === 'NotAllowedError' || err.name === 'NotSupportedError')) {
              video.muted = true;
              setIsMuted(true);
              const retryPromise = video.play();
              if (retryPromise !== undefined) {
                retryPromise
                  .then(() => {
                    enforcePauseIfCancelled();
                  })
                  .catch(() => {});
              }
            }
          });
      }
    },
    [setIsMuted]
  );

  // 播放控制处理函数
  const handleTogglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    if (!video.paused || isPlayingRef.current) {
      userPausedRef.current = true;
      playRequestIdRef.current += 1;
      video.pause();
      setIsPlaying(false);
      return;
    }

    userPausedRef.current = false;
    clipEndedNotifiedRef.current = false;
    // 若处于起始时间之前，先校准到起始时间
    if (isClipMode && startTime !== undefined && video.currentTime < startTime) {
      video.currentTime = startTime;
    } else if (isClipMode && endTime !== undefined && video.currentTime >= endTime - 0.05) {
      // 若已到达片段末尾，播放前先跳回片段开头
      video.currentTime = startTime || 0;
    }
    attemptPlay(video);
  }, [isClipMode, startTime, endTime, attemptPlay]);

  /**
   * 填充模式下按住 Ctrl 拖动画面
   * @param e 鼠标事件
   */
  const handleVideoMouseDown = useCallback(
    (e: React.MouseEvent) => {
      // 仅在填充模式且按住 Ctrl 且为鼠标左键点击时生效
      if (activeFitMode !== 'cover' || !e.ctrlKey || e.button !== 0) {
        return;
      }

      e.preventDefault();
      panDragCleanupRef.current?.();
      isDraggingRef.current = true;
      hasDraggedRef.current = false;
      dragStartRef.current = {
        mouseX: e.clientX,
        mouseY: e.clientY,
        panX: panOffsetRef.current.x,
        panY: panOffsetRef.current.y,
      };

      const onWindowMouseMove = (moveEvent: MouseEvent) => {
        if (!isDraggingRef.current) return;

        const deltaX = moveEvent.clientX - dragStartRef.current.mouseX;
        const deltaY = moveEvent.clientY - dragStartRef.current.mouseY;

        // 移动超过 2 像素即判定为实际拖动，避免阻止普通点击
        if (Math.abs(deltaX) > 2 || Math.abs(deltaY) > 2) {
          hasDraggedRef.current = true;
        }

        const { maxOffsetX, maxOffsetY } = calculateMaxOffsets();
        const targetX = dragStartRef.current.panX + deltaX;
        const targetY = dragStartRef.current.panY + deltaY;

        const clampedX = Math.max(-maxOffsetX, Math.min(maxOffsetX, targetX));
        const clampedY = Math.max(-maxOffsetY, Math.min(maxOffsetY, targetY));

        if (rafIdRef.current !== null) {
          cancelAnimationFrame(rafIdRef.current);
        }
        rafIdRef.current = requestAnimationFrame(() => {
          setPanOffset({ x: clampedX, y: clampedY });
          rafIdRef.current = null;
        });
      };

      const cleanup = () => {
        isDraggingRef.current = false;
        window.removeEventListener('mousemove', onWindowMouseMove);
        window.removeEventListener('mouseup', onWindowMouseUp);
        window.removeEventListener('blur', onWindowMouseUp);
        panDragCleanupRef.current = null;
      };

      const onWindowMouseUp = () => {
        cleanup();
      };

      panDragCleanupRef.current = cleanup;
      window.addEventListener('mousemove', onWindowMouseMove);
      window.addEventListener('mouseup', onWindowMouseUp);
      window.addEventListener('blur', onWindowMouseUp);
    },
    [activeFitMode, calculateMaxOffsets]
  );

  // 点击视频区域切换播放状态并唤出控制栏（1秒无操作自动隐藏）
  const handleVideoClick = useCallback(
    (e: React.MouseEvent) => {
      // 若当前按住 Ctrl 键或刚刚执行了画面拖拽，则不触发播放/暂停
      if (e.ctrlKey || hasDraggedRef.current) {
        hasDraggedRef.current = false;
        return;
      }
      handleTogglePlay();
      showControlsWithTimeout();
    },
    [handleTogglePlay, showControlsWithTimeout]
  );

  /**
   * 跳转视频到指定时间点，片段模式下严格限制在 [startTime, endTime] 区间内
   * @param target 目标时间戳（秒）
   */
  const handleSeek = useCallback(
    (target: number) => {
      const video = videoRef.current;
      if (!video) return;

      const minTime = isClipMode && startTime !== undefined ? startTime : 0;
      const maxTime = isClipMode && endTime !== undefined ? endTime : duration || 999999;
      const clamped = Math.max(minTime, Math.min(target, maxTime));

      if (clamped < maxTime - 0.05) {
        clipEndedNotifiedRef.current = false;
      }
      if (Math.abs(video.currentTime - clamped) > 0.05) {
        video.currentTime = clamped;
      }
      setCurrentTime(clamped);
      onCurrentTimeChange?.(clamped);
    },
    [duration, isClipMode, startTime, endTime, onCurrentTimeChange]
  );

  /**
   * 相对当前时间进行快进/快退跳转
   * 当快退到达或超出片段起点时，自动定位至起点并暂停播放
   * @param offset 时间偏移量（秒，正数为快进，负数为快退）
   */
  const handleSeekOffset = useCallback(
    (offset: number) => {
      const video = videoRef.current;
      if (!video) return;

      const minTime = isClipMode && startTime !== undefined ? startTime : 0;
      const maxTime = isClipMode && endTime !== undefined ? endTime : duration || 999999;
      const target = video.currentTime + offset;

      // 快退到达或超出起点时，定位到起点并暂停
      if (offset < 0 && target <= minTime) {
        handleSeek(minTime);
        video.pause();
        setIsPlaying(false);
        return;
      }

      // 快进到达或超出终点时，定位到终点并暂停
      if (offset > 0 && target >= maxTime) {
        handleSeek(maxTime);
        if (isClipMode && endTime !== undefined) {
          video.pause();
          setIsPlaying(false);
          if (!clipEndedNotifiedRef.current) {
            clipEndedNotifiedRef.current = true;
            onClipEnded?.();
          }
        }
        return;
      }

      handleSeek(target);
    },
    [handleSeek, isClipMode, startTime, endTime, duration, onClipEnded]
  );

  // 长按右方向键倍速播放处理（常规环境 3 倍速，Apple WebKit 环境 2 倍速）
  const handleFastForwardStart = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    clipEndedNotifiedRef.current = false;
    wasPausedBeforeFastForwardRef.current = video.paused;
    video.playbackRate = FAST_FORWARD_RATE;
    if (video.paused) {
      userPausedRef.current = false;
      if (isClipMode && endTime !== undefined && video.currentTime >= endTime - 0.05) {
        video.currentTime = startTime || 0;
      }
      attemptPlay(video);
    }
    setIsFastForwarding(true);
  }, [isClipMode, startTime, endTime, attemptPlay]);

  const handleFastForwardEnd = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    video.playbackRate = 1;
    if (wasPausedBeforeFastForwardRef.current) {
      userPausedRef.current = true;
      playRequestIdRef.current += 1;
      video.pause();
      setIsPlaying(false);
    }
    setIsFastForwarding(false);
  }, []);

  // 切换全屏
  const handleToggleFullscreen = useCallback(() => {
    if (onToggleFullscreenProp) {
      onToggleFullscreenProp();
      return;
    }

    toggleInternalFullscreen();
  }, [onToggleFullscreenProp, toggleInternalFullscreen]);

  // 键盘快捷键
  useKeyboardShortcuts(
    {
      onTogglePlay: handleTogglePlay,
      onSeekBackward: (sec) => handleSeekOffset(-(sec || 3)),
      onSeekForward: (sec) => handleSeekOffset(sec || 3),
      onFastForwardStart: handleFastForwardStart,
      onFastForwardEnd: handleFastForwardEnd,
      onPrevious,
      onNext,
      onToggleFullscreen: handleToggleFullscreen,
      onToggleMute: toggleMute,
    },
    enableKeyboardShortcuts && !isSuspended && !isPreloading && !isExiting
  );

  // 同步 preloading / suspended 与播放状态：仅当激活且可见时播放，非激活或隐藏保活时强制暂停
  const prevPreloadingRef = useRef(isPreloading);
  const prevSuspendedRef = useRef(isSuspended);
  useEffect(() => {
    const wasPreloading = prevPreloadingRef.current;
    const wasSuspended = prevSuspendedRef.current;
    prevPreloadingRef.current = isPreloading;
    prevSuspendedRef.current = isSuspended;

    if (isPreloading || isExiting) {
      playRequestIdRef.current += 1;
      userPausedRef.current = false;
    } else if (isSuspended) {
      // 页面保活隐藏时仅中断在途播放请求，保留用户离开前的手动暂停状态
      playRequestIdRef.current += 1;
    }

    const video = videoRef.current;
    if (!video) return;

    if (isPreloading || isExiting || isSuspended) {
      video.pause();
      setIsPlaying(false);
      setIsFastForwarding(false);
      video.playbackRate = 1;
    } else if (wasPreloading && !isPreloading) {
      // 从预载切为主播放时启动播放（若元数据已就绪且用户未主动暂停则立刻校准时间并播放，否则等待 loadedmetadata）
      if (video.readyState >= 1) {
        clipEndedNotifiedRef.current = false;
        if (
          isClipMode &&
          startTime !== undefined &&
          (video.currentTime < startTime - 0.05 ||
            (endTime !== undefined && video.currentTime >= endTime))
        ) {
          const target =
            initialTime !== undefined &&
            initialTime >= startTime &&
            (endTime === undefined || initialTime < endTime)
              ? initialTime
              : startTime;
          video.currentTime = target;
          setCurrentTime(target);
        }
        onCurrentTimeChange?.(video.currentTime);
        if (!userPausedRef.current) {
          attemptPlay(video);
        }
      }
    } else if (wasSuspended && !isSuspended) {
      // 从保活隐藏态恢复可见：直接从原已解码帧续播，不触发重新 seek
      if (video.readyState >= 1 && !userPausedRef.current) {
        const isAtClipEnd =
          isClipMode && endTime !== undefined && video.currentTime >= endTime - 0.05;
        if (!isAtClipEnd && !video.ended) {
          attemptPlay(video);
        }
      }
    }
  }, [
    isPreloading,
    isSuspended,
    isExiting,
    isClipMode,
    startTime,
    endTime,
    initialTime,
    attemptPlay,
    onCurrentTimeChange,
  ]);

  useEffect(() => {
    if (isExiting && videoRef.current) {
      videoRef.current.playbackRate = 1;
      videoRef.current.pause();
      setIsFastForwarding(false);
    }
  }, [isExiting]);

  /**
   * 校验当前播放时间是否触发片段起止边界
   * @param video 视频元素
   * @param time 当前时间
   * @returns 是否已触发边界拦截
   */
  const enforceClipBoundaries = useCallback(
    (video: HTMLVideoElement, time: number): boolean => {
      if (!isClipMode) return false;

      // 低于起始时间（带 50ms 浮点容差）时自动归位到起点并暂停
      if (startTime !== undefined && video.duration > 0 && time < startTime - 0.05) {
        video.currentTime = startTime;
        video.pause();
        setIsPlaying(false);
        setCurrentTime(startTime);
        onCurrentTimeChange?.(startTime);
        return true;
      }

      // 到达结束时间时精准停在 endTime 并通知结束回调
      if (endTime !== undefined && time >= endTime) {
        video.pause();
        if (Math.abs(video.currentTime - endTime) > 0.02) {
          video.currentTime = endTime;
        }
        setIsPlaying(false);
        setCurrentTime(endTime);
        onCurrentTimeChange?.(endTime);
        if (!clipEndedNotifiedRef.current) {
          clipEndedNotifiedRef.current = true;
          onClipEnded?.();
        }
        return true;
      }

      return false;
    },
    [isClipMode, startTime, endTime, onCurrentTimeChange, onClipEnded]
  );

  // 播放期间通过 rAF 高频同步进度条与片段精确边界（解决原生 timeupdate 250ms 延迟与 3x 快进越界问题）
  useEffect(() => {
    if (!isPlaying || isPreloading || isSuspended || isExiting) return;

    let frameId = 0;
    const tick = () => {
      const video = videoRef.current;
      if (!video || video.paused) return;

      const time = video.currentTime;
      if (!enforceClipBoundaries(video, time)) {
        setCurrentTime(time);
        frameId = requestAnimationFrame(tick);
      }
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [isPlaying, isPreloading, isSuspended, isExiting, enforceClipBoundaries]);

  // Video 原生事件处理
  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;

    setPanOffset({ x: 0, y: 0 });
    setDuration(video.duration || 0);
    video.volume = volume;
    video.muted = isMuted;
    video.playbackRate = isFastForwarding ? FAST_FORWARD_RATE : 1;
    clipEndedNotifiedRef.current = false;

    // WebKit / Safari 下处理多音轨及确保音频轨道激活
    const mediaWithTracks = video as HTMLVideoElement & {
      audioTracks?: {
        length: number;
        [index: number]: { enabled: boolean; label?: string; language?: string };
      };
    };
    if (mediaWithTracks.audioTracks && mediaWithTracks.audioTracks.length > 0) {
      let anyEnabled = false;
      for (let i = 0; i < mediaWithTracks.audioTracks.length; i++) {
        if (mediaWithTracks.audioTracks[i].enabled) {
          anyEnabled = true;
          break;
        }
      }
      if (!anyEnabled) {
        mediaWithTracks.audioTracks[0].enabled = true;
      }
    }

    if (isClipMode && startTime !== undefined) {
      const targetTime =
        initialTime !== undefined &&
        initialTime >= startTime &&
        (endTime === undefined || initialTime < endTime)
          ? initialTime
          : startTime;
      // 预加载项处于 preload="metadata" 时，若起点为 0 秒则微调至 0.001s 促使解码首帧展示
      const seekTarget =
        isPreloading && targetTime === 0 && video.duration > 0.1 ? 0.001 : targetTime;
      video.currentTime = seekTarget;
      setCurrentTime(targetTime);
      if (!isPreloading) {
        onCurrentTimeChange?.(targetTime);
      }
    } else if (initialTime !== undefined && initialTime > 0) {
      const clamped =
        video.duration > 0 ? Math.min(initialTime, Math.max(0, video.duration - 0.1)) : initialTime;
      video.currentTime = clamped;
      setCurrentTime(clamped);
      if (!isPreloading) {
        onCurrentTimeChange?.(clamped);
      }
    } else if (randomStartRatio !== undefined && video.duration > 0) {
      const tailMargin = Math.min(10, video.duration * 0.15);
      const targetTime = Math.max(0, video.duration - tailMargin) * randomStartRatio;
      const seekTarget =
        isPreloading && targetTime === 0 && video.duration > 0.1 ? 0.001 : targetTime;
      video.currentTime = seekTarget;
      setCurrentTime(targetTime);
      if (!isPreloading) {
        onCurrentTimeChange?.(targetTime);
      }
    } else if (isPreloading && video.duration > 0.1) {
      video.currentTime = 0.001;
    }

    setIsInitialSeekDone(true);

    // 非预加载、非隐藏保活且用户未主动暂停时自动播放，否则确保暂停在起始位置
    if (!isPreloading && !isSuspended && !isExiting && !userPausedRef.current) {
      attemptPlay(video);
    } else {
      playRequestIdRef.current += 1;
      video.pause();
      setIsPlaying(false);
    }
  };

  // 视频播放进度更新（兜底后台标签页 rAF 暂停时的边界检查及向父层汇报进度）
  const handleTimeUpdate = () => {
    if (isPreloading || isSuspended) return;
    const video = videoRef.current;
    if (!video) return;

    const time = video.currentTime;
    if (enforceClipBoundaries(video, time)) {
      return;
    }
    setCurrentTime(time);
    onCurrentTimeChange?.(time);
  };

  // 视频自然播放结束兜底
  const handleVideoEnded = () => {
    setIsPlaying(false);
    const video = videoRef.current;
    if (!video) return;

    const finalTime =
      isClipMode && endTime !== undefined
        ? Math.min(endTime, video.duration || endTime)
        : video.currentTime;
    setCurrentTime(finalTime);
    onCurrentTimeChange?.(finalTime);
    if (isClipMode && !clipEndedNotifiedRef.current) {
      clipEndedNotifiedRef.current = true;
      onClipEnded?.();
    }
  };

  /** 右上角操作按钮配置列表 */
  const topRightButtons = useMemo(() => {
    const buttons: { key: 'reveal' | 'go-to-detail' | 'scissors'; icon: string; label: string }[] =
      [];

    // 在文件管理器中打开（仅 Tauri 环境）
    if (onRevealInExplorer) {
      buttons.push({
        key: 'reveal',
        icon: 'lucide:folder-symlink',
        label: t('videos.revealInExplorer'),
      });
    }

    // 跳转到视频详情页编辑当前片段（仅片段流页面）
    if (onGoToVideoDetail) {
      buttons.push({
        key: 'go-to-detail',
        icon: 'lucide:arrow-down-to-dot',
        label: t('player.goToVideoDetail'),
      });
    }

    // 剪刀 / 添加片段按钮
    if (showScissorsButton) {
      buttons.push({
        key: 'scissors',
        icon: 'lucide:scissors',
        label: t('player.addOrEditClips'),
      });
    }

    return buttons;
  }, [onRevealInExplorer, onGoToVideoDetail, showScissorsButton, t]);

  /**
   * 处理右上角操作按钮点击事件
   * @param e 按钮点击事件
   */
  const handleTopRightButtonClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const key = e.currentTarget.dataset.key;
      if (key === 'reveal') {
        onRevealInExplorer?.();
      } else if (key === 'go-to-detail') {
        onGoToVideoDetail?.(videoRef.current?.currentTime);
      } else if (key === 'scissors') {
        toggleClipPanel();
      }
    },
    [onRevealInExplorer, onGoToVideoDetail, toggleClipPanel]
  );

  // 分级预加载策略：非激活预载项及尚未完成起点 seek 的非零起点片段/随机进度影片仅预读元数据，避免从文件头浪费磁盘 I/O
  const hasNonZeroInitialTarget =
    (isClipMode && (startTime ?? 0) > 0) ||
    (!isClipMode && ((initialTime ?? 0) > 0 || randomStartRatio !== undefined));
  const effectivePreload: 'auto' | 'metadata' =
    isPreloading || isSuspended || isExiting || (hasNonZeroInitialTarget && !isInitialSeekDone)
      ? 'metadata'
      : 'auto';

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={cn(
        'bg-surface @container overflow-hidden select-none',
        isOwnDesktopFullscreen
          ? 'fixed inset-0 z-100 h-screen w-screen rounded-none border-0'
          : cn(
              'relative h-full w-full',
              isFullscreen ? 'rounded-none border-0' : 'border-border/40 rounded-3xl border'
            ),
        className
      )}
    >
      {/* 视频播放器元素（独占全屏容器） */}
      <div
        className={cn(
          'absolute inset-0 flex h-full w-full items-center justify-center overflow-hidden',
          activeFitMode === 'cover' && isCtrlPressed && 'cursor-move'
        )}
        onClick={handleVideoClick}
        onMouseDown={handleVideoMouseDown}
      >
        {isAmbientEdgeFillEnabled && (
          <VideoAmbientBackdrop
            videoRef={videoRef}
            containerRef={containerRef}
            videoUrl={activeVideoUrl}
            isPlaying={isPlaying}
            isPreloading={isPreloading || isSuspended}
            isExiting={isExiting}
          />
        )}
        {activeVideoUrl ? (
          <video
            ref={videoRef}
            src={activeVideoUrl}
            crossOrigin="anonymous"
            preload={effectivePreload}
            onLoadedMetadata={handleLoadedMetadata}
            onLoadedData={handleFirstFrameReady}
            onCanPlay={handleFirstFrameReady}
            onPlaying={handleFirstFrameReady}
            onTimeUpdate={handleTimeUpdate}
            onEnded={handleVideoEnded}
            onPlay={() => {
              if (
                userPausedRef.current ||
                isPreloadingRef.current ||
                isSuspendedRef.current ||
                isExitingRef.current
              ) {
                videoRef.current?.pause();
                setIsPlaying(false);
                return;
              }
              setIsPlaying(true);
            }}
            onPause={() => setIsPlaying(false)}
            onError={(e) => {
              handleFirstFrameReady();
              console.error('Video element playback error:', e.currentTarget.error, activeVideoUrl);
            }}
            playsInline
            style={{
              objectFit: activeFitMode,
              objectPosition:
                activeFitMode === 'cover'
                  ? `calc(50% + ${panOffset.x}px) calc(50% + ${panOffset.y}px)`
                  : undefined,
            }}
            className={cn(
              'relative z-[1] h-full w-full',
              activeFitMode === 'cover' && isCtrlPressed && 'cursor-move',
              activeFitMode === 'contain' && !isAmbientEdgeFillEnabled && 'bg-surface'
            )}
          />
        ) : !isTransitionCoverMounted && !deferMediaLoad ? (
          <div className="text-foreground-muted flex flex-col items-center justify-center gap-2">
            <Icon icon="lucide:video" className="size-12 opacity-30" />
            <p className="text-xs font-medium">{t('player.loading')}</p>
          </div>
        ) : null}

        {/* 路由过渡首帧封面底图（轻微暗化与模糊，视频首帧解码完成瞬间柔和淡出，避免黑屏闪烁） */}
        {isTransitionCoverMounted && transitionCoverUrl && (
          <div
            aria-hidden="true"
            className={cn(
              'bg-surface pointer-events-none absolute inset-0 z-10 overflow-hidden transition-opacity duration-300 ease-out motion-reduce:duration-0',
              isFirstFrameReady ? 'opacity-0' : 'opacity-100'
            )}
          >
            <img
              src={transitionCoverUrl}
              alt=""
              data-vt-cover-img="true"
              className={cn(
                'h-full w-full object-cover object-center brightness-75',
                blurCovers ? 'scale-115 blur-xl' : 'scale-105 blur-sm'
              )}
            />
            <div className="absolute inset-0 bg-black/20" />
          </div>
        )}
      </div>

      {/* 右上角操作按钮列表：外层不加 opacity，避免父级 Backdrop Root 导致按钮磨砂背景渐显闪变 */}
      {topRightButtons.length > 0 && isControlsMounted && (
        <div
          className="pointer-events-none absolute top-5 right-5 z-20 flex items-center gap-2"
          onClick={(e) => e.stopPropagation()}
          onMouseEnter={handleControlsMouseEnter}
          onMouseLeave={handleControlsMouseLeave}
        >
          {topRightButtons.map((btn) => (
            <button
              key={btn.key}
              data-key={btn.key}
              onClick={handleTopRightButtonClick}
              aria-label={btn.label}
              title={btn.label}
              className={cn(
                'shadow-card inline-flex size-8 items-center justify-center rounded-full border backdrop-blur-md @xl:size-9 @3xl:size-10',
                'bg-surface/82 text-foreground/85 border-border/55 ring-foreground/[0.06] hover:bg-surface-hover hover:text-foreground ring-1 ring-inset',
                'transition-[opacity,translate,background-color,color] duration-250 ease-out motion-reduce:transition-[opacity,background-color,color]',
                isControlsShown
                  ? 'pointer-events-auto translate-y-0 cursor-pointer opacity-100'
                  : 'pointer-events-none -translate-y-1.5 opacity-0'
              )}
            >
              <Icon icon={btn.icon} className="size-4 @xl:size-4.5 @3xl:size-5" />
            </button>
          ))}
        </div>
      )}

      {/* 底部悬浮控制栏：外层仅负责定位，不设置 opacity 以免破坏内部磨砂玻璃的平滑渐显 */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 z-20 p-3 @xl:p-4"
        onMouseEnter={handleControlsMouseEnter}
        onMouseMove={handleControlsMouseEnter}
        onPointerDown={handleControlsMouseEnter}
        onMouseLeave={handleControlsMouseLeave}
      >
        {isControlsMounted && (
          <VideoControls
            isPlaying={isPlaying}
            currentTime={currentTime}
            duration={duration}
            onTogglePlay={handleTogglePlay}
            onPrevious={onPrevious}
            onNext={onNext}
            onSeek={handleSeek}
            onToggleFullscreen={handleToggleFullscreen}
            isFullscreen={isFullscreen}
            startTimeOffset={isClipMode ? startTime : 0}
            clipDuration={clipDuration}
            hasPrevious={hasPrevious}
            hasNext={hasNext}
            fitMode={activeFitMode}
            onToggleFitMode={handleToggleFitMode}
            showCountdownToggle={isClipMode}
            showCountdown={activeShowCountdown}
            onToggleCountdown={handleToggleCountdown}
            volume={volume}
            isMuted={isMuted}
            onVolumeChange={setVolume}
            onToggleMute={toggleMute}
            videoUrl={showThumbnailPreview ? activeVideoUrl : null}
            videoCacheKey={videoCacheKey}
            isVisible={isControlsShown}
          />
        )}
      </div>

      {/* 控制栏隐藏状态：右下角极简片段进度 / 倒计时（待底部控制栏完全淡出卸载后再显现，避免叠加与微移） */}
      {isClipMode && startTime !== undefined && endTime !== undefined && activeShowCountdown && (
        <ClipProgress
          currentTime={currentTime}
          startTime={startTime}
          endTime={endTime}
          timerStyle={clipTimerStyle}
          isVisible={!controlsVisible && !isControlsMounted}
        />
      )}

      {/* 长按倍速播放提示徽章 */}
      {isFastForwarding && (
        <div
          className="pointer-events-none absolute top-6 left-1/2 z-30 flex -translate-x-1/2 select-none items-center 
            gap-1.5 rounded-full border border-border/60 bg-surface/88 px-4 py-1.5 text-xs font-medium text-foreground 
            shadow-floating ring-1 ring-inset ring-foreground/[0.06] backdrop-blur-md @xl:text-sm"
        >
          <Icon icon="lucide:fast-forward" className="text-accent size-4 animate-pulse" />
          <span>{t('player.xTimes', { x: FAST_FORWARD_RATE }) + t('player.fastForwarding')}</span>
        </div>
      )}
    </div>
  );
};
