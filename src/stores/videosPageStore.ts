import { create } from 'zustand';
import type { Video } from '@/types/video';

export type VideosSortBy = 'name' | 'clipsCount';

interface VideosPageState {
  /** 内存缓存的视频列表，确保从播放页返回时首帧零 Loading 渲染 */
  cachedVideos: Video[];
  /** 缓存所属目录标识，切换目录时自动判定失效 */
  cachedDirectoryKey: string | null;
  hasLoadedOnce: boolean;

  /** 视频库筛选、排序与搜索状态（同一运行会话内返回保持现场） */
  selectedCategory: string | null;
  selectedActor: string | null;
  sortBy: VideosSortBy;
  searchQuery: string;

  /** 网格容器上次滚动位置 */
  scrollTop: number;

  /** 当前正在执行反向卡片缩回过渡的目标视频 ID */
  returningVideoId: string | null;

  /** 视频库当前保活的播放详情页视频 ID（切走其他页面再切回视频库时恢复播放现场） */
  activeVideoDetailId: string | null;

  setCachedVideos: (videos: Video[], directoryKey: string | null) => void;
  updateCachedVideo: (video: Video) => void;
  removeCachedVideo: (videoId: string) => void;
  setSelectedCategory: (category: string | null) => void;
  setSelectedActor: (actor: string | null) => void;
  setSortBy: (sortBy: VideosSortBy) => void;
  setSearchQuery: (query: string) => void;
  setScrollTop: (scrollTop: number) => void;
  setReturningVideoId: (videoId: string | null) => void;
  setActiveVideoDetailId: (videoId: string | null) => void;
}

export const useVideosPageStore = create<VideosPageState>((set) => ({
  cachedVideos: [],
  cachedDirectoryKey: null,
  hasLoadedOnce: false,
  selectedCategory: null,
  selectedActor: null,
  sortBy: 'name',
  searchQuery: '',
  scrollTop: 0,
  returningVideoId: null,
  activeVideoDetailId: null,

  setCachedVideos: (videos, directoryKey) =>
    set({
      cachedVideos: videos,
      cachedDirectoryKey: directoryKey,
      hasLoadedOnce: true,
    }),

  updateCachedVideo: (updatedVideo) =>
    set((state) => ({
      cachedVideos: state.cachedVideos.map((v) => (v.id === updatedVideo.id ? updatedVideo : v)),
    })),

  removeCachedVideo: (videoId) =>
    set((state) => ({
      cachedVideos: state.cachedVideos.filter((v) => v.id !== videoId),
      activeVideoDetailId: state.activeVideoDetailId === videoId ? null : state.activeVideoDetailId,
    })),

  setSelectedCategory: (category) =>
    set({ selectedCategory: !category || category === 'all' ? null : category }),

  setSelectedActor: (actor) => set({ selectedActor: !actor || actor === 'all' ? null : actor }),

  setSortBy: (sortBy) => set({ sortBy }),

  setSearchQuery: (searchQuery) => set({ searchQuery }),

  setScrollTop: (scrollTop) => set({ scrollTop }),

  setReturningVideoId: (returningVideoId) => set({ returningVideoId }),

  setActiveVideoDetailId: (activeVideoDetailId) => set({ activeVideoDetailId }),
}));
