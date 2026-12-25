import { create } from 'zustand';
import {
  ThemeMode,
  LightThemeId,
  DarkThemeId,
  SupportedLanguage,
  StartupPage,
  SidebarTabId,
  ClipTimerStyle,
  CoverAspectRatio,
  CoverflowBackgroundStyle,
} from '@/types/settings';
import {
  getStoredTheme,
  setStoredTheme,
  getStoredLightTheme,
  setStoredLightTheme,
  getStoredDarkTheme,
  setStoredDarkTheme,
  getStoredLogoFollowTheme,
  setStoredLogoFollowTheme,
  getStoredLanguage,
  setStoredLanguage,
  getStoredStartupPage,
  setStoredStartupPage,
  getStoredSidebarTabOrder,
  setStoredSidebarTabOrder,
  getStoredHiddenSidebarTabs,
  setStoredHiddenSidebarTabs,
  getStoredCoverAspectRatio,
  setStoredCoverAspectRatio,
  getStoredCoverflowBackground,
  setStoredCoverflowBackground,
  getStoredBlurCovers,
  setStoredBlurCovers,
} from '@/db/settings';
import {
  DEFAULT_SIDEBAR_TAB_ORDER,
  normalizeSidebarTabOrder,
  normalizeHiddenSidebarTabs,
  resolveValidStartupPage,
} from '@/utils/constants';
import {
  DEFAULT_DARK_THEME,
  DEFAULT_LIGHT_THEME,
  normalizeDarkThemeId,
  normalizeLightThemeId,
} from '@/utils/themes';
import {
  DEFAULT_COVER_ASPECT_RATIO,
  isSameCoverAspectRatio,
  normalizeCoverAspectRatio,
} from '@/utils/coverAspectRatio';
import {
  DEFAULT_COVERFLOW_BACKGROUND,
  normalizeCoverflowBackground,
} from '@/utils/coverflowBackground';
import i18n from '@/i18n';

const STORAGE_KEY_THEME = 'tik_clip_theme';
const STORAGE_KEY_LIGHT_THEME = 'tik_clip_light_theme';
const STORAGE_KEY_DARK_THEME = 'tik_clip_dark_theme';
const STORAGE_KEY_LOGO_FOLLOW_THEME = 'tik_clip_logo_follow_theme';
const STORAGE_KEY_SIDEBAR_TAB_ORDER = 'tik_clip_sidebar_tab_order';
const STORAGE_KEY_HIDDEN_SIDEBAR_TABS = 'tik_clip_hidden_sidebar_tabs';
const STORAGE_KEY_CLIP_TIMER_STYLE = 'tik_clip_timer_style';
const STORAGE_KEY_COVER_ASPECT_RATIO = 'tik_clip_cover_aspect_ratio';
const STORAGE_KEY_COVERFLOW_BACKGROUND = 'tik_clip_coverflow_background';
const STORAGE_KEY_BLUR_COVERS = 'tik_clip_blur_covers';
const STORAGE_KEY_AUTO_FILL_VIDEO_EDGES = 'tik_clip_auto_fill_video_edges';
let hasThemeMutated = false;
let hasLightThemeMutated = false;
let hasDarkThemeMutated = false;
let hasLogoFollowThemeMutated = false;
let hasSidebarTabOrderMutated = false;
let hasHiddenSidebarTabsMutated = false;
let hasCoverAspectRatioMutated = false;
let hasCoverflowBackgroundMutated = false;
let hasBlurCoversMutated = false;

// 从 localStorage 同步读取初始外观模式，避免启动闪烁
const getInitialTheme = (): ThemeMode => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_THEME);
    if (saved === 'light' || saved === 'dark' || saved === 'system') {
      return saved;
    }
  } catch {
    // 忽略存储错误
  }
  return 'system';
};

// 从 localStorage 同步读取初始浅色主题色 ID
const getInitialLightTheme = (): LightThemeId => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_LIGHT_THEME);
    if (saved) {
      return normalizeLightThemeId(saved);
    }
  } catch {
    // 忽略存储错误
  }
  return DEFAULT_LIGHT_THEME;
};

// 从 localStorage 同步读取初始深色主题色 ID
const getInitialDarkTheme = (): DarkThemeId => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_DARK_THEME);
    if (saved) {
      return normalizeDarkThemeId(saved);
    }
  } catch {
    // 忽略存储错误
  }
  return DEFAULT_DARK_THEME;
};

