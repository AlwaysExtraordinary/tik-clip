import React, { useEffect, useLayoutEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Video } from '@/types/video';
import { ShuffleItem } from '@/types/clip';
import { getAllVideosWithoutThumbnails } from '@/db/videos';
import { getAllClips } from '@/db/clips';
import { getVideoMediaSource, VideoMediaSource } from '@/services/fileSystem/index';
import { useDirectory } from '@/hooks/useDirectory';
import { ClipFeedContainer } from '@/components/clip/ClipFeedContainer';
import { ClipTagList } from '@/components/clip/ClipTagList';
import { EmptyState } from '@/components/video/EmptyState';
import { useClipsFeedStore, ClipsFeedMode } from '@/stores/clipsFeedStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { FilterSelect } from '@/components/general/FilterSelect';
import { Chip, CloseButton } from '@heroui/react';
import { Icon } from '@iconify/react';

/**
 * 计算随机影片播放模式下的随机起始时间戳（秒）
 * 为视频末尾预留少量余量，避免落点过于接近结尾导致瞬间播放完毕
 * @param duration 视频总时长（秒）
 * @returns 随机起始时间戳（秒）；若时长无效则返回 0
 */
function pickRandomStartTime(duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) {
    return 0;
  }
  const tailMargin = Math.min(10, duration * 0.15);
  const maxStart = Math.max(0, duration - tailMargin);
  return maxStart > 0 ? Math.random() * maxStart : 0;
}

/**
 * 将视频实体构造为随机影片播放模式下的虚拟片段项
 * @param video 视频元数据对象
 * @returns 携带随机起始进度的 ShuffleItem
 */
function createRandomVideoItem(video: Video): ShuffleItem {
  const hasDuration = Number.isFinite(video.duration) && video.duration > 0;
  const startTime = hasDuration ? pickRandomStartTime(video.duration) : 0;
  const randomStartRatio = hasDuration ? undefined : Math.random() * 0.85;

  return {
    video,
    isRandomVideo: true,
    randomStartRatio,
    clip: {
      id: `random-video:${video.id}`,
      videoId: video.id,
      startTime,
      endTime: hasDuration ? video.duration : 0,
      tags: [],
      createdAt: video.createdAt,
      updatedAt: video.updatedAt,
    },
  };
}

/**
 * 为列表中的随机影片项重新分配全新的随机播放进度
 * @param items 当前片段/随机影片列表
 * @returns 更新随机进度后的新列表
 */
function regenerateRandomItems(items: ShuffleItem[]): ShuffleItem[] {
  return items.map((item) => (item.isRandomVideo ? createRandomVideoItem(item.video) : item));
}

/**
 * 对比两份片段流数据是否完全一致，用于在页面切回静默校验时跳过无效状态更新与重渲染
 * @param prev 旧片段项列表
 * @param next 新片段项列表
 */
function areShuffleItemsEqual(prev: ShuffleItem[], next: ShuffleItem[]): boolean {
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i];
    const b = next[i];
    if (
      Boolean(a.isRandomVideo) !== Boolean(b.isRandomVideo) ||
      a.clip.id !== b.clip.id ||
      a.clip.videoId !== b.clip.videoId ||
      a.clip.startTime !== b.clip.startTime ||
      a.clip.endTime !== b.clip.endTime ||
      a.clip.updatedAt !== b.clip.updatedAt ||
      a.video.id !== b.video.id ||
      a.video.name !== b.video.name ||
      a.video.folderName !== b.video.folderName ||
      a.video.fileName !== b.video.fileName ||
      a.video.duration !== b.video.duration ||
      a.video.category !== b.video.category ||
      a.video.actor !== b.video.actor ||
      a.video.updatedAt !== b.video.updatedAt
    ) {
      return false;
    }
    const tagsA = a.clip.tags ?? [];
    const tagsB = b.clip.tags ?? [];
    if (tagsA.length !== tagsB.length) return false;
    for (let j = 0; j < tagsA.length; j++) {
      if (tagsA[j] !== tagsB[j]) return false;
    }
  }
  return true;
}

interface ClipsPageProps {
  /** 页面当前是否处于激活可见态（用于保活容器切走静默与切回同步） */
  isVisible?: boolean;
}

