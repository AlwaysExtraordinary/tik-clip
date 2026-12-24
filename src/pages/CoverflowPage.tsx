import React, { useEffect, useState, useRef, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getAllClips } from '@/db/clips';
import { getAllVideos } from '@/db/videos';
import { Clip } from '@/types/clip';
import { Video } from '@/types/video';
import { useDirectory } from '@/hooks/useDirectory';
import { useClipsFeedStore } from '@/stores/clipsFeedStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useResolvedTheme } from '@/hooks/useTheme';
import { Icon } from '@iconify/react';
import { EmptyState } from '@/components/video/EmptyState';
import {
  CoverflowBackground,
  CoverflowBackgroundHandle,
} from '@/components/coverflow/CoverflowBackground';
import { CoverflowCanvas } from '@/components/coverflow/CoverflowCanvas';
import { CoverflowNavbar } from '@/components/coverflow/CoverflowNavbar';
import { MovieInfoPanel } from '@/components/coverflow/MovieInfoPanel';
import { ControlButtons } from '@/components/coverflow/ControlButtons';
import { CoverflowScene } from '@/components/coverflow/three/coverflowScene';
import {
  CoverflowActorOption,
  CoverflowMovie,
  VIEW_STATES,
  ViewMode,
  ViewState,
} from '@/components/coverflow/types';
import { parseTagList } from '@/utils/common';
import { navigateToVideoDetail } from '@/utils/videoTransition';
import { getVideoDisplayTitle, getVideoMediaSource } from '@/services/fileSystem/index';

interface CoverflowPageProps {
  isVisible?: boolean;
}

// 将片段数组按视频 ID 分组并按起始时间升序排序
const groupClipsByVideoId = (allClips: Clip[]): Map<string, Clip[]> => {
  const map = new Map<string, Clip[]>();
  for (const clip of allClips) {
    let list = map.get(clip.videoId);
    if (!list) {
      list = [];
      map.set(clip.videoId, list);
    }
    list.push(clip);
  }
  map.forEach((list) => {
    list.sort((a, b) => a.startTime - b.startTime);
  });
  return map;
};

// 生成单个视频片段集合的轻量比对签名，用于检测片段增删改变动
const getClipsSignature = (clips?: Clip[]): string => {
  if (!clips || clips.length === 0) return '';
  return clips
    .map(
      (c) =>
        `${c.id}:${c.updatedAt}:${Math.floor(c.startTime)}-${Math.floor(c.endTime)}:${(c.tags || []).join(',')}`
    )
    .join('|');
};

const getInitialViewMode = (): ViewMode => {
  try {
    const saved = localStorage.getItem('tik_clip_coverflow_view_mode');
    if (saved === 'front' || saved === 'angled' || saved === 'vertical') {
      return saved;
    }
  } catch {
    // 忽略存储错误
  }
  return 'front';
};

/**
 * 3D Coverflow 沉浸式封面流页面
 * 呈现类似经典 iTunes / 抖音的 3D 碟盒流式交互体验
 */