// 从 localStorage 同步读取初始 Logo 跟随主题色开关状态，默认开启
const getInitialLogoFollowTheme = (): boolean => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_LOGO_FOLLOW_THEME);
    return saved !== null ? saved === 'true' : true;
  } catch {
    return true;
  }
};

const getInitialThumbnailPreview = (): boolean => {
  try {
    const saved = localStorage.getItem('tik_clip_thumbnail_preview');
    return saved !== null ? saved === 'true' : true;
  } catch {
    return true;
  }
};

// 从 localStorage 读取初始自动填充视频边缘开关状态，默认开启
const getInitialAutoFillVideoEdges = (): boolean => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_AUTO_FILL_VIDEO_EDGES);
    return saved !== null ? saved === 'true' : true;
  } catch {
    return true;
  }
};

const getInitialCoverflowPreview = (): boolean => {
  try {
    const saved = localStorage.getItem('tik_clip_coverflow_preview');
    return saved !== null ? saved === 'true' : true;
  } catch {
    return true;
  }
};

// 从 localStorage 读取初始封面流循环滚动开关状态
const getInitialCoverflowLoopScroll = (): boolean => {
  try {
    const saved = localStorage.getItem('tik_clip_coverflow_loop_scroll');
    return saved !== null ? saved === 'true' : false;
  } catch {
    return false;
  }
};

// 从 localStorage 同步读取初始封面流背景风格，避免首屏闪烁
const getInitialCoverflowBackground = (): CoverflowBackgroundStyle => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_COVERFLOW_BACKGROUND);
    if (saved) {
      return normalizeCoverflowBackground(saved);
    }
  } catch {
    // 忽略存储错误
  }
  return DEFAULT_COVERFLOW_BACKGROUND;
};

// 从 localStorage 同步读取初始自定义封面比例配置，避免启动首帧比例闪烁
const getInitialCoverAspectRatio = (): CoverAspectRatio => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_COVER_ASPECT_RATIO);
    if (saved) {
      return normalizeCoverAspectRatio(JSON.parse(saved));
    }
  } catch {
    // 忽略存储错误
  }
  return { ...DEFAULT_COVER_ASPECT_RATIO };
};

const getInitialSinglePageCover = (): boolean => {
  try {
    const saved = localStorage.getItem('tik_clip_single_page_cover');
    return saved !== null ? saved === 'true' : false;
  } catch {
    return false;
  }
};

// 从 localStorage 同步读取初始模糊封面开关状态，避免首屏闪烁
const getInitialBlurCovers = (): boolean => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_BLUR_COVERS);
    return saved !== null ? saved === 'true' : false;
  } catch {
    return false;
  }
};

// 从 localStorage 读取初始片段随机播放模式开关状态
const getInitialClipsRandomVideoMode = (): boolean => {
  try {
    const saved = localStorage.getItem('tik_clip_clips_random_video_mode');
    return saved !== null ? saved === 'true' : false;
  } catch {
    return false;
  }
};

// 从 localStorage 读取初始片段计时器样式，默认为胶囊型
const getInitialClipTimerStyle = (): ClipTimerStyle => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_CLIP_TIMER_STYLE);
    if (saved === 'capsule' || saved === 'ring') {
      return saved;
    }
  } catch {
    // 忽略存储错误
  }
  return 'capsule';
};

const getInitialStartupPage = (): StartupPage => {
  try {
    const saved = localStorage.getItem('tik_clip_startup_page');
    if (
      saved === '/clips' ||
      saved === '/videos' ||
      saved === '/coverflow' ||
      saved === '/browser'
    ) {
      return saved;
    }
  } catch {
    // 忽略存储错误
  }
  return '/clips';
};

// 从 localStorage 同步读取初始侧边栏标签顺序，避免启动渲染闪烁
const getInitialSidebarTabOrder = (): SidebarTabId[] => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_SIDEBAR_TAB_ORDER);
    if (saved) {
      return normalizeSidebarTabOrder(JSON.parse(saved));
    }
  } catch {
    // 忽略存储错误
  }
  return normalizeSidebarTabOrder(null);
};