export const ClipsPage: React.FC<ClipsPageProps> = ({ isVisible = true }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { directoryRef, directoryHandle, isScanning, isHandleRestoring, hasDirectoryPermission } =
    useDirectory();
  const activeDirectory = useMemo(
    () =>
      directoryRef ||
      (directoryHandle ? { name: directoryHandle.name, handle: directoryHandle } : null),
    [directoryRef, directoryHandle]
  );

  const clipsRandomVideoMode = useSettingsStore((s) => s.clipsRandomVideoMode);
  const currentFeedMode: ClipsFeedMode = clipsRandomVideoMode ? 'random-video' : 'clips';

  const shuffleQueue = useClipsFeedStore((s) => s.shuffleQueue);
  const currentShuffleItem = useClipsFeedStore((s) => s.currentShuffleItem);
  const fileError = useClipsFeedStore((s) => s.fileError);
  const selectedCategory = useClipsFeedStore((s) => s.selectedCategory);
  const selectedActor = useClipsFeedStore((s) => s.selectedActor);
  const selectedTag = useClipsFeedStore((s) => s.selectedTag);
  const allItems = useClipsFeedStore((s) => s.allItems);
  const feedMode = useClipsFeedStore((s) => s.feedMode);
  const reshuffleRequestId = useClipsFeedStore((s) => s.reshuffleRequestId);
  const handledReshuffleId = useClipsFeedStore((s) => s.handledReshuffleId);
  const pendingClipId = useClipsFeedStore((s) => s.pendingClipId);
  const pendingClipRequestId = useClipsFeedStore((s) => s.pendingClipRequestId);
  const handledClipRequestId = useClipsFeedStore((s) => s.handledClipRequestId);
  const setCurrentShuffleItem = useClipsFeedStore((s) => s.setCurrentShuffleItem);
  const setLastPlaybackTime = useClipsFeedStore((s) => s.setLastPlaybackTime);
  const setFileError = useClipsFeedStore((s) => s.setFileError);
  const setSelectedCategory = useClipsFeedStore((s) => s.setSelectedCategory);
  const setSelectedActor = useClipsFeedStore((s) => s.setSelectedActor);
  const setSelectedTag = useClipsFeedStore((s) => s.setSelectedTag);
  const setAllItems = useClipsFeedStore((s) => s.setAllItems);
  const setFeedMode = useClipsFeedStore((s) => s.setFeedMode);
  const markReshuffleHandled = useClipsFeedStore((s) => s.markReshuffleHandled);
  const markPlayClipHandled = useClipsFeedStore((s) => s.markPlayClipHandled);
  const resetFilters = useClipsFeedStore((s) => s.resetFilters);
  const resetFeed = useClipsFeedStore((s) => s.resetFeed);

  const isModeSynced = feedMode === currentFeedMode;
  const hasPendingClipRequest =
    Boolean(pendingClipId) && pendingClipRequestId > handledClipRequestId;
  const [totalVideoCount, setTotalVideoCount] = useState<number>(0);
  const [queueVersion, setQueueVersion] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(
    () =>
      allItems.length === 0 ||
      feedMode !== currentFeedMode ||
      (hasPendingClipRequest && !allItems.some((it) => it.clip.id === pendingClipId))
  );

  // 检查片段库中是否有任何类别、演员或标签（用于保持选择器结构稳定，防止组件闪烁消失）
  const hasAnyCategory = useMemo(() => {
    return allItems.some((item) => Boolean(item.video.category && item.video.category.trim()));
  }, [allItems]);

  const hasAnyActor = useMemo(() => {
    return allItems.some((item) => Boolean(item.video.actor && item.video.actor.trim()));
  }, [allItems]);

  const hasAnyTag = useMemo(() => {
    return allItems.some((item) => Boolean(item.clip.tags && item.clip.tags.length > 0));
  }, [allItems]);

  // 根据当前已选演员与标签，动态级联计算可用的类别列表
  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    for (const item of allItems) {
      const matchActor =
        !selectedActor || selectedActor === 'all'
          ? true
          : Boolean(item.video.actor && item.video.actor.includes(selectedActor));
      const matchTag =
        !selectedTag || selectedTag === 'all'
          ? true
          : Boolean(item.clip.tags && item.clip.tags.includes(selectedTag));

      if (matchActor && matchTag && item.video.category && item.video.category.trim()) {
        const parts = item.video.category.split(/[,，/、;\s]+/);
        for (const p of parts) {
          const trimmed = p.trim();
          if (trimmed) {
            set.add(trimmed);
          }
        }
      }
    }
    return Array.from(set).sort();
  }, [allItems, selectedActor, selectedTag]);

  // 根据当前已选类别与标签，动态级联计算可用的演员列表
  const availableActors = useMemo(() => {
    const set = new Set<string>();
    for (const item of allItems) {
      const matchCategory =
        !selectedCategory || selectedCategory === 'all'
          ? true
          : Boolean(item.video.category && item.video.category.includes(selectedCategory));
      const matchTag =
        !selectedTag || selectedTag === 'all'
          ? true
          : Boolean(item.clip.tags && item.clip.tags.includes(selectedTag));

      if (matchCategory && matchTag && item.video.actor && item.video.actor.trim()) {
        const parts = item.video.actor.split(/[,，/、;\s]+/);
        for (const p of parts) {
          const trimmed = p.trim();
          if (trimmed) {
            set.add(trimmed);
          }
        }
      }
    }
    return Array.from(set).sort();
  }, [allItems, selectedCategory, selectedTag]);

  // 根据当前已选类别与演员，动态级联计算可用的标签列表
  const availableTags = useMemo(() => {
    const set = new Set<string>();
    for (const item of allItems) {
      const matchCategory =
        !selectedCategory || selectedCategory === 'all'
          ? true
          : Boolean(item.video.category && item.video.category.includes(selectedCategory));
      const matchActor =
        !selectedActor || selectedActor === 'all'
          ? true
          : Boolean(item.video.actor && item.video.actor.includes(selectedActor));

      if (matchCategory && matchActor && item.clip.tags) {
        for (const tag of item.clip.tags) {
          const trimmed = tag.trim();
          if (trimmed) {
            set.add(trimmed);
          }
        }
      }
    }
    return Array.from(set).sort();
  }, [allItems, selectedCategory, selectedActor]);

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

  // 当筛选条件改变后，若已选标签无符合条件则自动回退显示默认项
  useEffect(() => {
    if (selectedTag && selectedTag !== 'all' && !availableTags.includes(selectedTag)) {
      setSelectedTag(null);
    }
  }, [availableTags, selectedTag, setSelectedTag]);

  /**
   * 根据标签、类别、演员联合筛选片段列表
   * @param items 待筛选的所有片段列表
   * @param tag 选中的标签
   * @param category 选中的类别
   * @param actor 选中的演员
   */
  const filterItems = useCallback(
    (
      items: ShuffleItem[],
      tag: string | null,
      category: string | null,
      actor: string | null
    ): ShuffleItem[] => {
      return items.filter((item) => {
        const matchTag = !tag || tag === 'all' ? true : item.clip.tags?.includes(tag);
        const matchCategory =
          !category || category === 'all'
            ? true
            : Boolean(item.video.category && item.video.category.includes(category));
        const matchActor =
          !actor || actor === 'all'
            ? true
            : Boolean(item.video.actor && item.video.actor.includes(actor));
        return matchTag && matchCategory && matchActor;
      });
    },
    []
  );

  // 依据当前生效的筛选条件计算当前目标播放列表
  const targetItems = useMemo(() => {
    return filterItems(allItems, selectedTag, selectedCategory, selectedActor);
  }, [allItems, filterItems, selectedTag, selectedCategory, selectedActor]);

  // 从文件系统加载视频媒体源
  const loadVideoSource = useCallback(
    async (item: ShuffleItem): Promise<VideoMediaSource | null> => {
      if (!activeDirectory) return null;
      try {
        return await getVideoMediaSource(
          activeDirectory,
          item.video.folderName,
          item.video.fileName
        );
      } catch (err) {
        console.error('Failed to load video media source for clip:', err);
        return null;
      }
    },
    [activeDirectory]
  );

  // 当目录变更、扫描完成或播放模式切换时加载数据
  useEffect(() => {
    let active = true;

    async function loadData() {
      if (!activeDirectory || !hasDirectoryPermission || isScanning) {
        return;
      }

      const prevState = useClipsFeedStore.getState();
      const prevHasPendingClip =
        Boolean(prevState.pendingClipId) &&
        prevState.pendingClipRequestId > prevState.handledClipRequestId;
      if (
        prevState.allItems.length === 0 ||
        prevState.feedMode !== currentFeedMode ||
        (prevHasPendingClip &&
          !prevState.allItems.some((it) => it.clip.id === prevState.pendingClipId))
      ) {
        setIsLoading(true);
      }
      try {
        const [allClips, allVideos] = await Promise.all([
          clipsRandomVideoMode && !prevHasPendingClip ? Promise.resolve([]) : getAllClips(),
          getAllVideosWithoutThumbnails(),
        ]);
        if (!active) return;

        setTotalVideoCount(allVideos.length);

        const latestState = useClipsFeedStore.getState();
        const activeQueue = latestState.shuffleQueue;
        const isModeChange = latestState.feedMode !== currentFeedMode;
        const isPendingReshuffle = latestState.reshuffleRequestId > latestState.handledReshuffleId;
        const isPendingClip =
          Boolean(latestState.pendingClipId) &&
          latestState.pendingClipRequestId > latestState.handledClipRequestId;

        if (allVideos.length === 0 || (!clipsRandomVideoMode && allClips.length === 0)) {
          resetFeed(currentFeedMode);
          if (isPendingReshuffle) {
            markReshuffleHandled(latestState.reshuffleRequestId);
          }
          if (isPendingClip) {
            markPlayClipHandled(latestState.pendingClipRequestId);
          }
          return;
        }

        let items: ShuffleItem[] = [];
        if (clipsRandomVideoMode) {
          // 同一随机模式下未主动重洗时，保留已有视频的随机进度，仅对新增视频生成随机进度
          const existingItemMap = new Map<string, ShuffleItem>();
          if (!isModeChange && !isPendingReshuffle) {
            for (const prevItem of latestState.allItems) {
              if (prevItem.isRandomVideo) {
                existingItemMap.set(prevItem.video.id, prevItem);
              }
            }
          }

          const videoMap = new Map<string, Video>();
          allVideos.forEach((v) => videoMap.set(v.id, v));

          items = allVideos.map((video) => {
            const existing = existingItemMap.get(video.id);
            if (existing) {
              return {
                ...existing,
                video,
                clip: {
                  ...existing.clip,
                  endTime:
                    Number.isFinite(video.duration) && video.duration > 0
                      ? video.duration
                      : existing.clip.endTime,
                },
              };
            }
            return createRandomVideoItem(video);
          });

          // 随机影片模式下若从封面流点击了具体精选片段，将该片段置入队列首位播放，下滑继续随机浏览其他影片
          if (isPendingClip && latestState.pendingClipId) {
            const targetClip = allClips.find((c) => c.id === latestState.pendingClipId);
            const targetVideo = targetClip ? videoMap.get(targetClip.videoId) : undefined;
            if (targetClip && targetVideo) {
              items = [{ clip: targetClip, video: targetVideo }, ...items];
            }
          }
        } else {
          const videoMap = new Map<string, Video>();
          allVideos.forEach((v) => videoMap.set(v.id, v));

          for (const clip of allClips) {
            const video = videoMap.get(clip.videoId);
            if (video) {
              items.push({ clip, video });
            }
          }
        }

        if (items.length === 0) {
          resetFeed(currentFeedMode);
          if (isPendingReshuffle) {
            markReshuffleHandled(latestState.reshuffleRequestId);
          }
          if (isPendingClip) {
            markPlayClipHandled(latestState.pendingClipRequestId);
          }
          return;
        }

        if (clipsRandomVideoMode && latestState.selectedTag) {
          setSelectedTag(null);
        }

        // 若未初始化队列、播放模式发生切换、存在定向播放片段或重洗请求，立即初始化/重洗队列
        const currentItem = latestState.currentShuffleItem;
        if (
          isPendingClip ||
          isModeChange ||
          isPendingReshuffle ||
          !currentItem ||
          activeQueue.totalCount === 0
        ) {
          const effectiveTag = clipsRandomVideoMode ? null : latestState.selectedTag;
          const initialTargetItems = filterItems(
            items,
            effectiveTag,
            latestState.selectedCategory,
            latestState.selectedActor
          );
          if (initialTargetItems.length > 0) {
            if (isPendingClip && latestState.pendingClipId) {
              activeQueue.resetWithCurrent(initialTargetItems, latestState.pendingClipId);
            } else {
              activeQueue.setItems(initialTargetItems);
            }
            const first = activeQueue.current();
            setCurrentShuffleItem(first);
            if (first) {
              setLastPlaybackTime(first.clip.startTime);
            }
          } else {
            activeQueue.setItems([]);
            setCurrentShuffleItem(null);
            setLastPlaybackTime(null);
          }
          setFileError(null);
          setQueueVersion((v) => v + 1);
          if (isPendingReshuffle) {
            markReshuffleHandled(latestState.reshuffleRequestId);
          }
          if (isPendingClip) {
            markPlayClipHandled(latestState.pendingClipRequestId);
          }
        }

        if (latestState.feedMode !== currentFeedMode) {
          setFeedMode(currentFeedMode);
        }
        if (!areShuffleItemsEqual(latestState.allItems, items)) {
          setAllItems(items);
        }
      } catch (err) {
        console.error('Error loading clips feed:', err);
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    if (!isScanning && activeDirectory && hasDirectoryPermission) {
      // 页面保活隐藏时暂缓后台加载，待切回可见时再静默同步最新数据
      if (isVisible) {
        loadData();
      }
    } else if (!isHandleRestoring && (!activeDirectory || !hasDirectoryPermission)) {
      setTotalVideoCount(0);
      setIsLoading(false);
      resetFeed();
    }

    return () => {
      active = false;
    };
  }, [
    activeDirectory,
    clipsRandomVideoMode,
    currentFeedMode,
    filterItems,
    hasDirectoryPermission,
    isHandleRestoring,
    isScanning,
    isVisible,
    markPlayClipHandled,
    markReshuffleHandled,
    pendingClipRequestId,
    resetFeed,
    setAllItems,
    setCurrentShuffleItem,
    setFeedMode,
    setFileError,
    setLastPlaybackTime,
    setSelectedTag,
  ]);

  // 当前播放模式与筛选条件唯一组合键
  const currentFilterKey = `${currentFeedMode}-${selectedTag || 'all'}-${selectedCategory || 'all'}-${selectedActor || 'all'}`;

  // 是否存在生效中的筛选条件
  const hasActiveFilters = Boolean(
    (selectedCategory && selectedCategory !== 'all') ||
    (selectedActor && selectedActor !== 'all') ||
    (selectedTag && selectedTag !== 'all')
  );

  // 已同步到洗牌队列的筛选条件组合键（避免筛选切换首帧以旧队列挂载播放器容器）
  const [syncedFilterKey, setSyncedFilterKey] = useState(currentFilterKey);
  const isFilterSynced = syncedFilterKey === currentFilterKey;

  // 记录上一次完成数据与播放项同步的筛选条件组合键（仅在 Effect 中读写）
  const syncedFilterKeyRef = useRef(currentFilterKey);

  // 当筛选目标片段列表发生变动时，自适应同步洗牌队列与当前播放项（paint 前完成同步避免旧队列闪烁）
  useLayoutEffect(() => {
    if (feedMode !== currentFeedMode) {
      return;
    }

    if (allItems.length === 0) {
      setSyncedFilterKey(currentFilterKey);
      return;
    }

    if (targetItems.length === 0) {
      shuffleQueue.setItems([]);
      setCurrentShuffleItem(null);
      setLastPlaybackTime(null);
      syncedFilterKeyRef.current = currentFilterKey;
      setSyncedFilterKey(currentFilterKey);
      return;
    }

    setFileError(null);

    // 响应来自封面流等入口的定向播放片段请求（目标片段置首位，其余片段随机洗牌）
    if (hasPendingClipRequest && pendingClipId) {
      const targetClipExists = targetItems.some((it) => it.clip.id === pendingClipId);
      if (!targetClipExists) {
        return;
      }
      shuffleQueue.resetWithCurrent(targetItems, pendingClipId);
      const first = shuffleQueue.current();
      setCurrentShuffleItem(first);
      if (first) {
        setLastPlaybackTime(first.clip.startTime);
      }
      markPlayClipHandled(pendingClipRequestId);
      syncedFilterKeyRef.current = currentFilterKey;
      setSyncedFilterKey(currentFilterKey);
      setQueueVersion((v) => v + 1);
      return;
    }

    const existingItem = useClipsFeedStore.getState().currentShuffleItem;
    const matchedItem = existingItem
      ? targetItems.find((it) => it.clip.id === existingItem.clip.id)
      : null;

    const isFilterChange = syncedFilterKeyRef.current !== currentFilterKey;
    syncedFilterKeyRef.current = currentFilterKey;

    if (isFilterChange) {
      // 切换筛选条件或播放模式：清空所有已观看状态，全量重新洗牌并从第 0 项开始播放
      const nextTargetItems = clipsRandomVideoMode
        ? regenerateRandomItems(targetItems)
        : targetItems;
      shuffleQueue.setItems(nextTargetItems);
      const first = shuffleQueue.current();
      setCurrentShuffleItem(first);
      if (first) {
        setLastPlaybackTime(first.clip.startTime);
      }
      if (clipsRandomVideoMode) {
        const updatedMap = new Map(nextTargetItems.map((it) => [it.clip.id, it]));
        setAllItems(allItems.map((it) => updatedMap.get(it.clip.id) ?? it));
      }
      setQueueVersion((v) => v + 1);
    } else {
      // 非筛选变更（如从详情页返回或数据增量刷新）：原地同步，保持原队列顺序与当前播放项及进度稳定
      if (matchedItem) {
        shuffleQueue.syncItems(targetItems, matchedItem.clip.id);
        setCurrentShuffleItem(matchedItem);
      } else {
        shuffleQueue.setItems(targetItems);
        const first = shuffleQueue.current();
        if (first) {
          setCurrentShuffleItem(first);
          setLastPlaybackTime(first.clip.startTime);
        }
        setQueueVersion((v) => v + 1);
      }
    }
    setSyncedFilterKey(currentFilterKey);
  }, [
    allItems,
    clipsRandomVideoMode,
    currentFeedMode,
    currentFilterKey,
    feedMode,
    hasPendingClipRequest,
    markPlayClipHandled,
    pendingClipId,
    pendingClipRequestId,
    setAllItems,
    setCurrentShuffleItem,
    setFileError,
    setLastPlaybackTime,
    shuffleQueue,
    targetItems,
  ]);

  // 切换标签筛选
  const handleTagChange = useCallback(
    (newTag: string | null) => {
      setSelectedTag(newTag);
    },
    [setSelectedTag]
  );

  // 切换类别筛选
  const handleCategoryChange = useCallback(
    (newCategory: string | null) => {
      setSelectedCategory(newCategory);
    },
    [setSelectedCategory]
  );

  // 切换演员筛选
  const handleActorChange = useCallback(
    (newActor: string | null) => {
      setSelectedActor(newActor);
    },
    [setSelectedActor]
  );

  /**
   * 播放器时间更新时实时记录到 Store（不订阅 lastPlaybackTime，避免触发页面重渲染）
   * @param time 当前播放时间戳（秒）
   */
  const handleCurrentTimeChange = useCallback(
    (time: number) => {
      const currentItem = useClipsFeedStore.getState().currentShuffleItem;
      if (currentItem?.isRandomVideo) {
        setLastPlaybackTime(Math.max(0, time));
        return;
      }
      const curStartTime = currentItem?.clip.startTime ?? 0;
      setLastPlaybackTime(Math.max(curStartTime, time));
    },
    [setLastPlaybackTime]
  );

  // 仅在目录、筛选条件切换、定向片段定位完成或队列初始化时计算一次初始位置，避免首帧以旧队列挂载播放器
  const hasReadyQueue =
    isModeSynced &&
    !hasPendingClipRequest &&
    targetItems.length > 0 &&
    shuffleQueue.totalCount > 0 &&
    isFilterSynced;
  const feedInitKey = `${activeDirectory?.name ?? ''}-${currentFilterKey}-${hasReadyQueue}-${queueVersion}`;
  const initialFeedPosition = useMemo(() => {
    if (!hasReadyQueue) {
      return { index: 0, time: 0 };
    }
    const state = useClipsFeedStore.getState();
    const item = state.currentShuffleItem;
    return {
      index: shuffleQueue.currentIndexValue,
      time:
        state.lastPlaybackTime !== null && item
          ? item.isRandomVideo
            ? state.lastPlaybackTime
            : Math.max(item.clip.startTime, state.lastPlaybackTime)
          : (item?.clip.startTime ?? 0),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedInitKey]);

  // 刷新重看当前筛选条件下的片段列表（保持已有筛选条件不变，清空已播放记录并全量重新洗牌；随机模式下同时刷新随机进度）
  const handleRefreshAndRewatch = useCallback(() => {
    if (targetItems.length === 0) return;

    let nextTargetItems = targetItems;
    if (clipsRandomVideoMode) {
      const refreshedAllItems = regenerateRandomItems(allItems);
      setAllItems(refreshedAllItems);
      nextTargetItems = filterItems(
        refreshedAllItems,
        selectedTag,
        selectedCategory,
        selectedActor
      );
    }

    if (nextTargetItems.length === 0) return;
    shuffleQueue.setItems(nextTargetItems);
    const first = shuffleQueue.current();
    setCurrentShuffleItem(first);
    if (first) {
      setLastPlaybackTime(first.clip.startTime);
    }
    setFileError(null);
    setQueueVersion((v) => v + 1);
  }, [
    allItems,
    clipsRandomVideoMode,
    filterItems,
    selectedActor,
    selectedCategory,
    selectedTag,
    setAllItems,
    setCurrentShuffleItem,
    setFileError,
    setLastPlaybackTime,
    shuffleQueue,
    targetItems,
  ]);

  // 响应侧边栏片段标签页刷新图标触发的重洗请求（原始片段模式与随机片段模式均生效）
  useLayoutEffect(() => {
    if (reshuffleRequestId <= handledReshuffleId) return;
    if (feedMode !== currentFeedMode) return;

    if (allItems.length === 0) {
      if (!isLoading) {
        markReshuffleHandled(reshuffleRequestId);
      }
      return;
    }

    handleRefreshAndRewatch();
    markReshuffleHandled(reshuffleRequestId);
  }, [
    allItems.length,
    currentFeedMode,
    feedMode,
    handleRefreshAndRewatch,
    handledReshuffleId,
    isLoading,
    markReshuffleHandled,
    reshuffleRequestId,
  ]);

  /**
   * 当前播放项变更时同步
   * @param item 当前激活的片段项（到达末尾提示卡片时为 null）
   */
  const handleCurrentClipChange = useCallback(
    (item: ShuffleItem | null) => {
      setCurrentShuffleItem(item);
      if (item) {
        setLastPlaybackTime(item.clip.startTime);
      }
      setFileError(null);
    },
    [setCurrentShuffleItem, setFileError, setLastPlaybackTime]
  );

  // 跳过已被删除或损坏的片段
  const handleSkipDeletedClip = useCallback(async () => {
    const nextItem = shuffleQueue.next();
    if (nextItem) {
      setCurrentShuffleItem(nextItem);
      setLastPlaybackTime(nextItem.clip.startTime);
      setFileError(null);
    } else {
      setCurrentShuffleItem(null);
    }
  }, [shuffleQueue, setCurrentShuffleItem, setFileError, setLastPlaybackTime]);

  // 状态检查
  if (isHandleRestoring) {
    return <EmptyState type="loading" />;
  }

  // 无目录状态
  if (!activeDirectory) {
    return <EmptyState type="no-directory" />;
  }

  // 需要重新授权访问权限状态
  if (!hasDirectoryPermission) {
    return <EmptyState type="permission-needed" />;
  }

  // 扫描状态
  if (isScanning) {
    return <EmptyState type="scanning" />;
  }

  // 数据加载中或播放模式切换同步中状态
  if (isLoading || !isModeSynced) {
    return <EmptyState type="loading" />;
  }

  // 无视频状态
  if (totalVideoCount === 0 && allItems.length === 0) {
    return (
      <EmptyState
        type="no-videos"
        title={t('videos.noVideosTitle')}
        description={t('videos.noVideosDesc')}
      />
    );
  }

  // 无片段状态
  if (allItems.length === 0) {
    return (
      <EmptyState
        type="no-clips"
        title={t('clipsFeed.noClipsTitle')}
        description={t('clipsFeed.noClipsDesc')}
      />
    );
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden p-4 md:p-6 lg:p-8">
      {/* 顶部栏：片段标题与标签列表 / 右上角 Tag 筛选器 */}
      <div className="flex items-center justify-between pb-3 select-none gap-3">
        <div className="flex items-center gap-2 min-w-0 flex-1 pl-2">
          <span
            className="text-md font-semibold text-foreground truncate min-w-0"
            title={currentShuffleItem?.video.name || t('clipsFeed.title')}
          >
            {currentShuffleItem?.video.name || t('clipsFeed.title')}
          </span>
          {clipsRandomVideoMode && (
            <Chip
              size="sm"
              color="default"
              variant="soft"
              className="h-5 px-2 text-[11px] shrink-0"
            >
              {t('clipsFeed.randomProgress')}
            </Chip>
          )}
          {currentShuffleItem && <ClipTagList tags={currentShuffleItem.clip.tags} />}
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {/* 类别筛选器 */}
          {hasAnyCategory && (
            <FilterSelect
              value={selectedCategory}
              onChange={handleCategoryChange}
              icon="lucide:chart-column-stacked"
              defaultLabel={t('videos.allCategories')}
              options={availableCategories}
              placeholder={t('clipsFeed.selectCategory')}
              ariaLabel={t('clipsFeed.filterByCategory')}
              isShowDefautText={false}
            />
          )}

          {/* 演员筛选器 */}
          {hasAnyActor && (
            <FilterSelect
              value={selectedActor}
              onChange={handleActorChange}
              icon="lucide:user"
              defaultLabel={t('videos.allActors')}
              options={availableActors}
              placeholder={t('clipsFeed.selectActor')}
              ariaLabel={t('clipsFeed.filterByActor')}
              isShowDefautText={false}
            />
          )}

          {/* 标签筛选器 */}
          {hasAnyTag && (
            <FilterSelect
              value={selectedTag}
              onChange={handleTagChange}
              icon="lucide:tag"
              defaultLabel={t('clipsFeed.allTags')}
              options={availableTags}
              placeholder={t('clipsFeed.selectTag')}
              ariaLabel={t('clipsFeed.filterByTag')}
              isShowDefautText={false}
            />
          )}

          {/* 清除筛选按钮 */}
          {hasActiveFilters && (
            <CloseButton
              onPress={resetFilters}
              aria-label={t('common.clearFilters')}
              className="rounded-full text-foreground-muted hover:text-foreground"
            >
              <Icon icon="lucide:x" className="size-3.5 m-0" aria-hidden="true" />
            </CloseButton>
          )}
        </div>
      </div>

      {/* 主播放区域 / 空状态 / 错误状态 */}
      <div className="flex-1 h-full min-w-0 flex overflow-hidden">
        {fileError ? (
          <EmptyState
            type="clip-unavailable"
            description={fileError}
            onAction={handleSkipDeletedClip}
          />
        ) : hasReadyQueue ? (
          <ClipFeedContainer
            key={`${activeDirectory.name}-${currentFeedMode}-${selectedTag || 'all'}-${selectedCategory || 'all'}-${selectedActor || 'all'}`}
            shuffleQueue={shuffleQueue}
            queueVersion={queueVersion}
            loadMediaSource={loadVideoSource}
            initialIndex={initialFeedPosition.index}
            initialTime={initialFeedPosition.time}
            isVisible={isVisible}
            onCurrentTimeChange={handleCurrentTimeChange}
            onCurrentClipChange={handleCurrentClipChange}
            onRefresh={handleRefreshAndRewatch}
            onGoToVideoDetail={(item, time) => {
              const latestTime = useClipsFeedStore.getState().lastPlaybackTime;
              if (item.isRandomVideo) {
                usePlayerStore.getState().setEditingClip(null);
                const targetTime =
                  typeof time === 'number' ? time : (latestTime ?? item.clip.startTime);
                navigate(`/videos/${item.video.id}`, { state: { initialTime: targetTime } });
                return;
              }
              usePlayerStore.getState().setEditingClip(item.clip);
              const targetTime =
                typeof time === 'number'
                  ? Math.max(item.clip.startTime, time)
                  : Math.max(item.clip.startTime, latestTime ?? item.clip.startTime);
              navigate(`/videos/${item.video.id}`, { state: { initialTime: targetTime } });
            }}
          />
        ) : targetItems.length > 0 ? (
          <EmptyState type="loading" />
        ) : (
          <EmptyState
            type="no-clips"
            title={t('clipsFeed.noClipsForFilter')}
            description={t('clipsFeed.noClipsDesc')}
            actionText={t('clipsFeed.default')}
            onAction={resetFilters}
          />
        )}
      </div>
    </div>
  );
};
