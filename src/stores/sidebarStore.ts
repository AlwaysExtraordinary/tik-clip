import { create } from 'zustand';

/** 侧边栏布局形态：完整展开 / 缩略图标栏 / 移动端悬浮抽屉 */
export type SidebarMode = 'expanded' | 'compact' | 'mobile';

/** 进入完整侧边栏模式的最小视口宽度 (px) */
export const SIDEBAR_EXPANDED_BREAKPOINT = 768;

/** 进入缩略侧边栏模式的最小视口宽度 (px)，小于该值切换为隐藏抽屉 */
export const SIDEBAR_COMPACT_BREAKPOINT = 540;

interface SidebarState {
  isOpen: boolean;
  mode: SidebarMode;
  openSidebar: () => void;
  closeSidebar: () => void;
  toggleSidebar: () => void;
  setMode: (mode: SidebarMode) => void;
  setIsOpen: (isOpen: boolean) => void;
}

// 根据当前视口宽度解析侧边栏布局形态
export const getSidebarModeFromViewport = (): SidebarMode => {
  if (typeof window === 'undefined') {
    return 'expanded';
  }
  if (!window.matchMedia(`(min-width: ${SIDEBAR_COMPACT_BREAKPOINT}px)`).matches) {
    return 'mobile';
  }
  if (!window.matchMedia(`(min-width: ${SIDEBAR_EXPANDED_BREAKPOINT}px)`).matches) {
    return 'compact';
  }
  return 'expanded';
};

const initialMode = getSidebarModeFromViewport();

export const useSidebarStore = create<SidebarState>((set) => ({
  mode: initialMode,
  isOpen: initialMode !== 'mobile',

  openSidebar: () => set({ isOpen: true }),
  closeSidebar: () => set({ isOpen: false }),
  toggleSidebar: () => set((state) => ({ isOpen: !state.isOpen })),
  setIsOpen: (isOpen) => set({ isOpen }),
  setMode: (mode) =>
    set((state) => {
      if (mode === state.mode) {
        return state;
      }
      const wasMobile = state.mode === 'mobile';
      const isMobile = mode === 'mobile';

      // 从常规/缩略侧边栏缩小至移动端时，默认收起
      if (isMobile && !wasMobile) {
        return { mode, isOpen: false };
      }
      // 从移动端放大回缩略/完整侧边栏时，默认展开
      if (!isMobile && wasMobile) {
        return { mode, isOpen: true };
      }
      // 完整与缩略模式之间切换时，保持当前的显隐状态
      return { mode };
    }),
}));