// 从 localStorage 同步读取初始隐藏侧边栏标签列表，避免启动渲染闪烁
const getInitialHiddenSidebarTabs = (order: readonly SidebarTabId[]): SidebarTabId[] => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_HIDDEN_SIDEBAR_TABS);
    if (saved) {
      return normalizeHiddenSidebarTabs(JSON.parse(saved), order);
    }
  } catch {
    // 忽略存储错误
  }
  return [];
};

const initialSidebarTabOrder = getInitialSidebarTabOrder();
const initialHiddenSidebarTabs = getInitialHiddenSidebarTabs(initialSidebarTabOrder);
const initialStartupPage = resolveValidStartupPage(
  getInitialStartupPage(),
  initialSidebarTabOrder,
  initialHiddenSidebarTabs
);

interface SettingsState {
  theme: ThemeMode;
  lightTheme: LightThemeId;
  darkTheme: DarkThemeId;
  logoFollowTheme: boolean; //品牌 Logo 是否跟随主题色
  language: SupportedLanguage;
  startupPage: StartupPage;
  sidebarTabOrder: SidebarTabId[];
  hiddenSidebarTabs: SidebarTabId[];
  isSettingsOpen: boolean; //设置侧边栏是否打开
  showThumbnailPreview: boolean; //是否显示进度条缩略图
  autoFillVideoEdges: boolean; //适应模式下是否自动取色并模糊填充视频边缘
  showCoverflowPreview: boolean; //是否开启封面流展示预览
  coverflowLoopScroll: boolean; //是否开启封面流循环滚动
  coverflowBackground: CoverflowBackgroundStyle; //封面流创意背景风格
  coverAspectRatio: CoverAspectRatio; //自定义封面比例（高度、宽度、单封面宽度）
  showSinglePageCover: boolean; //视频页是否显示正面单页封面
  blurCovers: boolean; //是否为视频库和封面流中的所有封面添加模糊效果
  clipsRandomVideoMode: boolean; //是否开启片段随机播放模式
  clipTimerStyle: ClipTimerStyle; //片段计时器样式（胶囊型 / 圆环形）

  setTheme: (theme: ThemeMode) => void;
  setLightTheme: (themeId: LightThemeId) => void;
  setDarkTheme: (themeId: DarkThemeId) => void;
  setLogoFollowTheme: (enabled: boolean) => void;
  setLanguage: (language: SupportedLanguage) => void;
  setStartupPage: (startupPage: StartupPage) => void;
  setSidebarTabOrder: (order: SidebarTabId[]) => void;
  setSidebarTabVisible: (tabId: SidebarTabId, visible: boolean) => void;
  resetSidebarTabs: () => void;
  setIsSettingsOpen: (isOpen: boolean) => void;
  setShowThumbnailPreview: (show: boolean) => void;
  toggleShowThumbnailPreview: () => void;
  setAutoFillVideoEdges: (enabled: boolean) => void;
  toggleAutoFillVideoEdges: () => void;
  setShowCoverflowPreview: (show: boolean) => void;
  toggleShowCoverflowPreview: () => void;
  setCoverflowLoopScroll: (enabled: boolean) => void;
  toggleCoverflowLoopScroll: () => void;
  setCoverflowBackground: (style: CoverflowBackgroundStyle) => void;
  setCoverAspectRatio: (ratio: CoverAspectRatio) => void;
  resetCoverAspectRatio: () => void;
  setShowSinglePageCover: (show: boolean) => void;
  toggleShowSinglePageCover: () => void;
  setBlurCovers: (enabled: boolean) => void;
  toggleBlurCovers: () => void;
  setClipsRandomVideoMode: (enabled: boolean) => void;
  toggleClipsRandomVideoMode: () => void;
  setClipTimerStyle: (style: ClipTimerStyle) => void;
  initTheme: () => Promise<void>;
  initLanguage: () => Promise<void>;
  initStartupPage: () => Promise<void>;
  initSidebarTabOrder: () => Promise<void>;
  initHiddenSidebarTabs: () => Promise<void>;
  initCoverAspectRatio: () => Promise<void>;
  initCoverflowBackground: () => Promise<void>;
  initBlurCovers: () => Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  theme: getInitialTheme(),
  lightTheme: getInitialLightTheme(),
  darkTheme: getInitialDarkTheme(),
  logoFollowTheme: getInitialLogoFollowTheme(),
  language: 'zh',
  startupPage: initialStartupPage,
  sidebarTabOrder: initialSidebarTabOrder,
  hiddenSidebarTabs: initialHiddenSidebarTabs,
  isSettingsOpen: false,
  showThumbnailPreview: getInitialThumbnailPreview(),
  autoFillVideoEdges: getInitialAutoFillVideoEdges(),
  showCoverflowPreview: getInitialCoverflowPreview(),
  coverflowLoopScroll: getInitialCoverflowLoopScroll(),
  coverflowBackground: getInitialCoverflowBackground(),
  coverAspectRatio: getInitialCoverAspectRatio(),
  showSinglePageCover: getInitialSinglePageCover(),
  blurCovers: getInitialBlurCovers(),
  clipsRandomVideoMode: getInitialClipsRandomVideoMode(),
  clipTimerStyle: getInitialClipTimerStyle(),

