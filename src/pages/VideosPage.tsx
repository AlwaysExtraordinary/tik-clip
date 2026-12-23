import React, { useEffect, useLayoutEffect, useState, useMemo, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Video } from '@/types/video';
import { getAllVideos, deleteVideo } from '@/db/videos';
import { VideoThumbnail, CoverPreviewTriggerPayload } from '@/components/video/VideoThumbnail';
import { CoverFlipPreview, CoverFlipSource } from '@/components/video/CoverFlipPreview';
import { EmptyState } from '@/components/video/EmptyState';
import { useDirectory } from '@/hooks/useDirectory';
import { Icon } from '@iconify/react';
import { CloseButton, Dropdown, SearchField } from '@heroui/react';
import { FilterSelect } from '@/components/general/FilterSelect';
import { hideVideoInDataJson, isTauri, openPathInOs } from '@/services/fileSystem/index';
import { ConfirmModal } from '@/components/general/ConfirmModal';
import { VideoDetailsModal } from '@/components/video/VideoDetailsModal';
import { cn } from '@/utils/cn';
import { getCoverRatioMetrics } from '@/utils/coverAspectRatio';
import { navigateToVideoDetail, notifyVideosPageReturnReady } from '@/utils/videoTransition';
import { useSettingsStore } from '@/stores/settingsStore';
import { useVideosPageStore } from '@/stores/videosPageStore';