export const CoverflowPage: React.FC<CoverflowPageProps> = ({ isVisible = true }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    showCoverflowPreview,
    coverflowLoopScroll,
    coverflowBackground,
    coverAspectRatio,
    blurCovers,
  } = useSettingsStore();
  const { mode: resolvedThemeMode, palette: activeThemePalette } = useResolvedTheme();

  const { directoryRef, directoryHandle, isScanning, hasDirectoryPermission } = useDirectory();
  const activeDirectory = useMemo(
    () =>
      directoryRef ||
      (directoryHandle ? { name: directoryHandle.name, handle: directoryHandle } : null),
    [directoryRef, directoryHandle]
  );

  const [scene, setScene] = useState<CoverflowScene | null>(null);
  const sceneRef = useRef<CoverflowScene | null>(null);
  const backgroundRef = useRef<CoverflowBackgroundHandle | null>(null);
  const [movies, setMovies] = useState<CoverflowMovie[]>([]);
  const moviesRef = useRef<CoverflowMovie[]>([]);

  useEffect(() => {
    sceneRef.current = scene;
  }, [scene]);

  useEffect(() => {
    moviesRef.current = movies;
  }, [movies]);

  const [currentMovie, setCurrentMovie] = useState<CoverflowMovie | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [totalMovies, setTotalMovies] = useState(0);
  const [viewState, setViewState] = useState<ViewState>(VIEW_STATES.LIST);
  const viewStateRef = useRef<ViewState>(VIEW_STATES.LIST);
  const latestMovieInfoRef = useRef<{
    movie: CoverflowMovie | null;
    index: number;
    total: number;
  }>({ movie: null, index: 0, total: 0 });
  const [viewMode, setViewMode] = useState<ViewMode>(getInitialViewMode);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isTransitioningToVideo, setIsTransitioningToVideo] = useState<boolean>(false);
  const [isCoverOpen, setIsCoverOpen] = useState<boolean>(false);

  // 演员筛选状态
  const [selectedActor, setSelectedActorState] = useState<string | null>(null);

  // 统一归一化为 null（当选择 'all' 或空时）
  const setSelectedActor = useCallback((act: string | null) => {
    setSelectedActorState(!act || act === 'all' ? null : act);
  }, []);

  // 计算所有具备封面的影片中的可用演员列表（按封面数降序、名称升序）
  const availableActors = useMemo<CoverflowActorOption[]>(() => {
    const countMap = new Map<string, number>();
    for (const m of movies) {
      const uniqueActors = new Set(parseTagList(m.actor));
      for (const actor of uniqueActors) {
        countMap.set(actor, (countMap.get(actor) ?? 0) + 1);
      }
    }
    return Array.from(countMap.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      });
  }, [movies]);

  // 当可用演员列表变动导致已选演员不再存在时，自动重置回退至默认项（全部）
  useEffect(() => {
    if (
      selectedActor &&
      selectedActor !== 'all' &&
      !availableActors.some((item) => item.name === selectedActor)
    ) {
      setSelectedActor(null);
    }
  }, [availableActors, selectedActor, setSelectedActor]);

  // 依据演员筛选过滤后的影片列表
  const filteredMovies = useMemo(() => {
    if (!selectedActor || selectedActor === 'all') {
      return movies;
    }
    return movies.filter((m) => {
      if (!m.actor) return false;
      const parts = parseTagList(m.actor);
      return parts.includes(selectedActor) || m.actor.includes(selectedActor);
    });
  }, [movies, selectedActor]);

  // 记录所有创建的 ObjectURL，用于在组件卸载或更新时释放内存
  const createdUrlsRef = useRef<string[]>([]);

  // 1. 同步当前生效的深浅模式与主题色板至 Three.js 场景（含背景色与盒体塑料边）
  useEffect(() => {
    if (!scene) return;
    scene.setTheme(resolvedThemeMode, {
      background: activeThemePalette.colors.background,
      plasticEdge: activeThemePalette.colors.plasticEdge,
    });
  }, [
    scene,
    resolvedThemeMode,
    activeThemePalette.colors.background,
    activeThemePalette.colors.plasticEdge,
  ]);

  // 2. 响应页面可见性：激活时恢复并重算布局，非激活时暂停动画以节约系统资源
  useEffect(() => {
    if (!scene) return;
    if (isVisible) {
      setIsTransitioningToVideo(false);
      setIsCoverOpen(false);
      scene.resetBookOpenTransition();
      scene.resume();
      requestAnimationFrame(() => {
        scene.onResize(true);
      });
    } else {
      scene.pause();
    }
  }, [isVisible, scene]);

  // 3. 加载并过滤包含封面的视频数据（直接使用数据库中已有的视频元数据）
  const loadCoverflowMovies = useCallback(async () => {
    setIsLoading(true);
    // 重新载入封面数据时，重置视图状态为列表模式，避免控制面板与场景数据脱节
    viewStateRef.current = VIEW_STATES.LIST;
    setViewState(VIEW_STATES.LIST);
    try {
      const [allVideos, allClips] = await Promise.all([getAllVideos(), getAllClips()]);
      const clipsByVideoId = groupClipsByVideoId(allClips);

      // 仅筛选拥有真实封面图片的视频文件夹
      const coverVideos = allVideos.filter(
        (v: Video) => v.hasCover === true && Boolean(v.thumbnail)
      );

      // 清理旧 ObjectURL 与场景网格缓存
      createdUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      createdUrlsRef.current = [];
      sceneRef.current?.clearCache();

      // 构建 Coverflow 展示对象，直接使用持久化在 Dexie 的元数据与关联片段列表
      const loadedMovies: CoverflowMovie[] = coverVideos.map((video: Video) => {
        const textureUrl = URL.createObjectURL(video.thumbnail!);
        createdUrlsRef.current.push(textureUrl);

        return {
          id: video.id,
          title: getVideoDisplayTitle(video),
          textureUrl,
          category: video.category,
          actor: video.actor,
          description: video.description,
          links: video.links,
          clips: clipsByVideoId.get(video.id) || [],
          video,
        };
      });

      setMovies(loadedMovies);
    } catch (err) {
      console.error('Failed to load Coverflow movies:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // 4. 检查视频数据与关联片段是否产生变动，仅在数据真正更新时触发重构
  const checkAndReloadMovies = useCallback(async () => {
    try {
      const [allVideos, allClips] = await Promise.all([getAllVideos(), getAllClips()]);
      const clipsByVideoId = groupClipsByVideoId(allClips);
      const coverVideos = allVideos.filter(
        (v: Video) => v.hasCover === true && Boolean(v.thumbnail)
      );

      const isChanged =
        coverVideos.length !== moviesRef.current.length ||
        coverVideos.some((v, idx) => {
          const cur = moviesRef.current[idx];
          const nextClips = clipsByVideoId.get(v.id) || [];
          return (
            !cur ||
            cur.id !== v.id ||
            cur.video.updatedAt !== v.updatedAt ||
            cur.video.coverLastModified !== v.coverLastModified ||
            cur.video.coverSize !== v.coverSize ||
            cur.video.duration !== v.duration ||
            cur.video.clipsCount !== v.clipsCount ||
            cur.title !== getVideoDisplayTitle(v) ||
            cur.category !== v.category ||
            cur.actor !== v.actor ||
            cur.description !== v.description ||
            JSON.stringify(cur.links || []) !== JSON.stringify(v.links || []) ||
            getClipsSignature(cur.clips) !== getClipsSignature(nextClips)
          );
        });

      if (isChanged || moviesRef.current.length === 0) {
        await loadCoverflowMovies();
      }
    } catch (err) {
      console.error('Failed to check Coverflow videos update:', err);
    }
  }, [loadCoverflowMovies]);

  // 5. 当目录重新扫描时，重置视图状态并清理即将销毁的 WebGL 场景引用
  useEffect(() => {
    if (isScanning) {
      viewStateRef.current = VIEW_STATES.LIST;
      setViewState(VIEW_STATES.LIST);
      sceneRef.current = null;
      setScene(null);
    }
  }, [isScanning]);

  // 6. 当页面可见且扫描结束时，检测并执行必要的数据刷新
  useEffect(() => {
    if (isVisible && !isScanning) {
      checkAndReloadMovies();
    }
  }, [isVisible, isScanning, checkAndReloadMovies]);

  // 组件完全卸载时释放所有 ObjectURL
  useEffect(() => {
    return () => {
      createdUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      createdUrlsRef.current = [];
    };
  }, []);

  // 记录前次选中的演员，用于检测是否从筛选状态切换回默认状态（全部）
  const prevSelectedActorRef = useRef<string | null>(null);

  // 3. 当数据和 Scene 准备就绪时载入模型（支持按演员筛选后的列表）
  useEffect(() => {
    if (scene && (filteredMovies.length > 0 || movies.length > 0)) {
      const wasFiltered = Boolean(
        prevSelectedActorRef.current && prevSelectedActorRef.current !== 'all'
      );
      const isDefault = !selectedActor || selectedActor === 'all';
      // 从筛选状态切换回默认状态时，恢复列表到首个封面位置 (0)
      const targetIdx = wasFiltered && isDefault ? 0 : undefined;

      scene.setMovies(filteredMovies, targetIdx);
    }
    prevSelectedActorRef.current = selectedActor;
  }, [scene, filteredMovies, selectedActor, movies.length]);

  // 4. 演员筛选切换
  const handleActorChange = useCallback(
    (act: string | null) => {
      setSelectedActor(act);
      // 处于选中封面或详情聚焦状态下切换筛选时，平滑返回影片列表
      if (scene && viewState !== VIEW_STATES.LIST) {
        scene.setState(VIEW_STATES.LIST);
      }
    },
    [scene, viewState, setSelectedActor]
  );

  // 5. 视图模式切换 (正面 0° vs 斜角 56° vs 侧面 90°)
  const handleViewModeChange = useCallback(
    (mode: ViewMode) => {
      setViewMode(mode);
      try {
        localStorage.setItem('tik_clip_coverflow_view_mode', mode);
      } catch {
        // 忽略存储错误
      }
      scene?.setListViewMode(mode);
    },
    [scene]
  );

  // 保持与 Scene 内部视图模式同步（解决重新扫描或重建 Canvas 时视图模式被重置的问题）
  useEffect(() => {
    if (scene) {
      scene.setListViewMode(viewMode);
    }
  }, [scene, viewMode]);

  // 6. 播放视频跳转（在详情模式下执行 3D 书本翻开展开动画并平滑过渡到播放）
  const handlePlayVideo = useCallback(
    (videoId: string) => {
      if (isTransitioningToVideo) return;

      if (
        scene &&
        currentMovie &&
        viewState === VIEW_STATES.DETAIL &&
        currentMovie.id === videoId
      ) {
        const targetMovie = currentMovie;
        setIsTransitioningToVideo(true);

        // 后台异步并发预加载视频媒体源（在 3D 动画执行期间并行拉取，零卡顿等待）
        const mediaSourcePromise =
          activeDirectory && hasDirectoryPermission
            ? getVideoMediaSource(
                activeDirectory,
                targetMovie.video.folderName,
                targetMovie.video.fileName
              ).catch((err) => {
                console.warn('Failed to preload video media source for Coverflow transition:', err);
                return { src: null, file: null };
              })
            : Promise.resolve({ src: null, file: null });

        // 立即触发 3D 书本翻开与镜头推入动画
        scene.playBookOpenTransition({
          movie: targetMovie,
          onComplete: async () => {
            const mediaSource = await mediaSourcePromise;
            navigateToVideoDetail({
              navigate,
              videoId,
              source: 'coverflow',
              state: {
                preloadedVideo: targetMovie.video,
                preloadedSrc: mediaSource.file ? null : mediaSource.src || null,
                preloadedFile: mediaSource.file || null,
              },
            });
          },
        });
        return;
      }

      // 降级跳转（同样承接封面流交叉溶解过渡）
      const fallbackMovie =
        moviesRef.current.find((m) => m.id === videoId) ||
        (currentMovie?.id === videoId ? currentMovie : null);
      navigateToVideoDetail({
        navigate,
        videoId,
        source: 'coverflow',
        state: fallbackMovie ? { preloadedVideo: fallbackMovie.video } : undefined,
      });
    },
    [
      isTransitioningToVideo,
      viewState,
      scene,
      currentMovie,
      activeDirectory,
      hasDirectoryPermission,
      navigate,
    ]
  );

  // 点击封面左内页精选片段，直接跳转至片段流页定向播放该片段（下滑按默认逻辑随机查看其他片段）
  const handlePlayClip = useCallback(
    (_videoId: string, clip: Clip) => {
      if (isTransitioningToVideo) return;
      useClipsFeedStore.getState().requestPlayClip(clip.id);
      navigate('/clips');
    },
    [isTransitioningToVideo, navigate]
  );

  // 7. 更新影片元数据并同步当前视图
  const handleMovieUpdated = useCallback(
    (updatedVideo: Video) => {
      scene?.updateMovie(updatedVideo);
      setMovies((prev) =>
        prev.map((m) => {
          if (m.id === updatedVideo.id) {
            return {
              ...m,
              title: getVideoDisplayTitle(updatedVideo),
              category: updatedVideo.category,
              actor: updatedVideo.actor,
              description: updatedVideo.description,
              links: updatedVideo.links,
              video: updatedVideo,
            };
          }
          return m;
        })
      );
      setCurrentMovie((prev) => {
        if (!prev || prev.id !== updatedVideo.id) return prev;
        const nextMovie = {
          ...prev,
          title: updatedVideo.name || updatedVideo.folderName,
          category: updatedVideo.category,
          actor: updatedVideo.actor,
          description: updatedVideo.description,
          links: updatedVideo.links,
          video: updatedVideo,
        };
        if (latestMovieInfoRef.current.movie?.id === updatedVideo.id) {
          latestMovieInfoRef.current.movie = nextMovie;
        }
        return nextMovie;
      });
    },
    [scene]
  );

  // 稳定传递给 WebGL 画布与浮层控件的回调函数，避免滚动切卡期间触发 React 重渲染
  const handleSceneReady = useCallback((s: CoverflowScene) => {
    setScene(s);
  }, []);

  const handleMovieChange = useCallback(
    (movie: CoverflowMovie | null, index: number, total: number) => {
      latestMovieInfoRef.current = { movie, index, total };
      // 命令式通知创意背景层更新当前居中封面（列表滚动零 React 重渲染）
      backgroundRef.current?.setActiveMovie(
        movie,
        movie ? sceneRef.current?.getCardFrontImage(movie.id) : undefined
      );
      // 仅在详情聚焦模式（InfoPanel 与页码可见）同步至 React 状态，列表滚动零重渲染
      if (viewStateRef.current === VIEW_STATES.DETAIL) {
        setCurrentMovie(movie);
        setCurrentIndex(index);
        setTotalMovies(total);
      }
    },
    []
  );

  // 命令式传递连续滚动偏移给视差背景层，避免任何 React 重渲染
  const handleScrollProgress = useCallback((scrollOffset: number) => {
    backgroundRef.current?.setScrollOffset(scrollOffset);
  }, []);

  // 详情聚焦态下切换至「封面流光」时，立即将当前封面同步至背景层
  useEffect(() => {
    if (coverflowBackground !== 'ambient' || viewStateRef.current !== VIEW_STATES.DETAIL) return;
    const latestMovie = latestMovieInfoRef.current.movie;
    if (latestMovie) {
      backgroundRef.current?.setActiveMovie(
        latestMovie,
        sceneRef.current?.getCardFrontImage(latestMovie.id)
      );
    }
  }, [coverflowBackground]);

  const handleStateChange = useCallback((st: ViewState) => {
    viewStateRef.current = st;
    setViewState(st);
    if (st === VIEW_STATES.DETAIL) {
      const latest = latestMovieInfoRef.current;
      setCurrentMovie(latest.movie);
      setCurrentIndex(latest.index);
      setTotalMovies(latest.total);
    } else {
      setIsCoverOpen(false);
    }
  }, []);

  const handleCoverOpenChange = useCallback((isOpen: boolean) => {
    setIsCoverOpen(isOpen);
  }, []);

  const handlePrevCard = useCallback(() => {
    sceneRef.current?.prevCard();
  }, []);

  const handleNextCard = useCallback(() => {
    sceneRef.current?.nextCard();
  }, []);

  const handleFlipCard = useCallback(() => {
    sceneRef.current?.toggleFlipCard();
  }, []);

  const handleExitDetail = useCallback(() => {
    sceneRef.current?.setState(VIEW_STATES.LIST);
  }, []);

  const handleOpenCover = useCallback(() => {
    sceneRef.current?.openCover();
  }, []);

  // 8. 键盘快捷键交互
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!scene || filteredMovies.length === 0) return;

      // 当用户正在与输入框、可编辑元素或弹窗交互时不触发封面快捷键
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          Boolean(
            target.closest(
              'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="combobox"], [role="listbox"]'
            )
          ))
      ) {
        return;
      }

      if (e.key === 'ArrowLeft') {
        if (!isCoverOpen) {
          scene.prevCard();
        }
      } else if (e.key === 'ArrowRight') {
        if (!isCoverOpen) {
          scene.nextCard();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (viewState === VIEW_STATES.LIST) {
          scene.setState(showCoverflowPreview ? VIEW_STATES.EXPANDED : VIEW_STATES.DETAIL);
        } else if (viewState === VIEW_STATES.EXPANDED) {
          scene.setState(VIEW_STATES.DETAIL);
        } else if (viewState === VIEW_STATES.DETAIL) {
          if (isCoverOpen) {
            scene.closeCover();
          } else {
            scene.openCover();
          }
        }
      } else if (e.key === ' ') {
        e.preventDefault();
        if (viewState === VIEW_STATES.LIST) {
          scene.setState(showCoverflowPreview ? VIEW_STATES.EXPANDED : VIEW_STATES.DETAIL);
        } else if (viewState === VIEW_STATES.EXPANDED) {
          scene.setState(VIEW_STATES.DETAIL);
        } else if (viewState === VIEW_STATES.DETAIL) {
          if (!isCoverOpen) {
            scene.toggleFlipCard();
          }
        }
      } else if (e.key === 'Escape') {
        if (isCoverOpen) {
          scene.closeCover();
        } else if (viewState !== VIEW_STATES.LIST) {
          scene.setState(VIEW_STATES.LIST);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [scene, viewState, isCoverOpen, filteredMovies.length, showCoverflowPreview]);

  // 空状态展示判定
  if (!hasDirectoryPermission) {
    return <EmptyState type="permission-needed" className="h-full" />;
  }

  if (!activeDirectory) {
    return <EmptyState type="no-directory" className="h-full" />;
  }

  if (isScanning) {
    return <EmptyState type="scanning" className="h-full" />;
  }

  if (!isLoading && movies.length === 0) {
    return (
      <EmptyState
        type="no-videos"
        className="h-full"
        title={t('coverflow.noCoversTitle', '未检测到带封面的视频')}
        description={t(
          'coverflow.noCoversDesc',
          '3D 封面流需要视频文件夹内包含封面图片（如 cover.jpg）。请在视频子目录下添加封面后重新扫描。'
        )}
      />
    );
  }

  return (
    <div className="@container relative w-full h-full overflow-hidden select-none">
      {/* 创意背景层（位于透明 WebGL 画布之下，不影响 Three.js 静止自动休眠） */}
      <CoverflowBackground
        ref={backgroundRef}
        styleType={coverflowBackground}
        themeMode={resolvedThemeMode}
        themePalette={activeThemePalette}
        coverAspectRatio={coverAspectRatio}
        isFocused={viewState === VIEW_STATES.DETAIL || isCoverOpen}
        isPaused={!isVisible}
      />

      {/* 3D WebGL 画布 */}
      <CoverflowCanvas
        viewMode={viewMode}
        showPreview={showCoverflowPreview}
        loopScroll={coverflowLoopScroll}
        transparentBackground={coverflowBackground !== 'solid'}
        coverAspectRatio={coverAspectRatio}
        blurCovers={blurCovers}
        onSceneReady={handleSceneReady}
        onMovieChange={handleMovieChange}
        onStateChange={handleStateChange}
        onPlayVideo={handlePlayVideo}
        onPlayClip={handlePlayClip}
        onCoverOpenChange={handleCoverOpenChange}
        onScrollProgress={handleScrollProgress}
      />

      {/* 筛选无匹配结果时的温和提示 */}
      {filteredMovies.length === 0 && movies.length > 0 && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center pointer-events-none">
          <div className="p-6 rounded-2xl bg-surface/80 border border-border backdrop-blur-md text-center max-w-xs shadow-floating">
            <Icon icon="lucide:film" className="size-8 mx-auto text-foreground-muted/60 mb-2" />
            <p className="text-sm font-medium text-foreground">
              {t('coverflow.noMatchingCovers', '未找到匹配该演员的封面')}
            </p>
            <p className="text-xs text-foreground-muted mt-1">
              {t('coverflow.tryOtherActor', '请尝试切换其他演员或选择全部')}
            </p>
          </div>
        </div>
      )}

      {/* 顶部极简导航栏 (视图切换与演员筛选，详情模式或过渡时自动隐藏) */}
      <CoverflowNavbar
        viewMode={viewMode}
        onViewModeChange={handleViewModeChange}
        selectedActor={selectedActor}
        onSelectActor={handleActorChange}
        actors={availableActors}
        totalCount={movies.length}
        isHidden={viewState === VIEW_STATES.DETAIL || isTransitioningToVideo}
      />

      {/* 放大聚焦模式浮层控制条 (翻页、打开、翻转与退出) */}
      <ControlButtons
        currentIndex={currentIndex}
        totalMovies={totalMovies}
        onPrev={handlePrevCard}
        onNext={handleNextCard}
        onFlip={handleFlipCard}
        onExit={handleExitDetail}
        onOpen={handleOpenCover}
        isHidden={viewState !== VIEW_STATES.DETAIL || isTransitioningToVideo || isCoverOpen}
      />

      {/* 视频详细信息面板 (仅在详情聚焦模式展示) */}
      <MovieInfoPanel
        movie={currentMovie}
        onPlay={handlePlayVideo}
        onMovieUpdated={handleMovieUpdated}
        isHidden={viewState !== VIEW_STATES.DETAIL || isTransitioningToVideo || isCoverOpen}
      />
    </div>
  );
};
