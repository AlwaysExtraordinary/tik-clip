import { create } from 'zustand';

/** 侧边栏布局形态：完整展开 / 缩略图标栏 / 移动端悬浮抽屉 */
export type SidebarMode = 'expanded' | 'compact' | 'mobile';

/** 进入完整侧边栏模式的最小视口宽度 (px) */
export const SIDEBAR_EXPANDED_BREAKPOINT = 768;

/** 进入缩略侧边栏模式的最小视口宽度 (px)，小于该值切换为隐藏抽屉 */
export const SIDEBAR_COMPACT_BREAKPOINT = 540;

const STORAGE_KEY_SIDEBAR_OPEN = 'tik_clip_sidebar_open';

// 读取桌面端侧边栏用户手动偏好的展开状态（默认展开）
function getInitialDesktopSidebarOpen(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const saved = localStorage.getItem(STORAGE_KEY_SIDEBAR_OPEN);
    if (saved === 'false') return false;
    if (saved === 'true') return true;
  } catch {
    // 忽略存储异常
  }
  return true;
}

// 持久化桌面端侧边栏展开偏好
function persistDesktopSidebarOpen(open: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY_SIDEBAR_OPEN, String(open));
  } catch {
    // 忽略存储异常
  }
}

interface SidebarState {
  isOpen: boolean;
  /** 非移动端下用户手动设定的侧边栏显隐状态（跨最小化、窄屏恢复与重启记忆） */
  desktopIsOpen: boolean;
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
const initialDesktopIsOpen = getInitialDesktopSidebarOpen();

export const useSidebarStore = create<SidebarState>((set) => ({
  mode: initialMode,
  desktopIsOpen: initialDesktopIsOpen,
  isOpen: initialMode !== 'mobile' ? initialDesktopIsOpen : false,

  openSidebar: () =>
    set((state) => {
      if (state.mode !== 'mobile') {
        persistDesktopSidebarOpen(true);
        return { isOpen: true, desktopIsOpen: true };
      }
      return { isOpen: true };
    }),

  closeSidebar: () =>
    set((state) => {
      if (state.mode !== 'mobile') {
        persistDesktopSidebarOpen(false);
        return { isOpen: false, desktopIsOpen: false };
      }
      return { isOpen: false };
    }),

  toggleSidebar: () =>
    set((state) => {
      const nextOpen = !state.isOpen;
      if (state.mode !== 'mobile') {
        persistDesktopSidebarOpen(nextOpen);
        return { isOpen: nextOpen, desktopIsOpen: nextOpen };
      }
      return { isOpen: nextOpen };
    }),

  setIsOpen: (isOpen) =>
    set((state) => {
      if (state.mode !== 'mobile') {
        persistDesktopSidebarOpen(isOpen);
        return { isOpen, desktopIsOpen: isOpen };
      }
      return { isOpen };
    }),

  setMode: (mode) =>
    set((state) => {
      if (mode === state.mode) {
        return state;
      }
      const wasMobile = state.mode === 'mobile';
      const isMobile = mode === 'mobile';

      // 从常规/缩略侧边栏缩小至移动端时，仅收起临时抽屉，不覆盖用户手动偏好
      if (isMobile && !wasMobile) {
        return { mode, isOpen: false };
      }
      // 从移动端恢复回桌面缩略/完整侧边栏时，严格恢复用户上次手动设定的开关状态
      if (!isMobile && wasMobile) {
        return { mode, isOpen: state.desktopIsOpen };
      }
      // 完整与缩略模式之间切换时，保持当前的显隐状态
      return { mode };
    }),
}));
