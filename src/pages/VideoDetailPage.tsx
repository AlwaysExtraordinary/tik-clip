import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { Video } from '@/types/video';
import { Clip } from '@/types/clip';
import { getVideoById } from '@/db/videos';
import { getClipsByVideoId, saveClip, deleteClip } from '@/db/clips';
import {
  getVideoMediaSource,
  syncVideoClips,
  isTauri,
  revealVideoInFileManager,
} from '@/services/fileSystem/index';
import { generateClipId } from '@/utils/id';
import { useDirectory } from '@/hooks/useDirectory';
import { useDesktopFullscreen } from '@/hooks/useFullscreen';
import { VideoPlayer } from '@/components/video/VideoPlayer';
import { ClipPanel } from '@/components/clip/ClipPanel';
import { EmptyState } from '@/components/video/EmptyState';
import {
  usePlayerStore,
  DEFAULT_CLIP_PANEL_WIDTH,
  MIN_CLIP_PANEL_WIDTH,
  MAX_CLIP_PANEL_WIDTH,
  clampClipPanelWidth,
} from '@/stores/playerStore';
import { cn } from '@/utils/cn';
import {
  isVideoDetailEntranceTransitioning,
  navigateBackToVideos,
  VideoDetailLocationState,
  VideoDetailTransitionSource,
  waitForVideoDetailEntranceTransition,
} from '@/utils/videoTransition';
import { useVideosPageStore } from '@/stores/videosPageStore';
import { Button } from '@heroui/react';

interface VideoDetailPageProps {
  /** 当前播放的视频 ID（由保活容器传入，避免切走页面时路由参数失效） */
  videoId: string;
  /** 页面当前是否处于激活可见态（用于保活切走暂停与切回同步） */
  isVisible?: boolean;
}