export const VideosPage: React.FC = () => {
  const { t } = useTranslation();
  const { showSinglePageCover, coverAspectRatio } = useSettingsStore();
  const {
    cachedVideos,
    cachedDirectoryKey,
    hasLoadedOnce,
    selectedCategory,
    selectedActor,
    sortBy,
    searchQuery,
    scrollTop: savedScrollTop,
    returningVideoId,
    setCachedVideos,
    updateCachedVideo,
    removeCachedVideo,
    setSelectedCategory,
    setSelectedActor,
    setSortBy,
    setSearchQuery,
    setScrollTop,
  } = useVideosPageStore();

  const coverMetrics = useMemo(() => getCoverRatioMetrics(coverAspectRatio), [coverAspectRatio]);
  const isPortraitGrid =
    (showSinglePageCover ? coverMetrics.singleAspectRatio : coverMetrics.fullAspectRatio) < 1;
  const navigate = useNavigate();

  const { directoryRef, directoryHandle, isScanning, isHandleRestoring, hasDirectoryPermission } =
    useDirectory();
  const activeDirectory = useMemo(
    () =>
      directoryRef ||
      (directoryHandle ? { name: directoryHandle.name, handle: directoryHandle } : null),
    [directoryRef, directoryHandle]
  );
  const directoryKey = activeDirectory ? activeDirectory.path || activeDirectory.name : null;
  const hasValidCache = hasLoadedOnce && cachedDirectoryKey === directoryKey;

  const [videos, setVideos] = useState<Video[]>(() => (hasValidCache ? cachedVideos : []));
  const [isLoading, setIsLoading] = useState<boolean>(() => !hasValidCache);
  const [eagerVisibleIds, setEagerVisibleIds] = useState<Set<string> | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const lastScrollTopRef = useRef<number>(savedScrollTop);
  const hasRestoredScrollRef = useRef<boolean>(false);

  // 封面 3D 翻转预览状态
  const [coverFlipSource, setCoverFlipSource] = useState<CoverFlipSource | null>(null);

  // 隐藏视频确认弹窗状态
  const [isShowHideConfirm, setIsShowHideConfirm] = useState<boolean>(false);
  const [hideConfirmVideo, setHideConfirmVideo] = useState<Video | null>(null);

  // 详细信息弹窗状态
  const [detailsModalVideo, setDetailsModalVideo] = useState<Video | null>(null);

  // 清除筛选条件（重置类别与演员筛选，保留搜索词与排序方式）
  const clearFilters = useCallback(() => {
    setSelectedCategory(null);
    setSelectedActor(null);
  }, [setSelectedCategory, setSelectedActor]);

  // 是否存在生效中的筛选条件
  const hasActiveFilters = Boolean(
    (selectedCategory && selectedCategory !== 'all') || (selectedActor && selectedActor !== 'all')
  );

  // 重置筛选与搜索条件
  const resetFilters = useCallback(() => {
    setSelectedCategory(null);
    setSelectedActor(null);
    setSearchQuery('');
  }, [setSelectedCategory, setSelectedActor, setSearchQuery]);

  // 检查视频库中是否有任何类别或演员（用于保持选择器结构稳定）
  const hasAnyCategory = useMemo(() => {
    return videos.some((v) => Boolean(v.category && v.category.trim()));
  }, [videos]);

  const hasAnyActor = useMemo(() => {
    return videos.some((v) => Boolean(v.actor && v.actor.trim()));
  }, [videos]);

  // 根据当前已选演员动态级联计算可用类别列表
  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    for (const v of videos) {
      const matchActor =
        !selectedActor || selectedActor === 'all'
          ? true
          : Boolean(v.actor && v.actor.includes(selectedActor));
      if (matchActor && v.category && v.category.trim()) {
        const parts = v.category.split(/[,，/、;\s]+/);
        for (const p of parts) {
          const trimmed = p.trim();
          if (trimmed) {
            set.add(trimmed);
          }
        }
      }
    }
    return Array.from(set).sort();
  }, [videos, selectedActor]);

  // 根据当前已选类别动态级联计算可用演员列表
  const availableActors = useMemo(() => {
    const set = new Set<string>();
    for (const v of videos) {
      const matchCategory =
        !selectedCategory || selectedCategory === 'all'
          ? true
          : Boolean(v.category && v.category.includes(selectedCategory));
      if (matchCategory && v.actor && v.actor.trim()) {
        const parts = v.actor.split(/[,，/、;\s]+/);
        for (const p of parts) {
          const trimmed = p.trim();
          if (trimmed) {
            set.add(trimmed);
          }
        }
      }
    }
    return Array.from(set).sort();
  }, [videos, selectedCategory]);

  // 当筛选条件改变后，若已选类别无符合条件则自动回退显示默认项
  useEffect(() => {
    if (
      selectedCategory &&
      selectedCategory !== 'all' &&
      !availableCategories.includes(selectedCategory)
    ) {
      setSelectedCategory(null);
    }
  }, [availableCategories, selectedCategory, setSelectedCategory]);

  // 当筛选条件改变后，若已选演员无符合条件则自动回退显示默认项
  useEffect(() => {
    if (selectedActor && selectedActor !== 'all' && !availableActors.includes(selectedActor)) {
      setSelectedActor(null);
    }
  }, [availableActors, selectedActor, setSelectedActor]);

  // 依据筛选器、搜索词与排序方式计算当前显示的视频列表
  const filteredVideos = useMemo(() => {
    const queryTerms = searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);

    const list = videos.filter((v) => {
      const matchCategory =
        !selectedCategory || selectedCategory === 'all'
          ? true
          : Boolean(v.category && v.category.includes(selectedCategory));

      const matchActor =
        !selectedActor || selectedActor === 'all'
          ? true
          : Boolean(v.actor && v.actor.includes(selectedActor));

      const matchSearch =
        queryTerms.length === 0 ||
        queryTerms.every(
          (term) =>
            (v.name && v.name.toLowerCase().includes(term)) ||
            (v.actor && v.actor.toLowerCase().includes(term)) ||
            (v.category && v.category.toLowerCase().includes(term))
        );

      return matchCategory && matchActor && matchSearch;
    });

    return list.sort((a, b) => {
      if (sortBy === 'clipsCount') {
        const countDiff = b.clipsCount - a.clipsCount;
        if (countDiff !== 0) return countDiff;
      }
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });
  }, [videos, selectedCategory, selectedActor, searchQuery, sortBy]);

  // 卡片操作列表
  const videoActionList = [
    {
      text: t('videos.revealInExplorer'),
      key: 'reveal',
      iconName: 'lucide:folder-symlink',
      isShow: isTauri() && activeDirectory?.path,
    },
    {
      text: t('videos.hideVideo'),
      key: 'delete',
      iconName: 'lucide:image-off',
      isShow: true,
      textColorClass: 'text-danger',
    },
  ];

  // 加载视频列表（若已有同目录缓存则后台静默刷新，避免返回时闪烁 Loading）
  useEffect(() => {
    let active = true;

    async function loadVideos() {
      if (!hasValidCache) {
        setIsLoading(true);
      }
      try {
        const list = await getAllVideos();
        if (active) {
          setVideos(list);
          setCachedVideos(list, directoryKey);
        }
      } catch (err) {
        console.error('Failed to load videos:', err);
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    if (!isScanning) {
      loadVideos();
    }

    return () => {
      active = false;
    };
  }, [isScanning, directoryKey, hasValidCache, setCachedVideos]);

  // 组件卸载时保存当前滚动位置，确保切换导航后再返回可恢复现场
  useEffect(() => {
    return () => {
      setScrollTop(lastScrollTopRef.current);
    };
  }, [setScrollTop]);

  // 挂载后同步恢复上次滚动位置；若处于从播放页反向缩回过渡，则探测视口内可见卡片并提前创建缩略图 URL
  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) {
      if (returningVideoId) {
        notifyVideosPageReturnReady();
      }
      return;
    }

    if (!hasRestoredScrollRef.current) {
      hasRestoredScrollRef.current = true;
      if (savedScrollTop > 0) {
        container.scrollTop = savedScrollTop;
        lastScrollTopRef.current = savedScrollTop;
      }
    }

    if (!returningVideoId) {
      return;
    }

    const escapedId =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(returningVideoId)
        : returningVideoId.replace(/["\\]/g, '\\$&');
    const targetCard = container.querySelector<HTMLElement>(`[data-video-card-id="${escapedId}"]`);
    if (targetCard) {
      const rect = targetCard.getBoundingClientRect();
      if (rect.bottom <= 0 || rect.top >= window.innerHeight) {
        targetCard.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        lastScrollTopRef.current = container.scrollTop;
      }
    }

    const visibleIds = new Set<string>([returningVideoId]);
    const margin = 120;
    container.querySelectorAll<HTMLElement>('[data-video-card-id]').forEach((el) => {
      const id = el.dataset.videoCardId;
      if (!id) return;
      const rect = el.getBoundingClientRect();
      if (rect.bottom >= -margin && rect.top <= window.innerHeight + margin) {
        visibleIds.add(id);
      }
    });

    setEagerVisibleIds(visibleIds);
  }, [returningVideoId, savedScrollTop, isLoading, videos.length]);

  // 等待本帧所有提前加载的缩略图将 <img> 提交到 DOM 后，再通知 View Transition 开始解码与截帧
  useLayoutEffect(() => {
    if (!returningVideoId || !eagerVisibleIds) return;
    queueMicrotask(() => {
      notifyVideosPageReturnReady();
    });
  }, [returningVideoId, eagerVisibleIds]);

  /**
   * 打开视频封面 3D 翻转放大预览
   * @param video 目标视频
   * @param payload 缩略图节点与几何信息
   */
  const handleOpenCoverPreview = useCallback(
    (video: Video, payload: CoverPreviewTriggerPayload) => {
      setCoverFlipSource({
        video,
        ...payload,
      });
    },
    []
  );

  // 封面翻转缩小归位后释放原位置留白
  const handleCoverPreviewClosed = useCallback(() => {
    setCoverFlipSource(null);
  }, []);

  // 从实时视频列表中解析当前预览视频，确保编辑元数据后卡片背面立即刷新且不重启展开动画
  const activePreviewVideo = useMemo(() => {
    if (!coverFlipSource) return null;
    return videos.find((v) => v.id === coverFlipSource.video.id) ?? coverFlipSource.video;
  }, [coverFlipSource, videos]);

  // 在系统文件管理器中打开指定视频目录（仅桌面端可用）
  const handleRevealVideoInExplorer = useCallback(
    (targetVideo: Video) => {
      const dirPath = activeDirectory?.path;
      if (!dirPath) return;
      const sep = dirPath.includes('\\') ? '\\' : '/';
      const fullPath = `${dirPath.replace(/[\\/]+$/, '')}${sep}${targetVideo.folderName}`;
      openPathInOs(fullPath);
    },
    [activeDirectory]
  );

  /**
   * 从视频库卡片跳转至视频详情播放页（携带预加载元数据与共享元素过渡）
   * @param targetVideo 目标视频
   * @param sourceEl 源封面卡片 DOM 节点
   */
  const handleOpenVideo = useCallback(
    (targetVideo: Video, sourceEl?: HTMLElement | null) => {
      const currentTop = scrollContainerRef.current?.scrollTop ?? lastScrollTopRef.current;
      lastScrollTopRef.current = currentTop;
      setScrollTop(currentTop);
      navigateToVideoDetail({
        navigate,
        videoId: targetVideo.id,
        source: 'videos',
        sourceElement: sourceEl,
        state: {
          preloadedVideo: targetVideo,
        },
      });
    },
    [navigate, setScrollTop]
  );

  /**
   * 从封面翻转卡片背面直接跳转至视频详情播放页
   * @param targetVideo 目标视频
   * @param sourceEl 当前放大卡片 DOM 节点
   */
  const handlePlayFromCoverPreview = useCallback(
    (targetVideo: Video, sourceEl?: HTMLElement | null) => {
      const currentTop = scrollContainerRef.current?.scrollTop ?? lastScrollTopRef.current;
      lastScrollTopRef.current = currentTop;
      setScrollTop(currentTop);
      navigateToVideoDetail({
        navigate,
        videoId: targetVideo.id,
        source: 'videos',
        sourceElement: sourceEl,
        beforeNavigate: () => setCoverFlipSource(null),
        state: {
          preloadedVideo: targetVideo,
        },
      });
    },
    [navigate, setScrollTop]
  );

  // 从封面翻转卡片背面打开视频详细信息编辑弹窗
  const handleEditFromCoverPreview = useCallback((targetVideo: Video) => {
    setDetailsModalVideo(targetVideo);
  }, []);

  // 隐藏视频
  const handleDeleteVideo = async (video: Video) => {
    // 从列表与缓存中隐藏/删除
    setVideos((prev) => prev.filter((v) => v.id !== video.id));
    removeCachedVideo(video.id);

    // 写入 data.json hidden: true
    if (activeDirectory) {
      try {
        await hideVideoInDataJson(activeDirectory, video.folderName);
      } catch (err) {
        console.warn('Failed to write hidden: true to data.json:', err);
      }
    }

    // 从 Dexie 数据库中删除
    try {
      await deleteVideo(video.id);
    } catch (err) {
      console.error('Failed to delete video from DB:', err);
    }
  };

  if (isHandleRestoring) {
    return <EmptyState type="loading" />;
  }

  if (!activeDirectory) {
    return <EmptyState type="no-directory" />;
  }

  if (!hasDirectoryPermission) {
    return <EmptyState type="permission-needed" />;
  }

  if (isScanning) {
    return <EmptyState type="scanning" />;
  }

  if (isLoading) {
    return <EmptyState type="loading" />;
  }

  if (videos.length === 0) {
    return (
      <EmptyState
        type="no-videos"
        title={t('videos.noVideosTitle')}
        description={t('videos.noVideosDesc')}
      />
    );
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* 顶部筛选与排序工具栏 */}
      <div className="flex items-center justify-between gap-2 sm:gap-3 px-4 md:px-6 lg:px-8 pt-4 pb-1 shrink-0 flex-nowrap min-w-0">
        {/* 左侧筛选与排序项 */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0 flex-nowrap">
          {/* 种类筛选 */}
          {hasAnyCategory && (
            <FilterSelect
              value={selectedCategory}
              onChange={setSelectedCategory}
              icon="lucide:chart-column-stacked"
              defaultLabel={t('videos.allCategories')}
              options={availableCategories}
              placeholder={t('videos.filterByCategory')}
              ariaLabel={t('videos.filterByCategory')}
              shrinkPoint="md"
            />
          )}

          {/* 演员筛选 */}
          {hasAnyActor && (
            <FilterSelect
              value={selectedActor}
              onChange={setSelectedActor}
              icon="lucide:user"
              defaultLabel={t('videos.allActors')}
              options={availableActors}
              placeholder={t('videos.filterByActor')}
              ariaLabel={t('videos.filterByActor')}
              shrinkPoint="md"
            />
          )}

          {/* 排序选择器 */}
          <FilterSelect
            value={sortBy === 'clipsCount' ? t('videos.sortByClipCount') : null}
            onChange={(val) =>
              setSortBy(val === t('videos.sortByClipCount') ? 'clipsCount' : 'name')
            }
            icon="lucide:arrow-up-down"
            defaultLabel={t('videos.defaultSort')}
            options={[t('videos.sortByClipCount')]}
            placeholder={t('videos.sortBy')}
            ariaLabel={t('videos.sortBy')}
            shrinkPoint="md"
          />

          {/* 清除筛选按钮 */}
          {hasActiveFilters && (
            <CloseButton
              onPress={clearFilters}
              aria-label={t('common.clearFilters')}
              className="rounded-full text-foreground-muted hover:text-foreground"
            >
              <Icon icon="lucide:x" className="size-3.5 m-0" aria-hidden="true" />
            </CloseButton>
          )}
        </div>

        {/* 右侧搜索框 */}
        <div className="ml-auto min-w-30 max-w-64 flex-1 sm:flex-initial sm:w-56 md:w-64">
          <SearchField
            value={searchQuery}
            onChange={setSearchQuery}
            aria-label={t('videos.searchPlaceholder')}
            className="w-full"
          >
            <SearchField.Group className="h-7.5 rounded-full text-xs min-h-0 py-1.5 pl-2 pr-2 flex items-center bg-field shadow-field">
              <SearchField.SearchIcon className="size-3.5 text-foreground-muted shrink-0 me-1 ms-0.5 sm:ms-1">
                <Icon icon="lucide:search" className="size-3.5" />
              </SearchField.SearchIcon>
              <SearchField.Input
                placeholder={t('videos.searchPlaceholder')}
                className="text-[11px] sm:text-[12px] py-0 px-0 flex-1 min-w-0 placeholder:text-foreground-muted focus:outline-none bg-transparent"
              />
              <SearchField.ClearButton
                className="size-4.5 rounded-full p-0 flex items-center justify-center shrink-0 me-0.5 text-foreground-muted 
                 hover:text-foreground hover:bg-surface-active/60 transition-colors cursor-pointer [&>svg]:m-0"
              >
                <Icon icon="lucide:x" className="size-3" />
              </SearchField.ClearButton>
            </SearchField.Group>
          </SearchField>
        </div>
      </div>

      {/* 可滚动网格容器 */}
      <div
        ref={scrollContainerRef}
        onScroll={(e) => {
          lastScrollTopRef.current = e.currentTarget.scrollTop;
        }}
        className="flex-1 overflow-y-auto p-4 md:p-6 md:pt-4 lg:p-8 lg:pt-4"
      >
        {filteredVideos.length === 0 ? (
          <EmptyState type="no-filter-results" onAction={resetFilters} className="bg-transparent" />
        ) : (
          <div
            className={cn(
              'grid gap-4 sm:gap-6 pb-8 transition-all duration-300',
              isPortraitGrid
                ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7'
                : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'
            )}
          >
            {filteredVideos.map((video) => (
              <div key={video.id} className="flex flex-col transition-transform duration-200 group">
                {/* 缩略图容器 */}
                <VideoThumbnail
                  videoId={video.id}
                  thumbnailBlob={video.thumbnail}
                  alt={video.name}
                  hasCover={video.hasCover}
                  isPreviewing={coverFlipSource?.video.id === video.id}
                  eagerLoad={
                    returningVideoId === video.id || Boolean(eagerVisibleIds?.has(video.id))
                  }
                  onSelect={(sourceEl) => handleOpenVideo(video, sourceEl)}
                  // 3D 卡片翻转放大查看封面
                  onOpenCoverPreview={(payload) => handleOpenCoverPreview(video, payload)}
                />
                {/* 缩略图下方的视频信息 */}
                <div className="mt-2.5 px-1 text-left">
                  <div className="flex items-center justify-between gap-2 h-7">
                    {/* 标题 */}
                    <div
                      className="min-w-0 flex-1 text-xs font-semibold text-foreground truncate py-0.5 border border-transparent"
                      title={video.name}
                    >
                      {video.name}
                    </div>
                    {/* 操作按钮 */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDetailsModalVideo(video);
                        }}
                        className="p-1 rounded-md hover:bg-surface-hover text-foreground-muted hover:text-foreground 
                      cursor-pointer flex items-center justify-center opacity-0 group-hover:opacity-100 ease-in transition-opacity duration-200"
                        aria-label={t('videos.details')}
                      >
                        <Icon icon="lucide:pencil-line" className="size-3.5" />
                      </button>

                      {/* 操作列表 */}
                      <Dropdown>
                        <Dropdown.Trigger
                          className="p-1 rounded-md hover:bg-surface-hover text-foreground-muted hover:text-foreground cursor-pointer flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200"
                          aria-label={t('common.more')}
                        >
                          <Icon icon="lucide:ellipsis" className="size-3.5" />
                        </Dropdown.Trigger>

                        {/* 操作列表 */}
                        <Dropdown.Popover className="min-w-30 rounded-xl">
                          <Dropdown.Menu
                            onAction={(key) => {
                              if (key === 'delete') {
                                // 隐藏视频
                                setHideConfirmVideo(video);
                                setIsShowHideConfirm(true);
                              } else if (key === 'reveal' && activeDirectory?.path) {
                                const dirPath = activeDirectory.path;
                                const sep = dirPath.includes('\\') ? '\\' : '/';
                                const fullPath = `${dirPath.replace(/[\\/]+$/, '')}${sep}${video.folderName}`;
                                openPathInOs(fullPath);
                              }
                            }}
                          >
                            {/* 操作列表 */}
                            {videoActionList
                              .filter((item) => item.isShow)
                              .map((item) => (
                                <Dropdown.Item
                                  key={item.key}
                                  id={item.key}
                                  className="rounded-md px-1.5 py-1 min-h-0"
                                >
                                  <div
                                    className={cn(
                                      'flex items-center gap-2 w-full text-xs font-medium rounded-xl',
                                      item.textColorClass ? item.textColorClass : 'text-foreground'
                                    )}
                                  >
                                    <Icon icon={item.iconName} className="size-3.5" />
                                    <div>{item.text}</div>
                                  </div>
                                </Dropdown.Item>
                              ))}
                          </Dropdown.Menu>
                        </Dropdown.Popover>
                      </Dropdown>
                    </div>
                  </div>

                  <p className="text-[11px] text-foreground-muted font-medium mt-0.5">
                    {t('videos.clipCount', { count: video.clipsCount })}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 封面 3D 卡片翻转放大预览层 */}
      <CoverFlipPreview
        source={coverFlipSource}
        video={activePreviewVideo}
        onClosed={handleCoverPreviewClosed}
        onPlayVideo={handlePlayFromCoverPreview}
        onEditVideo={handleEditFromCoverPreview}
        onRevealVideo={isTauri() && activeDirectory?.path ? handleRevealVideoInExplorer : undefined}
        isSuspended={Boolean(detailsModalVideo)}
      />

      {/* 隐藏视频确认弹窗 */}
      <ConfirmModal
        isOpen={isShowHideConfirm}
        onClose={() => {
          setHideConfirmVideo(null);
          setIsShowHideConfirm(false);
        }}
        onConfirm={async () => {
          if (hideConfirmVideo) {
            await handleDeleteVideo(hideConfirmVideo);
            setHideConfirmVideo(null);
            setIsShowHideConfirm(false);
          }
        }}
        title={t('videos.hideConfirmTitle')}
        content={t('videos.hideConfirmContent')}
        confirmText={t('videos.confirmHide')}
        confirmVariant="danger"
        iconName="lucide:eye-off"
      />

      {/* 视频详细信息弹窗 */}
      <VideoDetailsModal
        isOpen={Boolean(detailsModalVideo)}
        video={detailsModalVideo}
        activeDirectory={activeDirectory}
        onClose={() => setDetailsModalVideo(null)}
        onSaved={(updatedVideo) => {
          setVideos((prev) => prev.map((v) => (v.id === updatedVideo.id ? updatedVideo : v)));
          updateCachedVideo(updatedVideo);
        }}
      />
    </div>
  );
};