  setTheme: (theme) => {
    hasThemeMutated = true;
    try {
      localStorage.setItem(STORAGE_KEY_THEME, theme);
    } catch {
      // 忽略存储错误
    }
    set({ theme });
    setStoredTheme(theme).catch(console.error);
  },
  /**
   * 设置浅色主题色并同步持久化至 localStorage 与 Dexie
   * @param themeId 浅色主题 ID
   */
  setLightTheme: (themeId) => {
    const normalized = normalizeLightThemeId(themeId);
    hasLightThemeMutated = true;
    try {
      localStorage.setItem(STORAGE_KEY_LIGHT_THEME, normalized);
    } catch {
      // 忽略存储错误
    }
    set({ lightTheme: normalized });
    setStoredLightTheme(normalized).catch(console.error);
  },
  /**
   * 设置深色主题色并同步持久化至 localStorage 与 Dexie
   * @param themeId 深色主题 ID
   */
  setDarkTheme: (themeId) => {
    const normalized = normalizeDarkThemeId(themeId);
    hasDarkThemeMutated = true;
    try {
      localStorage.setItem(STORAGE_KEY_DARK_THEME, normalized);
    } catch {
      // 忽略存储错误
    }
    set({ darkTheme: normalized });
    setStoredDarkTheme(normalized).catch(console.error);
  },
  /**
   * 设置品牌 Logo 是否跟随主题色并同步持久化至 localStorage 与 Dexie
   * @param enabled 是否开启跟随主题色
   */
  setLogoFollowTheme: (enabled) => {
    hasLogoFollowThemeMutated = true;
    try {
      localStorage.setItem(STORAGE_KEY_LOGO_FOLLOW_THEME, String(enabled));
    } catch {
      // 忽略存储错误
    }
    set({ logoFollowTheme: enabled });
    setStoredLogoFollowTheme(enabled).catch(console.error);
  },
  setLanguage: (language) => {
    set({ language });
    i18n.changeLanguage(language).catch(console.error);
    setStoredLanguage(language).catch(console.error);
  },
  setStartupPage: (startupPage) => {
    try {
      localStorage.setItem('tik_clip_startup_page', startupPage);
    } catch {
      // 忽略存储错误
    }
    set({ startupPage });
    setStoredStartupPage(startupPage).catch(console.error);
  },
  setSidebarTabOrder: (order) => {
    const normalized = normalizeSidebarTabOrder(order);
    hasSidebarTabOrderMutated = true;
    try {
      localStorage.setItem(STORAGE_KEY_SIDEBAR_TAB_ORDER, JSON.stringify(normalized));
    } catch {
      // 忽略存储错误
    }
    set({ sidebarTabOrder: normalized });
    setStoredSidebarTabOrder(normalized).catch(console.error);
  },
  setSidebarTabVisible: (tabId, visible) => {
    const { sidebarTabOrder, hiddenSidebarTabs, startupPage } = get();
    const hiddenSet = new Set(hiddenSidebarTabs);

    if (visible) {
      hiddenSet.delete(tabId);
    } else {
      // 至少保留一个可见标签页，禁止隐藏最后一个可见项
      const visibleCount = sidebarTabOrder.filter((id) => !hiddenSet.has(id)).length;
      if (!hiddenSet.has(tabId) && visibleCount <= 1) {
        return;
      }
      hiddenSet.add(tabId);
    }

    const nextHidden = normalizeHiddenSidebarTabs(Array.from(hiddenSet), sidebarTabOrder);
    hasHiddenSidebarTabsMutated = true;
    try {
      localStorage.setItem(STORAGE_KEY_HIDDEN_SIDEBAR_TABS, JSON.stringify(nextHidden));
    } catch {
      // 忽略存储错误
    }

    const nextStartupPage = resolveValidStartupPage(startupPage, sidebarTabOrder, nextHidden);
    if (nextStartupPage !== startupPage) {
      try {
        localStorage.setItem('tik_clip_startup_page', nextStartupPage);
      } catch {
        // 忽略存储错误
      }
      setStoredStartupPage(nextStartupPage).catch(console.error);
    }

    set({ hiddenSidebarTabs: nextHidden, startupPage: nextStartupPage });
    setStoredHiddenSidebarTabs(nextHidden).catch(console.error);
  },
  resetSidebarTabs: () => {
    const defaultOrder = [...DEFAULT_SIDEBAR_TAB_ORDER];
    const defaultHidden: SidebarTabId[] = [];
    hasSidebarTabOrderMutated = true;
    hasHiddenSidebarTabsMutated = true;
    try {
      localStorage.setItem(STORAGE_KEY_SIDEBAR_TAB_ORDER, JSON.stringify(defaultOrder));
      localStorage.setItem(STORAGE_KEY_HIDDEN_SIDEBAR_TABS, JSON.stringify(defaultHidden));
    } catch {
      // 忽略存储错误
    }
    set({ sidebarTabOrder: defaultOrder, hiddenSidebarTabs: defaultHidden });
    setStoredSidebarTabOrder(defaultOrder).catch(console.error);
    setStoredHiddenSidebarTabs(defaultHidden).catch(console.error);
  },
  setIsSettingsOpen: (isSettingsOpen) => set({ isSettingsOpen }),
  setShowThumbnailPreview: (show) => {
    try {
      localStorage.setItem('tik_clip_thumbnail_preview', String(show));
    } catch {
      // 忽略存储错误
    }
    set({ showThumbnailPreview: show });
  },
  toggleShowThumbnailPreview: () =>
    set((state) => {
      const next = !state.showThumbnailPreview;
      try {
        localStorage.setItem('tik_clip_thumbnail_preview', String(next));
      } catch {
        // 忽略存储错误
      }
      return { showThumbnailPreview: next };
    }),
  /**
   * 设置自动填充视频边缘开关并持久化至 localStorage
   * @param enabled 是否开启自动填充视频边缘
   */
  setAutoFillVideoEdges: (enabled) => {
    try {
      localStorage.setItem(STORAGE_KEY_AUTO_FILL_VIDEO_EDGES, String(enabled));
    } catch {
      // 忽略存储错误
    }
    set({ autoFillVideoEdges: enabled });
  },
  // 切换自动填充视频边缘开关
  toggleAutoFillVideoEdges: () =>
    set((state) => {
      const next = !state.autoFillVideoEdges;
      try {
        localStorage.setItem(STORAGE_KEY_AUTO_FILL_VIDEO_EDGES, String(next));
      } catch {
        // 忽略存储错误
      }
      return { autoFillVideoEdges: next };
    }),
  setShowCoverflowPreview: (show) => {
    try {
      localStorage.setItem('tik_clip_coverflow_preview', String(show));
    } catch {
      // 忽略存储错误
    }
    set({ showCoverflowPreview: show });
  },
  toggleShowCoverflowPreview: () =>
    set((state) => {
      const next = !state.showCoverflowPreview;
      try {
        localStorage.setItem('tik_clip_coverflow_preview', String(next));
      } catch {
        // 忽略存储错误
      }
      return { showCoverflowPreview: next };
    }),
  setCoverflowLoopScroll: (enabled) => {
    try {
      localStorage.setItem('tik_clip_coverflow_loop_scroll', String(enabled));
    } catch {
      // 忽略存储错误
    }
    set({ coverflowLoopScroll: enabled });
  },
  toggleCoverflowLoopScroll: () =>
    set((state) => {
      const next = !state.coverflowLoopScroll;
      try {
        localStorage.setItem('tik_clip_coverflow_loop_scroll', String(next));
      } catch {
        // 忽略存储错误
      }
      return { coverflowLoopScroll: next };
    }),
  /**
   * 设置封面流背景风格并同步持久化至 localStorage 与 Dexie
   * @param style 封面流背景风格 ID
   */
  setCoverflowBackground: (style) => {
    const normalized = normalizeCoverflowBackground(style);
    hasCoverflowBackgroundMutated = true;
    try {
      localStorage.setItem(STORAGE_KEY_COVERFLOW_BACKGROUND, normalized);
    } catch {
      // 忽略存储错误
    }
    set({ coverflowBackground: normalized });
    setStoredCoverflowBackground(normalized).catch(console.error);
  },
  /**
   * 设置自定义封面比例并同步持久化至 localStorage 与 Dexie
   * @param ratio 封面比例配置
   */
  setCoverAspectRatio: (ratio) => {
    const normalized = normalizeCoverAspectRatio(ratio);
    if (isSameCoverAspectRatio(get().coverAspectRatio, normalized)) {
      return;
    }
    hasCoverAspectRatioMutated = true;
    try {
      localStorage.setItem(STORAGE_KEY_COVER_ASPECT_RATIO, JSON.stringify(normalized));
    } catch {
      // 忽略存储错误
    }
    set({ coverAspectRatio: normalized });
    setStoredCoverAspectRatio(normalized).catch(console.error);
  },
  // 恢复默认封面比例配置
  resetCoverAspectRatio: () => {
    const defaultRatio = { ...DEFAULT_COVER_ASPECT_RATIO };
    hasCoverAspectRatioMutated = true;
    try {
      localStorage.setItem(STORAGE_KEY_COVER_ASPECT_RATIO, JSON.stringify(defaultRatio));
    } catch {
      // 忽略存储错误
    }
    set({ coverAspectRatio: defaultRatio });
    setStoredCoverAspectRatio(defaultRatio).catch(console.error);
  },
  setShowSinglePageCover: (show) => {
    try {
      localStorage.setItem('tik_clip_single_page_cover', String(show));
    } catch {
      // 忽略存储错误
    }
    set({ showSinglePageCover: show });
  },
  toggleShowSinglePageCover: () =>
    set((state) => {
      const next = !state.showSinglePageCover;
      try {
        localStorage.setItem('tik_clip_single_page_cover', String(next));
      } catch {
        // 忽略存储错误
      }
      return { showSinglePageCover: next };
    }),
  /**
   * 设置模糊封面开关并同步持久化至 localStorage 与 Dexie
   * @param enabled 是否开启模糊封面
   */
  setBlurCovers: (enabled) => {
    hasBlurCoversMutated = true;
    try {
      localStorage.setItem(STORAGE_KEY_BLUR_COVERS, String(enabled));
    } catch {
      // 忽略存储错误
    }
    set({ blurCovers: enabled });
    setStoredBlurCovers(enabled).catch(console.error);
  },
  // 切换模糊封面开关
  toggleBlurCovers: () => {
    const next = !get().blurCovers;
    get().setBlurCovers(next);
  },
  /**
   * 设置片段随机播放模式开关并持久化至 localStorage
   * @param enabled 是否开启片段随机播放模式
   */
  setClipsRandomVideoMode: (enabled) => {
    try {
      localStorage.setItem('tik_clip_clips_random_video_mode', String(enabled));
    } catch {
      // 忽略存储错误
    }
    set({ clipsRandomVideoMode: enabled });
  },
  // 切换片段随机播放模式开关
  toggleClipsRandomVideoMode: () =>
    set((state) => {
      const next = !state.clipsRandomVideoMode;
      try {
        localStorage.setItem('tik_clip_clips_random_video_mode', String(next));
      } catch {
        // 忽略存储错误
      }
      return { clipsRandomVideoMode: next };
    }),
  /**
   * 设置片段计时器样式并持久化至 localStorage
   * @param style 计时器样式（'capsule' | 'ring'）
   */
  setClipTimerStyle: (style) => {
    try {
      localStorage.setItem(STORAGE_KEY_CLIP_TIMER_STYLE, style);
    } catch {
      // 忽略存储错误
    }
    set({ clipTimerStyle: style });
  },
  initTheme: async () => {
    try {
      const [storedTheme, storedLightTheme, storedDarkTheme, storedLogoFollowTheme] =
        await Promise.all([
          getStoredTheme(),
          getStoredLightTheme(),
          getStoredDarkTheme(),
          getStoredLogoFollowTheme(),
        ]);
      const updates: Partial<
        Pick<SettingsState, 'theme' | 'lightTheme' | 'darkTheme' | 'logoFollowTheme'>
      > = {};
      if (!hasThemeMutated) {
        updates.theme = storedTheme;
        try {
          localStorage.setItem(STORAGE_KEY_THEME, storedTheme);
        } catch {
          // 忽略存储错误
        }
      }
      if (storedLightTheme && !hasLightThemeMutated) {
        updates.lightTheme = storedLightTheme;
        try {
          localStorage.setItem(STORAGE_KEY_LIGHT_THEME, storedLightTheme);
        } catch {
          // 忽略存储错误
        }
      }
      if (storedDarkTheme && !hasDarkThemeMutated) {
        updates.darkTheme = storedDarkTheme;
        try {
          localStorage.setItem(STORAGE_KEY_DARK_THEME, storedDarkTheme);
        } catch {
          // 忽略存储错误
        }
      }
      if (storedLogoFollowTheme !== null && !hasLogoFollowThemeMutated) {
        updates.logoFollowTheme = storedLogoFollowTheme;
        try {
          localStorage.setItem(STORAGE_KEY_LOGO_FOLLOW_THEME, String(storedLogoFollowTheme));
        } catch {
          // 忽略存储错误
        }
      }
      if (Object.keys(updates).length > 0) {
        set(updates);
      }
    } catch {
      // 忽略错误，使用回退值
    }
  },
  initLanguage: async () => {
    try {
      const stored = await getStoredLanguage();
      set({ language: stored });
      await i18n.changeLanguage(stored);
    } catch {
      // 忽略错误，使用回退值
    }
  },
  initStartupPage: async () => {
    try {
      const stored = await getStoredStartupPage();
      const { sidebarTabOrder, hiddenSidebarTabs } = get();
      const validStartup = resolveValidStartupPage(stored, sidebarTabOrder, hiddenSidebarTabs);
      set({ startupPage: validStartup });
    } catch {
      // 忽略错误，使用回退值
    }
  },
  initSidebarTabOrder: async () => {
    try {
      const stored = await getStoredSidebarTabOrder();
      if (!stored || hasSidebarTabOrderMutated) return;
      try {
        localStorage.setItem(STORAGE_KEY_SIDEBAR_TAB_ORDER, JSON.stringify(stored));
      } catch {
        // 忽略存储错误
      }
      set({ sidebarTabOrder: stored });
    } catch {
      // 忽略错误，使用回退值
    }
  },
  initHiddenSidebarTabs: async () => {
    try {
      const stored = await getStoredHiddenSidebarTabs();
      if (!stored || hasHiddenSidebarTabsMutated) return;
      const { sidebarTabOrder, startupPage } = get();
      const normalized = normalizeHiddenSidebarTabs(stored, sidebarTabOrder);
      const validStartup = resolveValidStartupPage(startupPage, sidebarTabOrder, normalized);
      try {
        localStorage.setItem(STORAGE_KEY_HIDDEN_SIDEBAR_TABS, JSON.stringify(normalized));
      } catch {
        // 忽略存储错误
      }
      set({ hiddenSidebarTabs: normalized, startupPage: validStartup });
    } catch {
      // 忽略错误，使用回退值
    }
  },
  initCoverAspectRatio: async () => {
    try {
      const stored = await getStoredCoverAspectRatio();
      if (!stored || hasCoverAspectRatioMutated) return;
      try {
        localStorage.setItem(STORAGE_KEY_COVER_ASPECT_RATIO, JSON.stringify(stored));
      } catch {
        // 忽略存储错误
      }
      set({ coverAspectRatio: stored });
    } catch {
      // 忽略错误，使用回退值
    }
  },
  initCoverflowBackground: async () => {
    try {
      const stored = await getStoredCoverflowBackground();
      if (!stored || hasCoverflowBackgroundMutated) return;
      try {
        localStorage.setItem(STORAGE_KEY_COVERFLOW_BACKGROUND, stored);
      } catch {
        // 忽略存储错误
      }
      set({ coverflowBackground: stored });
    } catch {
      // 忽略错误，使用回退值
    }
  },
  initBlurCovers: async () => {
    try {
      const stored = await getStoredBlurCovers();
      if (stored === null || hasBlurCoversMutated) return;
      try {
        localStorage.setItem(STORAGE_KEY_BLUR_COVERS, String(stored));
      } catch {
        // 忽略存储错误
      }
      set({ blurCovers: stored });
    } catch {
      // 忽略错误，使用回退值
    }
  },
}));