export const VideoDetailPage: React.FC<VideoDetailPageProps> = ({ videoId, isVisible = true }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const locationState = location.state as VideoDetailLocationState | undefined;

  // 快照首次进入该视频时的路由状态，避免切去其它页面再切回时因 location.state 变化导致重载或丢失来源
  const [entryState] = useState<{
    initialTime?: number;
    preloadedVideo?: Video;
    preloadedSrc?: string | null;
    preloadedFile?: File | null;
    transitionSource?: VideoDetailTransitionSource;
    useFallbackEntrance: boolean;
    initialLocationKey: string;
  }>(() => ({
    initialTime: locationState?.initialTime,
    preloadedVideo: locationState?.preloadedVideo,
    preloadedSrc: locationState?.preloadedSrc,
    preloadedFile: locationState?.preloadedFile,
    transitionSource: locationState?.transitionSource,
    useFallbackEntrance: Boolean(
      locationState?.useFallbackEntrance && locationState?.transitionSource
    ),
    initialLocationKey: location.key,
  }));

  const {
    initialTime,
    preloadedVideo,
    preloadedSrc,
    preloadedFile,
    transitionSource,
    useFallbackEntrance,
  } = entryState;
  const headingRef = useRef<HTMLSpanElement>(null);
  const playerContainerRef = useRef<HTMLDivElement>(null);
  const mainContentRef = useRef<HTMLDivElement>(null);
  const hasBeenHiddenRef = useRef<boolean>(false);
  const needsRefreshOnVisibleRef = useRef<boolean>(false);
  const lastHandledLocationKeyRef = useRef<string>(entryState.initialLocationKey);
  const [isFallbackAnimating, setIsFallbackAnimating] = useState<boolean>(useFallbackEntrance);
  const [isViewTransitioning, setIsViewTransitioning] = useState<boolean>(
    () => !useFallbackEntrance && isVideoDetailEntranceTransitioning()
  );
  const [mainContentWidth, setMainContentWidth] = useState<number>(0);
  const [dragPanelWidth, setDragPanelWidth] = useState<number | null>(null);
  const [isResizingClipPanel, setIsResizingClipPanel] = useState<boolean>(false);

  const { directoryRef, directoryHandle, isScanning, isHandleRestoring, hasDirectoryPermission } =
    useDirectory();
  const isDesktopFullscreen = useDesktopFullscreen();
  const activeDirectory = useMemo(
    () =>
      directoryRef ||
      (directoryHandle ? { name: directoryHandle.name, handle: directoryHandle } : null),
    [directoryRef, directoryHandle]
  );
  const {
    isClipPanelOpen,
    setIsClipPanelOpen,
    clipPanelWidth,
    setClipPanelWidth,
    setEditingClip,
    detailFitMode,
    toggleDetailFitMode,
  } = usePlayerStore();

  // 控制片段面板挂载与过渡动画：关闭时等待 300ms 过渡完成再卸载 DOM，展开时通过双 rAF 触发平滑过渡
  const [shouldRenderClipPanel, setShouldRenderClipPanel] = useState(isClipPanelOpen);
  const [isClipPanelExpanded, setIsClipPanelExpanded] = useState(isClipPanelOpen);

  useEffect(() => {
    if (isClipPanelOpen) {
      setShouldRenderClipPanel(true);
      const rafId = requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setIsClipPanelExpanded(true);
        });
      });
      return () => cancelAnimationFrame(rafId);
    } else {
      setIsClipPanelExpanded(false);
      const timer = setTimeout(() => {
        setShouldRenderClipPanel(false);
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [isClipPanelOpen]);

  const [video, setVideo] = useState<Video | null>(() => preloadedVideo || null);
  const [videoFile, setVideoFile] = useState<File | null>(() => preloadedFile || null);
  const [videoSrc, setVideoSrc] = useState<string | null>(() =>
    preloadedFile ? null : preloadedSrc || null
  );
  const [clips, setClips] = useState<Clip[]>([]);
  const currentVideoTimeRef = useRef(initialTime ?? 0);
  const [isLoading, setIsLoading] = useState<boolean>(() => !preloadedVideo);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    currentVideoTimeRef.current = initialTime ?? 0;
  }, [initialTime]);

  // 卸载时仅清理属于当前视频的编辑态，避免覆盖新打开视频预置的编辑片段
  useEffect(() => {
    return () => {
      const currentEditing = usePlayerStore.getState().editingClip;
      if (currentEditing?.videoId === videoId) {
        usePlayerStore.getState().setEditingClip(null);
      }
    };
  }, [videoId]);

  // 记录保活隐藏经历；若从片段流等入口再次定向跳转到同一视频的新时间点，直接请求播放器 seek
  useEffect(() => {
    if (!isVisible) {
      hasBeenHiddenRef.current = true;
      return;
    }

    if (location.key !== lastHandledLocationKeyRef.current) {
      lastHandledLocationKeyRef.current = location.key;
      if (typeof locationState?.initialTime === 'number') {
        currentVideoTimeRef.current = locationState.initialTime;
        usePlayerStore.getState().requestSeek(locationState.initialTime);
      }
    }
  }, [isVisible, location.key, locationState?.initialTime]);

  // 从保活隐藏态切回可见且扫描完成后，后台静默同步最新视频元数据与片段列表（不重置播放器与播放进度）
  useEffect(() => {
    if (!isVisible) {
      needsRefreshOnVisibleRef.current = true;
      return;
    }

    if (
      !needsRefreshOnVisibleRef.current ||
      isScanning ||
      !activeDirectory ||
      !hasDirectoryPermission
    ) {
      return;
    }
    needsRefreshOnVisibleRef.current = false;

    let active = true;
    async function refreshMetadata() {
      try {
        const [latestVideo, latestClips] = await Promise.all([
          getVideoById(videoId),
          getClipsByVideoId(videoId),
        ]);
        if (!active) return;

        if (!latestVideo) {
          setError(t('videoDetail.videoNotFound'));
          return;
        }
        setVideo(latestVideo);
        setClips(latestClips);
      } catch (err) {
        console.error('Failed to refresh video metadata on return:', err);
      }
    }

    refreshMetadata();
    return () => {
      active = false;
    };
  }, [isVisible, isScanning, activeDirectory, hasDirectoryPermission, videoId, t]);

  // 降级入场动画结束后移除一次性动画类名，避免后续开关片段面板或切换全屏时重放
  useEffect(() => {
    if (!useFallbackEntrance) {
      setIsFallbackAnimating(false);
      return;
    }
    setIsFallbackAnimating(true);
    const timer = setTimeout(() => {
      setIsFallbackAnimating(false);
    }, 380);
    return () => clearTimeout(timer);
  }, [useFallbackEntrance, videoId]);

  // 监听原生 View Transition 进场动画落定后再放行视频解码器挂载，避免 4K 解码阻塞过渡合成
  useEffect(() => {
    if (useFallbackEntrance || !isVideoDetailEntranceTransitioning()) {
      setIsViewTransitioning(false);
      return;
    }
    let active = true;
    setIsViewTransitioning(true);
    waitForVideoDetailEntranceTransition().then(() => {
      if (active) {
        setIsViewTransitioning(false);
      }
    });
    return () => {
      active = false;
    };
  }, [useFallbackEntrance, videoId]);

  const isEntranceTransitioning = isViewTransitioning || isFallbackAnimating;

  // 降级入场或无过渡切换时在视图就绪后引导焦点至标题节点（原生 View Transition 由结束回调统一处理）
  useEffect(() => {
    if (!useFallbackEntrance || isLoading || !video) return;
    headingRef.current?.focus({ preventScroll: true });
  }, [useFallbackEntrance, isLoading, video]);

  // 更新当前视频时间引用（不触发页面重渲染）
  const handleCurrentTimeChange = useCallback((time: number) => {
    currentVideoTimeRef.current = time;
  }, []);

  // 获取最新视频播放时间（供打点表单按需读取）
  const getCurrentVideoTime = useCallback(() => currentVideoTimeRef.current, []);

  // 加载视频元数据与文件（若已存在预加载数据，则后台静默补全片段，不展示全局 Loading）
  useEffect(() => {
    if (!videoId) return;
    let active = true;

    async function loadVideoData() {
      if (!preloadedVideo) {
        setIsLoading(true);
      }
      setError(null);

      try {
        const v = preloadedVideo || (await getVideoById(videoId!));
        if (!active) return;

        if (!v) {
          setError(t('videoDetail.videoNotFound'));
          return;
        }
        if (!preloadedVideo) {
          setVideo(v);
        }

        const shouldLoadMedia =
          !preloadedSrc && !preloadedFile && Boolean(activeDirectory) && hasDirectoryPermission;

        // 并发读取片段列表与轻量媒体源句柄，避免阻塞进场过渡同时消除过渡后二次等待
        const [clipList, mediaSourceResult] = await Promise.all([
          getClipsByVideoId(videoId!),
          shouldLoadMedia && activeDirectory
            ? getVideoMediaSource(activeDirectory, v.folderName, v.fileName)
                .then((source) => ({ ok: true as const, source }))
                .catch((fileErr: unknown) => ({ ok: false as const, error: fileErr }))
            : Promise.resolve(null),
        ]);
        if (!active) return;

        setClips(clipList);
        setIsLoading(false);

        if (mediaSourceResult) {
          // 等待进场过渡动画落定后再提交媒体源，防止过渡期间 4K 解码与纹理分配抢占 GPU 合成线程
          await waitForVideoDetailEntranceTransition();
          if (!active) return;

          if (mediaSourceResult.ok) {
            setVideoFile(mediaSourceResult.source.file || null);
            setVideoSrc(
              mediaSourceResult.source.file ? null : mediaSourceResult.source.src || null
            );
          } else {
            console.error('Failed to load video media source from disk:', mediaSourceResult.error);
            setError(t('videoDetail.videoReadError'));
          }
        }
      } catch (err) {
        if (!active) return;
        console.error(err);
        setError(t('videoDetail.loadError'));
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    loadVideoData();

    return () => {
      active = false;
    };
  }, [
    videoId,
    preloadedVideo,
    preloadedSrc,
    preloadedFile,
    activeDirectory,
    hasDirectoryPermission,
    t,
  ]);

  // 监听主内容区域宽度，动态限制片段编辑面板最大宽度，防止挤压播放器
  useEffect(() => {
    const el = mainContentRef.current;
    if (!el) return;

    const updateWidth = () => {
      setMainContentWidth(el.clientWidth);
    };
    updateWidth();

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        setMainContentWidth(entry.contentRect.width);
      }
    });
    observer.observe(el);

    return () => observer.disconnect();
  }, [isLoading, video, activeDirectory, hasDirectoryPermission]);

  // 计算当前布局下片段编辑面板允许的最大宽度
  const maxClipPanelWidth = useMemo(() => {
    if (mainContentWidth <= 0) return MAX_CLIP_PANEL_WIDTH;
    // 桌面分栏布局下保证视频播放器至少保留 360px（含 16px 间距）
    if (mainContentWidth >= 700) {
      return Math.max(
        MIN_CLIP_PANEL_WIDTH,
        Math.min(MAX_CLIP_PANEL_WIDTH, Math.floor(mainContentWidth - 360 - 16))
      );
    }
    // 窄屏抽屉布局下不超过容器宽度的 85%
    return Math.max(
      MIN_CLIP_PANEL_WIDTH,
      Math.min(MAX_CLIP_PANEL_WIDTH, Math.floor(mainContentWidth * 0.85))
    );
  }, [mainContentWidth]);

  const resolvedClipPanelWidth = clampClipPanelWidth(
    dragPanelWidth ?? clipPanelWidth,
    maxClipPanelWidth
  );

  // 拖拽过程中实时更新临时宽度，不频繁写入持久化存储
  const handleClipPanelWidthChange = useCallback(
    (nextWidth: number) => {
      setDragPanelWidth(clampClipPanelWidth(nextWidth, maxClipPanelWidth));
    },
    [maxClipPanelWidth]
  );

  // 拖拽结束或键盘调整后提交并持久化最终宽度
  const handleClipPanelWidthCommit = useCallback(
    (nextWidth: number) => {
      const clamped = clampClipPanelWidth(nextWidth, maxClipPanelWidth);
      setClipPanelWidth(clamped);
      setDragPanelWidth(null);
    },
    [maxClipPanelWidth, setClipPanelWidth]
  );

  // 处理片段保存（新建或更新）
  const handleSaveClip = async (
    startTime: number,
    endTime: number,
    clipId?: string,
    tags?: string[]
  ): Promise<boolean> => {
    if (!videoId || !video) return false;

    const existingClip = clips.find((c) => c.id === clipId);
    const now = Date.now();
    const clipToSave: Clip = {
      id: clipId || generateClipId(),
      videoId,
      startTime,
      endTime,
      tags: tags || [],
      createdAt: existingClip?.createdAt || now,
      updatedAt: now,
    };

    try {
      await saveClip(clipToSave);
      const updatedList = await getClipsByVideoId(videoId);
      setClips(updatedList);

      // 同步持久化至根目录 .tikclip/library.json
      if (activeDirectory) {
        try {
          await syncVideoClips(activeDirectory, video, updatedList);
        } catch (syncErr) {
          console.warn('Failed to sync clips to library.json on save:', syncErr);
        }
      }

      return true;
    } catch (err) {
      console.error('Failed to save clip:', err);
      return false;
    }
  };

  // 处理片段删除
  const handleDeleteClip = async (clipId: string) => {
    if (!videoId || !video) return;
    try {
      await deleteClip(clipId, videoId);
      const updatedList = await getClipsByVideoId(videoId);
      setClips(updatedList);

      // 同步持久化至根目录 .tikclip/library.json
      if (activeDirectory) {
        try {
          await syncVideoClips(activeDirectory, video, updatedList);
        } catch (syncErr) {
          console.warn('Failed to sync clips to library.json on delete:', syncErr);
        }
      }
    } catch (err) {
      console.error('Failed to delete clip:', err);
    }
  };

  // 返回上一级界面：显式关闭当前保活播放页；从视频库进入时执行反向卡片缩回过渡，其它来源直接返回
  const handleBack = useCallback(() => {
    useVideosPageStore.getState().setActiveVideoDetailId(null);

    const canUseHistoryBack =
      !hasBeenHiddenRef.current && Boolean(window.history.state && window.history.state.idx > 0);
    if (transitionSource === 'videos' && video?.id) {
      navigateBackToVideos({
        navigate,
        videoId: video.id,
        playerElement: playerContainerRef.current,
        hasHistoryBack: canUseHistoryBack,
      });
      return;
    }

    if (canUseHistoryBack) {
      navigate(-1);
    } else {
      navigate('/videos');
    }
  }, [navigate, transitionSource, video]);

  if (isHandleRestoring || isLoading) {
    return <EmptyState type="loading" />;
  }

  if (!activeDirectory) {
    return <EmptyState type="no-directory" />;
  }

  if (!hasDirectoryPermission) {
    return <EmptyState type="permission-needed" />;
  }

  // 处理视频不存在或读取错误的情况
  if (error || !video) {
    return (
      <div className="bg-surface/40 flex flex-1 flex-col items-center justify-center p-8 text-center">
        <div className="bg-danger/10 text-danger mb-3 flex size-12 items-center justify-center rounded-full">
          <Icon icon="lucide:alert-circle" className="size-6" />
        </div>
        <h3 className="mb-1 text-sm font-semibold">{error || t('videoDetail.videoUnavailable')}</h3>
        <p className="text-foreground-muted mb-4 max-w-sm text-xs">
          {t('videoDetail.videoUnavailableDesc')}
        </p>
        <Button variant="secondary" size="sm" onClick={handleBack}>
          {t('videoDetail.back')}
        </Button>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex h-full min-h-0 flex-1 flex-col p-4 md:p-6 lg:p-8',
        !isDesktopFullscreen && '@container'
      )}
    >
      {/* 移动端片段面板背景遮罩 */}
      {shouldRenderClipPanel && (
        <div
          onClick={() => {
            setIsClipPanelOpen(false);
            setEditingClip(null);
          }}
          aria-hidden="true"
          className={cn(
            'fixed inset-0 z-40 bg-black/40 backdrop-blur-xs transition-opacity duration-300 @3xl:hidden',
            isClipPanelExpanded
              ? 'pointer-events-auto opacity-100'
              : 'pointer-events-none opacity-0'
          )}
        />
      )}

      {/* 顶部返回导航栏 */}
      <div
        data-vt-header={isVisible && transitionSource ? 'true' : undefined}
        className={cn(
          'flex items-center justify-between pb-3 select-none',
          isFallbackAnimating && 'video-detail-header-enter'
        )}
      >
        <div className="flex items-center gap-2.5 truncate">
          <Button
            isIconOnly
            variant="tertiary"
            size="sm"
            onClick={handleBack}
            aria-label={t('videoDetail.back')}
            className="size-7"
          >
            <Icon icon="lucide:arrow-left" className="size-4" />
          </Button>
          <span
            ref={headingRef}
            tabIndex={-1}
            data-video-detail-heading={isVisible ? 'true' : undefined}
            className="text-md text-foreground truncate font-semibold outline-none"
            title={video.name}
          >
            {video.name}
          </span>
          {/* 片段数量 */}
          {isClipPanelOpen && (
            <span className="text-foreground-muted hidden text-xs sm:inline">
              ({t('videoDetail.clipCount', { count: clips.length })})
            </span>
          )}
        </div>
      </div>

      {/* 主内容区域：视频播放器 + 片段面板 */}
      <div
        ref={mainContentRef}
        className={cn(
          'relative flex min-h-0 min-w-0 flex-1',
          isResizingClipPanel ? 'transition-none' : 'transition-all duration-300 ease-in-out',
          isClipPanelExpanded ? '@3xl:gap-4' : 'gap-0'
        )}
      >
        {/* 视频播放器容器 */}
        <div
          ref={playerContainerRef}
          data-vt-hero={isVisible && transitionSource === 'videos' ? 'true' : undefined}
          data-vt-player={isVisible && transitionSource === 'coverflow' ? 'true' : undefined}
          className={cn(
            'flex h-full min-w-0 flex-1',
            isFallbackAnimating && transitionSource === 'videos' && 'video-detail-enter-videos',
            isFallbackAnimating &&
              transitionSource === 'coverflow' &&
              'video-detail-enter-coverflow'
          )}
        >
          <VideoPlayer
            file={videoFile}
            src={videoSrc}
            videoCacheKey={video.id}
            initialTime={initialTime}
            showScissorsButton={true}
            onCurrentTimeChange={handleCurrentTimeChange}
            hasPrevious={false}
            hasNext={false}
            enableKeyboardShortcuts={isVisible}
            isSuspended={!isVisible}
            fitMode={detailFitMode}
            onToggleFitMode={toggleDetailFitMode}
            transitionCoverBlob={transitionSource === 'videos' ? (video.thumbnail ?? null) : null}
            deferMediaLoad={isEntranceTransitioning}
            onRevealInExplorer={
              isTauri() && activeDirectory?.path
                ? () => {
                    revealVideoInFileManager(activeDirectory, video);
                  }
                : undefined
            }
          />
        </div>

        {/* 右侧片段面板 */}
        {shouldRenderClipPanel && (
          <div
            data-vt-panel={
              isVisible && transitionSource && isClipPanelExpanded ? 'true' : undefined
            }
            style={{ '--clip-panel-width': `${resolvedClipPanelWidth}px` } as React.CSSProperties}
            className={cn(
              'h-full shrink-0',
              isResizingClipPanel ? 'transition-none' : 'transition-all duration-300 ease-in-out',
              // 移动端样式：从右侧悬浮滑出
              'fixed inset-y-0 right-0 z-50 w-[var(--clip-panel-width)] max-w-[85vw] p-4',
              // 桌面端给标题栏空位
              isTauri() ? 'pt-10' : '',
              // 桌面端样式：常规 flex 侧边栏与折叠过渡
              '@3xl:static @3xl:inset-auto @3xl:z-auto @3xl:max-w-none @3xl:p-0',
              isClipPanelExpanded
                ? 'translate-x-0 opacity-100 @3xl:w-[var(--clip-panel-width)]'
                : 'pointer-events-none translate-x-full opacity-0 overflow-hidden @3xl:w-0 @3xl:translate-x-[calc(100%+3rem)]',
              isFallbackAnimating && isClipPanelExpanded && 'video-detail-panel-enter'
            )}
          >
            <div className="h-full w-full @3xl:w-[var(--clip-panel-width)]">
              <ClipPanel
                videoDuration={video.duration}
                getCurrentVideoTime={getCurrentVideoTime}
                clips={clips}
                onSaveClip={handleSaveClip}
                onDeleteClip={handleDeleteClip}
                panelWidth={resolvedClipPanelWidth}
                minWidth={MIN_CLIP_PANEL_WIDTH}
                maxWidth={maxClipPanelWidth}
                defaultWidth={DEFAULT_CLIP_PANEL_WIDTH}
                onPanelWidthChange={handleClipPanelWidthChange}
                onPanelWidthCommit={handleClipPanelWidthCommit}
                onResizingChange={setIsResizingClipPanel}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
