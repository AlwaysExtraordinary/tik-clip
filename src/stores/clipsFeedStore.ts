import { create } from 'zustand';
import { ShuffleItem } from '@/types/clip';
import { ShuffleQueue } from '@/services/shuffle';

export type ClipsFeedMode = 'clips' | 'random-video';

interface ClipsFeedState {
  shuffleQueue: ShuffleQueue;
  currentShuffleItem: ShuffleItem | null;
  currentVideoFile: File | null;
  currentVideoSrc: string | null;
  lastPlaybackTime: number | null;
  fileError: string | null;
  selectedTag: string | null;
  selectedCategory: string | null;
  selectedActor: string | null;
  allItems: ShuffleItem[];
  /** 当前队列数据对应的播放来源模式 */
  feedMode: ClipsFeedMode | null;
  /** 外部主动触发的重洗请求序号（如侧边栏刷新按钮） */
  reshuffleRequestId: number;
  /** 最近一次已被页面消费处理的重洗请求序号 */
  handledReshuffleId: number;
  /** 外部请求定向播放的目标片段 ID（如从封面流内页精选片段跳转） */
  pendingClipId: string | null;
  /** 外部定向播放片段请求序号 */
  pendingClipRequestId: number;
  /** 最近一次已被页面消费处理的定向播放请求序号 */
  handledClipRequestId: number;

  setCurrentShuffleItem: (item: ShuffleItem | null) => void;
  setCurrentVideoFile: (file: File | null) => void;
  setCurrentVideoSrc: (src: string | null) => void;
  setLastPlaybackTime: (time: number | null) => void;
  setFileError: (error: string | null) => void;
  setSelectedTag: (tag: string | null) => void;
  setSelectedCategory: (category: string | null) => void;
  setSelectedActor: (actor: string | null) => void;
  setAllItems: (items: ShuffleItem[]) => void;
  setFeedMode: (mode: ClipsFeedMode | null) => void;
  requestReshuffle: () => void;
  markReshuffleHandled: (id: number) => void;
  requestPlayClip: (clipId: string) => void;
  markPlayClipHandled: (id: number) => void;
  resetFilters: () => void;
  resetFeed: (feedMode?: ClipsFeedMode | null) => void;
}

export const useClipsFeedStore = create<ClipsFeedState>((set) => ({
  shuffleQueue: new ShuffleQueue(),
  currentShuffleItem: null,
  currentVideoFile: null,
  currentVideoSrc: null,
  lastPlaybackTime: null,
  fileError: null,
  selectedTag: null,
  selectedCategory: null,
  selectedActor: null,
  allItems: [],
  feedMode: null,
  reshuffleRequestId: 0,
  handledReshuffleId: 0,
  pendingClipId: null,
  pendingClipRequestId: 0,
  handledClipRequestId: 0,

  setCurrentShuffleItem: (currentShuffleItem) => set({ currentShuffleItem }),
  setCurrentVideoFile: (currentVideoFile) => set({ currentVideoFile }),
  setCurrentVideoSrc: (currentVideoSrc) => set({ currentVideoSrc }),
  setLastPlaybackTime: (lastPlaybackTime) => set({ lastPlaybackTime }),
  setFileError: (fileError) => set({ fileError }),
  setSelectedTag: (tag) => set({ selectedTag: !tag || tag === 'all' ? null : tag }),
  setSelectedCategory: (category) =>
    set({ selectedCategory: !category || category === 'all' ? null : category }),
  setSelectedActor: (actor) => set({ selectedActor: !actor || actor === 'all' ? null : actor }),
  setAllItems: (allItems) => set({ allItems }),
  setFeedMode: (feedMode) => set({ feedMode }),
  // 发起全局片段队列清空并重新洗牌请求
  requestReshuffle: () =>
    set((state) => ({
      reshuffleRequestId: state.reshuffleRequestId + 1,
    })),
  /**
   * 标记指定序号的重洗请求已处理完成
   * @param id 已处理的请求序号
   */
  markReshuffleHandled: (id) =>
    set((state) => (id > state.handledReshuffleId ? { handledReshuffleId: id } : state)),
  /**
   * 发起定向播放指定片段请求（重置筛选条件以确保目标片段可见，后续下滑随机浏览其余片段）
   * @param clipId 目标片段 ID
   */
  requestPlayClip: (clipId) =>
    set((state) => ({
      selectedTag: null,
      selectedCategory: null,
      selectedActor: null,
      fileError: null,
      pendingClipId: clipId,
      pendingClipRequestId: state.pendingClipRequestId + 1,
    })),
  /**
   * 标记指定序号的定向播放片段请求已消费处理
   * @param id 已处理的请求序号
   */
  markPlayClipHandled: (id) =>
    set((state) =>
      id >= state.handledClipRequestId
        ? {
            handledClipRequestId: id,
            pendingClipId: id >= state.pendingClipRequestId ? null : state.pendingClipId,
          }
        : state
    ),
  resetFilters: () =>
    set({
      selectedTag: null,
      selectedCategory: null,
      selectedActor: null,
    }),
  /**
   * 重置片段流运行时状态与洗牌队列
   * @param nextFeedMode 重置后同步写入的播放模式（默认 null）
   */
  resetFeed: (nextFeedMode = null) =>
    set((state) => {
      if (
        state.currentShuffleItem === null &&
        state.currentVideoFile === null &&
        state.currentVideoSrc === null &&
        state.lastPlaybackTime === null &&
        state.fileError === null &&
        state.selectedTag === null &&
        state.selectedCategory === null &&
        state.selectedActor === null &&
        state.allItems.length === 0 &&
        state.feedMode === nextFeedMode &&
        state.shuffleQueue.totalCount === 0
      ) {
        return state;
      }
      return {
        shuffleQueue:
          state.shuffleQueue.totalCount === 0 ? state.shuffleQueue : new ShuffleQueue(),
        currentShuffleItem: null,
        currentVideoFile: null,
        currentVideoSrc: null,
        lastPlaybackTime: null,
        fileError: null,
        selectedTag: null,
        selectedCategory: null,
        selectedActor: null,
        allItems: [],
        feedMode: nextFeedMode,
      };
    }),
}));
