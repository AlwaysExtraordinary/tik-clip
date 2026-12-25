import { create } from 'zustand';
import {
  BrowserBookmark,
  BrowserBookmarkFolder,
  BrowserBounds,
  BrowserFaviconCache,
  BrowserFilterList,
  BrowserHideRule,
  BrowserSettings,
  BrowserSettingsCategory,
  BrowserSidePanelTab,
  BrowserTab,
  BrowserUserscript,
  PendingExternalProtocol,
} from '@/types/browser';
import {
  clearAllFaviconCachesInDb,
  clearAllHideRulesInDb,
  deleteBookmark,
  deleteBookmarkFolderInDb,
  deleteBookmarksBulk,
  deleteHideRule,
  deleteUserscript,
  getAllBookmarkFolders,
  getAllBookmarks,
  getAllFaviconCaches,
  getAllHideRules,
  getAllUserscripts,
  getInitialBrowserSettings,
  getStoredBrowserSettings,
  normalizeBrowserSettings,
  saveBookmark,
  saveBookmarkFolder,
  saveBookmarkFoldersBulk,
  saveBookmarksBulk,
  saveFaviconCache,
  saveHideRule,
  saveUserscript,
  setStoredBrowserSettings,
} from '@/db/browser';
import {
  AdblockStats,
  clearSessionFaviconMemoryCache,
  detectExternalProtocolScheme,
  ElementPickedEvent,
  ExternalProtocolEvent,
  extractHostname,
  getDefaultFaviconUrl,
  nativeClearBrowsingData,
  nativeCloseTab,
  nativeCreateTab,
  nativeFetchFaviconData,
  nativeFetchUserscriptUrl,
  nativeGetAdblockStats,
  nativeGoBack,
  nativeGoForward,
  nativeNavigateTab,
  nativeOpenExternalProtocol,
  nativeReloadTab,
  nativeSetColorScheme,
  nativeSetTabBounds,
  nativeStartElementPicker,
  nativeStopElementPicker,
  nativeStopTab,
  nativeSyncAdblockConfig,
  nativeSyncHideRules,
  nativeSyncUserscripts,
  nativeSyncVisibility,
  nativeTriggerUserscriptMenu,
  nativeUpdateFilterLists,
  NewTabRequestedEvent,
  PickerClosedEvent,
  resolveAddressInput,
  TabUpdatedEvent,
  UserscriptMenusEvent,
} from '@/services/browser/nativeBrowser';
import { buildUserscriptRecord } from '@/services/browser/userscriptParser';
import { isTauri } from '@/services/fileSystem/index';

let listenersInitialized = false;
const loadingWatchdogs = new Map<string, number>();

/** 站点图标本地缓存有效期：7 天（过期后自动后台静默刷新） */
export const FAVICON_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const inFlightFaviconHosts = new Set<string>();
const failedFaviconHosts = new Map<string, number>();
const FAVICON_FAIL_COOLDOWN_MS = 10 * 60 * 1000;

// 原生子 Webview 显隐串行协调状态（以最新状态为准，彻底杜绝并发 IPC 乱序导致已隐藏/主页标签误弹回）
let lastHostVisible = false;
let lastHostOverlayBlocking = false;
let visibilitySyncSeq = 0;
let visibilitySyncChain: Promise<void> = Promise.resolve();

// 串行化权威同步全部原生子 Webview 显隐、位置与孤儿销毁（任意异步等待后均以最新状态为准）
function reconcileNativeVisibility(): Promise<void> {
  if (!isTauri()) return Promise.resolve();
  const seq = ++visibilitySyncSeq;

  const task = visibilitySyncChain.then(async () => {
    if (seq !== visibilitySyncSeq) return;

    const { tabs, activeTabId, viewportBounds } = useBrowserStore.getState();
    const aliveTabIds = tabs.filter((t) => t.hasWebview).map((t) => t.id);

    const canShow =
      lastHostVisible &&
      !lastHostOverlayBlocking &&
      viewportBounds.width > 1 &&
      viewportBounds.height > 1;

    const targetShowTab = canShow
      ? (tabs.find((t) => t.id === activeTabId && t.hasWebview && !t.isHome) ?? null)
      : null;

    await nativeSyncVisibility(
      targetShowTab?.id ?? null,
      aliveTabIds,
      targetShowTab ? viewportBounds : undefined
    ).catch(() => {});
  });

  visibilitySyncChain = task.catch(() => {});
  return task;
}

// 为正在加载的标签页挂一个超时兜底定时器，避免极端网站永久转圈
function scheduleLoadingWatchdog(tabId: string, isLoading: boolean) {
  const prev = loadingWatchdogs.get(tabId);
  if (prev !== undefined) {
    window.clearTimeout(prev);
    loadingWatchdogs.delete(tabId);
  }
  if (!isLoading) return;
  const timer = window.setTimeout(() => {
    loadingWatchdogs.delete(tabId);
    useBrowserStore.setState((state) => ({
      tabs: state.tabs.map((t) => (t.id === tabId && t.isLoading ? { ...t, isLoading: false } : t)),
    }));
  }, 12000);
  loadingWatchdogs.set(tabId, timer);
}

function createTabId(): string {
  return `tab_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function createHomeTab(): BrowserTab {
  return {
    id: createTabId(),
    url: '',
    title: '',
    favicon: undefined,
    isLoading: false,
    canGoBack: false,
    canGoForward: false,
    blockedCount: 0,
    isHome: true,
    hasWebview: false,
    isPickerActive: false,
    menuCommands: [],
  };
}

const initialHomeTab = createHomeTab();

interface BrowserStoreState {
  initialized: boolean;
  bookmarks: BrowserBookmark[];
  bookmarkFolders: BrowserBookmarkFolder[];
  faviconCache: Record<string, BrowserFaviconCache>;
  isRefreshingFavicons: boolean;
  hideRules: BrowserHideRule[];
  userscripts: BrowserUserscript[];
  settings: BrowserSettings;
  adblockStats: AdblockStats | null;
  tabs: BrowserTab[];
  activeTabId: string;
  sidePanelTab: BrowserSidePanelTab | null;
  viewportBounds: BrowserBounds;
  isUpdatingFilters: boolean;
  lastFilterUpdateError: string | null;
  isBrowserSettingsOpen: boolean;
  browserSettingsTab: BrowserSettingsCategory;
  pendingExternalProtocol: PendingExternalProtocol | null;

  initBrowser: () => Promise<void>;
  setViewportBounds: (bounds: BrowserBounds) => void;
  setSidePanelTab: (panel: BrowserSidePanelTab | null) => void;
  openBrowserSettings: (tab?: BrowserSettingsCategory) => void;
  closeBrowserSettings: () => void;
  setBrowserSettingsTab: (tab: BrowserSettingsCategory) => void;
  syncColorScheme: (appIsDark: boolean, backgroundColor?: string) => Promise<void>;
  handleExternalProtocolRequest: (req: PendingExternalProtocol) => Promise<void>;
  confirmExternalProtocol: (rememberScheme: boolean) => Promise<void>;
  dismissExternalProtocol: () => void;
  removeAllowedProtocol: (scheme: string) => Promise<void>;
  syncNativeVisibility: (
    isBrowserPageVisible: boolean,
    isOverlayBlocking: boolean
  ) => Promise<void>;

  createNewTab: (initialUrl?: string, makeActive?: boolean) => Promise<string>;
  openUrlFromOutside: (url: string) => Promise<void>;
  navigateActiveTab: (input: string) => Promise<void>;
  navigateTabToUrl: (tabId: string, url: string) => Promise<void>;
  goHomeTab: (tabId?: string) => Promise<void>;
  setActiveTab: (tabId: string) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  goBack: () => Promise<void>;
  goForward: () => Promise<void>;
  reloadOrStop: () => Promise<void>;

  toggleElementPicker: () => Promise<void>;
  addHideRule: (host: string, selector: string, note?: string) => Promise<void>;
  toggleHideRule: (id: string, enabled: boolean) => Promise<void>;
  removeHideRule: (id: string) => Promise<void>;
  clearAllHideRules: () => Promise<void>;

  addBookmark: (title: string, url: string, iconUrl?: string) => Promise<void>;
  updateBookmark: (
    id: string,
    patch: Partial<Pick<BrowserBookmark, 'title' | 'url' | 'iconUrl'>>
  ) => Promise<void>;
  removeBookmark: (id: string) => Promise<void>;
  toggleBookmarkForUrl: (url: string, title?: string, favicon?: string) => Promise<void>;
  reorderRootItems: (
    orderedEntries: Array<{ kind: 'bookmark' | 'folder'; id: string }>
  ) => Promise<void>;
  createFolderFromBookmarks: (
    sourceBookmarkId: string,
    targetBookmarkId: string,
    defaultName: string
  ) => Promise<string | null>;
  moveBookmarkToFolder: (bookmarkId: string, folderId: string) => Promise<void>;
  removeBookmarkFromFolder: (bookmarkId: string) => Promise<void>;
  reorderFolderBookmarks: (folderId: string, orderedBookmarkIds: string[]) => Promise<void>;
  renameBookmarkFolder: (folderId: string, name: string) => Promise<void>;
  ungroupBookmarkFolder: (folderId: string) => Promise<void>;
  deleteBookmarkFolder: (folderId: string) => Promise<void>;

  updateSettings: (patch: Partial<BrowserSettings>) => Promise<void>;
  updateFilterLists: (targetIds?: string[]) => Promise<void>;
  toggleFilterList: (id: string, enabled: boolean) => Promise<void>;
  addCustomFilterList: (name: string, url: string) => Promise<void>;
  removeFilterList: (id: string) => Promise<void>;
  clearBrowsingData: () => Promise<void>;
  ensureFaviconCached: (url: string, preferredIconUrl?: string, force?: boolean) => Promise<void>;
  refreshAllFavicons: () => Promise<void>;
  clearFaviconCache: () => Promise<void>;

  saveUserscriptCode: (
    code: string,
    existingId?: string,
    sourceUrl?: string
  ) => Promise<BrowserUserscript>;
  installUserscriptFromUrl: (url: string) => Promise<BrowserUserscript>;
  toggleUserscript: (id: string, enabled: boolean) => Promise<void>;
  removeUserscript: (id: string) => Promise<void>;
  triggerUserscriptMenu: (menuId: string) => Promise<void>;
}

// 绑定来自 Rust 后端的子 Webview 状态事件（应用生命周期仅注册一次）
async function ensureNativeListeners() {
  if (!isTauri() || listenersInitialized) return;
  listenersInitialized = true;

  try {
    const { listen } = await import('@tauri-apps/api/event');

    await listen<TabUpdatedEvent>('browser://tab-updated', (event) => {
      const p = event.payload;
      if (p.isLoading !== undefined && p.isLoading !== null) {
        scheduleLoadingWatchdog(p.tabId, p.isLoading);
      }
      useBrowserStore.setState((state) => ({
        tabs: state.tabs.map((tab) => {
          if (tab.id !== p.tabId) return tab;
          return {
            ...tab,
            url: p.url ?? tab.url,
            title:
              p.title !== undefined && p.title !== null && p.title !== '' ? p.title : tab.title,
            favicon:
              p.favicon !== undefined && p.favicon !== null && p.favicon !== ''
                ? p.favicon
                : tab.favicon,
            isLoading: p.isLoading ?? tab.isLoading,
            canGoBack: p.canGoBack ?? tab.canGoBack,
            canGoForward: p.canGoForward ?? tab.canGoForward,
            blockedCount: p.blockedCount ?? tab.blockedCount,
          };
        }),
      }));

      // 标签页上报有效地址与图标时，若该站点未缓存或缓存已过 7 天则后台静默写入本地缓存
      if (p.url && p.url.startsWith('http')) {
        const host = extractHostname(p.url);
        const state = useBrowserStore.getState();
        const cached = host ? state.faviconCache[host] : undefined;
        const isExpired = !cached || Date.now() - cached.updatedAt >= FAVICON_CACHE_TTL_MS;
        if (host && isExpired) {
          state.ensureFaviconCached(p.url, p.favicon ?? undefined, false).catch(() => {});
        }
      }
    });

    await listen<NewTabRequestedEvent>('browser://new-tab-requested', (event) => {
      const { url, active } = event.payload;
      if (url) {
        useBrowserStore.getState().createNewTab(url, active).catch(console.error);
      }
    });

    await listen<ElementPickedEvent>('browser://element-picked', (event) => {
      const { tabId, host, selector } = event.payload;
      const store = useBrowserStore.getState();
      useBrowserStore.setState((state) => ({
        tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, isPickerActive: false } : t)),
      }));
      if (selector) {
        store.addHideRule(host || '*', selector).catch(console.error);
      }
    });

    await listen<PickerClosedEvent>('browser://picker-closed', (event) => {
      const { tabId } = event.payload;
      useBrowserStore.setState((state) => ({
        tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, isPickerActive: false } : t)),
      }));
    });

    await listen<UserscriptMenusEvent>('browser://userscript-menus', (event) => {
      const { tabId, menus } = event.payload;
      useBrowserStore.setState((state) => ({
        tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, menuCommands: menus || [] } : t)),
      }));
    });

    await listen<ExternalProtocolEvent>('browser://external-protocol', (event) => {
      useBrowserStore.getState().handleExternalProtocolRequest(event.payload).catch(console.error);
    });
  } catch (err) {
    listenersInitialized = false;
    console.error('Failed to initialize browser native listeners:', err);
  }
}

export const useBrowserStore = create<BrowserStoreState>((set, get) => ({
  initialized: false,
  bookmarks: [],
  bookmarkFolders: [],
  faviconCache: {},
  isRefreshingFavicons: false,
  hideRules: [],
  userscripts: [],
  settings: getInitialBrowserSettings(),
  adblockStats: null,
  tabs: [initialHomeTab],
  activeTabId: initialHomeTab.id,
  sidePanelTab: null,
  viewportBounds: { x: 160, y: 120, width: 960, height: 640 },
  isUpdatingFilters: false,
  lastFilterUpdateError: null,
  isBrowserSettingsOpen: false,
  browserSettingsTab: 'general',
  pendingExternalProtocol: null,

  // 初始化读取全局书签、隐藏规则、油猴脚本与浏览器设置，并同步至 Rust 引擎
  initBrowser: async () => {
    if (get().initialized) return;
    await ensureNativeListeners();

    try {
      const [bookmarks, bookmarkFolders, faviconCaches, hideRules, userscripts, settings] =
        await Promise.all([
          getAllBookmarks(),
          getAllBookmarkFolders(),
          getAllFaviconCaches(),
          getAllHideRules(),
          getAllUserscripts(),
          getStoredBrowserSettings(),
        ]);

      const faviconMap: Record<string, BrowserFaviconCache> = {};
      for (const entry of faviconCaches) {
        faviconMap[entry.host] = entry;
      }

      set({
        initialized: true,
        bookmarks,
        bookmarkFolders,
        faviconCache: faviconMap,
        hideRules,
        userscripts,
        settings,
      });

      if (isTauri()) {
        // 清理可能残留在 Rust 侧的孤儿子 Webview（例如开发热重载或异常退出遗留）
        await reconcileNativeVisibility();

        const stats = await nativeSyncAdblockConfig({
          enabled: settings.adblockEnabled,
          blockPopups: settings.blockPopups,
          customRules: settings.adblockCustomRules,
          filterLists: settings.filterLists,
        });
        await nativeSyncHideRules(hideRules);
        await nativeSyncUserscripts(settings.userscriptsEnabled, userscripts);
        if (stats) {
          set({ adblockStats: stats });
        }

        // 后台定期检查已收藏站点图标：缺失或超过 7 天时分批静默拉取并缓存
        const now = Date.now();
        const staleTargets: Array<{ url: string; preferredIconUrl?: string }> = [];
        const seenHosts = new Set<string>();
        for (const bm of bookmarks) {
          const host = extractHostname(bm.url);
          if (!host || seenHosts.has(host)) continue;
          seenHosts.add(host);
          const cached = faviconMap[host];
          if (!cached || now - cached.updatedAt >= FAVICON_CACHE_TTL_MS) {
            staleTargets.push({ url: bm.url, preferredIconUrl: bm.iconUrl });
          }
        }
        if (staleTargets.length > 0) {
          void (async () => {
            const batchSize = 3;
            for (let i = 0; i < staleTargets.length; i += batchSize) {
              const slice = staleTargets.slice(i, i + batchSize);
              await Promise.all(
                slice.map((item) =>
                  get().ensureFaviconCached(item.url, item.preferredIconUrl, false)
                )
              );
            }
          })();
        }
      }
    } catch (err) {
      console.error('Failed to initialize browser data:', err);
      set({ initialized: true });
    }
  },

  setViewportBounds: (bounds) => {
    const prev = get().viewportBounds;
    if (
      Math.abs(prev.x - bounds.x) < 0.5 &&
      Math.abs(prev.y - bounds.y) < 0.5 &&
      Math.abs(prev.width - bounds.width) < 0.5 &&
      Math.abs(prev.height - bounds.height) < 0.5
    ) {
      return;
    }
    set({ viewportBounds: bounds });
    const { tabs, activeTabId } = get();
    const activeTab = tabs.find((t) => t.id === activeTabId);
    if (
      activeTab &&
      activeTab.hasWebview &&
      !activeTab.isHome &&
      lastHostVisible &&
      !lastHostOverlayBlocking &&
      bounds.width > 1 &&
      bounds.height > 1
    ) {
      nativeSetTabBounds(activeTab.id, bounds).catch(console.error);
    }
  },

  setSidePanelTab: (panel) => {
    set((state) => ({
      sidePanelTab: state.sidePanelTab === panel ? null : panel,
    }));
  },

  openBrowserSettings: (tab = 'general') => {
    set({ isBrowserSettingsOpen: true, browserSettingsTab: tab });
  },

  closeBrowserSettings: () => {
    set({ isBrowserSettingsOpen: false });
  },

  setBrowserSettingsTab: (tab) => {
    set({ browserSettingsTab: tab });
  },

  // 按浏览器设置与应用主题解析并同步原生 WebView 深浅色偏好与底色（避免侧边栏收起/缩放时闪白边）
  syncColorScheme: async (appIsDark, backgroundColor) => {
    if (!isTauri()) return;
    const pref = get().settings.colorScheme;
    let resolved: 'dark' | 'light' | 'auto' = 'auto';
    if (pref === 'followApp') {
      resolved = appIsDark ? 'dark' : 'light';
    } else if (pref === 'dark') {
      resolved = 'dark';
    } else if (pref === 'light') {
      resolved = 'light';
    }
    await nativeSetColorScheme(resolved, backgroundColor).catch(console.error);
  },

  // 处理来自页面点击或地址栏输入的外部应用协议（如 magnet: / thunder://）
  handleExternalProtocolRequest: async (req) => {
    const scheme = req.scheme.toLowerCase();
    const { externalProtocolMode, allowedProtocols } = get().settings;
    if (externalProtocolMode === 'block') return;
    if (externalProtocolMode === 'always' || allowedProtocols.includes(scheme)) {
      await nativeOpenExternalProtocol(req.url).catch(console.error);
      return;
    }
    set({ pendingExternalProtocol: { ...req, scheme } });
  },

  confirmExternalProtocol: async (rememberScheme) => {
    const pending = get().pendingExternalProtocol;
    set({ pendingExternalProtocol: null });
    if (!pending) return;

    if (rememberScheme) {
      const current = get().settings.allowedProtocols;
      if (!current.includes(pending.scheme)) {
        await get().updateSettings({
          allowedProtocols: [...current, pending.scheme],
        });
      }
    }
    await nativeOpenExternalProtocol(pending.url).catch(console.error);
  },

  dismissExternalProtocol: () => {
    set({ pendingExternalProtocol: null });
  },

  removeAllowedProtocol: async (scheme) => {
    const next = get().settings.allowedProtocols.filter((s) => s !== scheme);
    await get().updateSettings({ allowedProtocols: next });
  },

  // 统一协调所有子 Webview 的显隐状态（仅当前激活且非主页且无弹窗遮挡时显示）
  syncNativeVisibility: async (isBrowserPageVisible, isOverlayBlocking) => {
    lastHostVisible = isBrowserPageVisible;
    lastHostOverlayBlocking = isOverlayBlocking;
    await reconcileNativeVisibility();
  },

  // 创建新标签页（可选直接打开目标网址）
  createNewTab: async (initialUrl, makeActive = true) => {
    const newTab = createHomeTab();
    const cleanUrl = initialUrl ? initialUrl.trim() : '';

    if (cleanUrl) {
      newTab.url = cleanUrl;
      newTab.title = extractHostname(cleanUrl) || cleanUrl;
      newTab.isHome = false;
      newTab.isLoading = true;
      newTab.hasWebview = true;
      scheduleLoadingWatchdog(newTab.id, true);
    }

    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: makeActive ? newTab.id : state.activeTabId,
    }));

    if (cleanUrl && isTauri()) {
      if (makeActive) {
        await reconcileNativeVisibility();
      }
      const { viewportBounds } = get();
      const shouldShowOnCreate =
        makeActive &&
        lastHostVisible &&
        !lastHostOverlayBlocking &&
        viewportBounds.width > 1 &&
        viewportBounds.height > 1;
      await nativeCreateTab(newTab.id, cleanUrl, viewportBounds, shouldShowOnCreate).catch(
        (err) => {
          console.error('Failed to create native tab:', err);
        }
      );
      // 若在异步创建期间用户已关闭该标签，立即补发关闭清理，杜绝残留僵尸子视图
      if (!get().tabs.some((t) => t.id === newTab.id)) {
        await nativeCloseTab(newTab.id).catch(() => {});
      }
      await reconcileNativeVisibility();
    } else if (makeActive && isTauri()) {
      await reconcileNativeVisibility();
    }

    return newTab.id;
  },

  // 从视频信息等应用外部入口跳转打开网址（若当前激活标签是空白主页则复用，否则新开标签）
  openUrlFromOutside: async (rawUrl) => {
    const url = resolveAddressInput(rawUrl, get().settings);
    if (!url) return;
    const { tabs, activeTabId } = get();
    const activeTab = tabs.find((t) => t.id === activeTabId);
    if (activeTab && activeTab.isHome) {
      await get().navigateTabToUrl(activeTab.id, url);
    } else {
      await get().createNewTab(url, true);
    }
  },

  navigateActiveTab: async (input) => {
    const trimmed = input.trim();
    if (!trimmed) return;
    const externalScheme = detectExternalProtocolScheme(trimmed);
    if (externalScheme) {
      await get().handleExternalProtocolRequest({
        tabId: get().activeTabId,
        url: trimmed,
        scheme: externalScheme,
      });
      return;
    }
    const url = resolveAddressInput(trimmed, get().settings);
    if (!url) return;
    await get().navigateTabToUrl(get().activeTabId, url);
  },

  navigateTabToUrl: async (tabId, url) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;

    const needsCreate = !tab.hasWebview;
    scheduleLoadingWatchdog(tabId, true);
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId
          ? {
              ...t,
              url,
              title: t.title || extractHostname(url) || url,
              isHome: false,
              isLoading: true,
              hasWebview: true,
              isPickerActive: false,
            }
          : t
      ),
    }));

    if (!isTauri()) return;
    const { viewportBounds, activeTabId } = get();
    const isActive = activeTabId === tabId;

    if (needsCreate) {
      const shouldShowOnCreate =
        isActive &&
        lastHostVisible &&
        !lastHostOverlayBlocking &&
        viewportBounds.width > 1 &&
        viewportBounds.height > 1;
      await nativeCreateTab(tabId, url, viewportBounds, shouldShowOnCreate).catch(console.error);
      if (!get().tabs.some((t) => t.id === tabId)) {
        await nativeCloseTab(tabId).catch(() => {});
      }
      await reconcileNativeVisibility();
    } else {
      await reconcileNativeVisibility();
      await nativeNavigateTab(tabId, url).catch(console.error);
    }
  },

  // 将指定标签切回收藏站点主页视图（先同步更新前端状态，再串行隐藏子 Webview，防止与折叠菜单关闭产生显隐竞态）
  goHomeTab: async (tabId) => {
    const targetId = tabId || get().activeTabId;
    const tab = get().tabs.find((t) => t.id === targetId);
    if (!tab) return;

    const wasPickerActive = tab.isPickerActive;
    scheduleLoadingWatchdog(targetId, false);
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === targetId ? { ...t, isHome: true, isPickerActive: false, isLoading: false } : t
      ),
    }));

    if (wasPickerActive) {
      await nativeStopElementPicker(targetId).catch(() => {});
    }
    await reconcileNativeVisibility();
  },

  setActiveTab: async (tabId) => {
    const { activeTabId, tabs } = get();
    if (activeTabId === tabId) return;
    const nextTab = tabs.find((t) => t.id === tabId);
    if (!nextTab) return;

    set({ activeTabId: tabId });
    await reconcileNativeVisibility();
  },

  closeTab: async (tabId) => {
    const { tabs, activeTabId } = get();
    const target = tabs.find((t) => t.id === tabId);
    if (!target) return;

    scheduleLoadingWatchdog(tabId, false);

    const remaining = tabs.filter((t) => t.id !== tabId);
    if (remaining.length === 0) {
      const fresh = createHomeTab();
      set({ tabs: [fresh], activeTabId: fresh.id });
      if (target.hasWebview) {
        await nativeCloseTab(tabId).catch(() => {});
      }
      await reconcileNativeVisibility();
      return;
    }

    let nextActiveId = activeTabId;
    if (activeTabId === tabId) {
      const idx = tabs.findIndex((t) => t.id === tabId);
      const next = remaining[Math.min(idx, remaining.length - 1)];
      nextActiveId = next.id;
    }

    set({ tabs: remaining, activeTabId: nextActiveId });

    if (target.hasWebview) {
      await nativeCloseTab(tabId).catch(() => {});
    }
    await reconcileNativeVisibility();
  },

  goBack: async () => {
    const tab = get().tabs.find((t) => t.id === get().activeTabId);
    if (!tab || !tab.hasWebview || tab.isHome) return;
    await nativeGoBack(tab.id).catch(console.error);
  },

  goForward: async () => {
    const tab = get().tabs.find((t) => t.id === get().activeTabId);
    if (!tab || !tab.hasWebview || tab.isHome) return;
    await nativeGoForward(tab.id).catch(console.error);
  },

  reloadOrStop: async () => {
    const tab = get().tabs.find((t) => t.id === get().activeTabId);
    if (!tab || !tab.hasWebview || tab.isHome) return;
    if (tab.isLoading) {
      await nativeStopTab(tab.id).catch(console.error);
    } else {
      await nativeReloadTab(tab.id).catch(console.error);
    }
  },

  toggleElementPicker: async () => {
    const tab = get().tabs.find((t) => t.id === get().activeTabId);
    if (!tab || !tab.hasWebview || tab.isHome) return;

    const nextActive = !tab.isPickerActive;
    set((state) => ({
      tabs: state.tabs.map((t) => (t.id === tab.id ? { ...t, isPickerActive: nextActive } : t)),
    }));

    try {
      if (nextActive) {
        await nativeStartElementPicker(tab.id);
      } else {
        await nativeStopElementPicker(tab.id);
      }
    } catch (err) {
      console.error('Failed to toggle element picker:', err);
      set((state) => ({
        tabs: state.tabs.map((t) => (t.id === tab.id ? { ...t, isPickerActive: false } : t)),
      }));
    }
  },

  addHideRule: async (host, selector, note) => {
    const cleanHost = (host || '*').trim().toLowerCase();
    const cleanSel = selector.trim();
    if (!cleanSel) return;

    const existing = get().hideRules.find((r) => r.host === cleanHost && r.selector === cleanSel);
    if (existing) {
      if (!existing.enabled) {
        await get().toggleHideRule(existing.id, true);
      }
      return;
    }

    const rule: BrowserHideRule = {
      id: `hr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      host: cleanHost,
      selector: cleanSel,
      enabled: true,
      note,
      createdAt: Date.now(),
    };
    const nextRules = [rule, ...get().hideRules];
    set({ hideRules: nextRules });
    await saveHideRule(rule);
    await nativeSyncHideRules(nextRules).catch(console.error);
    const stats = await nativeGetAdblockStats().catch(() => null);
    if (stats) set({ adblockStats: stats });
  },

  toggleHideRule: async (id, enabled) => {
    const nextRules = get().hideRules.map((r) => (r.id === id ? { ...r, enabled } : r));
    const target = nextRules.find((r) => r.id === id);
    if (!target) return;
    set({ hideRules: nextRules });
    await saveHideRule(target);
    await nativeSyncHideRules(nextRules).catch(console.error);
  },

  removeHideRule: async (id) => {
    const nextRules = get().hideRules.filter((r) => r.id !== id);
    set({ hideRules: nextRules });
    await deleteHideRule(id);
    await nativeSyncHideRules(nextRules).catch(console.error);
  },

  clearAllHideRules: async () => {
    set({ hideRules: [] });
    await clearAllHideRulesInDb();
    await nativeSyncHideRules([]).catch(console.error);
  },

  addBookmark: async (title, url, iconUrl) => {
    const cleanUrl = resolveAddressInput(url, get().settings);
    if (!cleanUrl) return;
    const { bookmarks, bookmarkFolders } = get();
    const rootMaxOrder = [
      ...bookmarks.filter((item) => !item.folderId).map((item) => item.order),
      ...bookmarkFolders.map((folder) => folder.order),
    ].reduce((acc, ord) => Math.max(acc, ord), -1);

    const explicitIcon = iconUrl?.trim();
    const bookmark: BrowserBookmark = {
      id: `bm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      title: title.trim() || extractHostname(cleanUrl) || cleanUrl,
      url: cleanUrl,
      iconUrl: explicitIcon || getDefaultFaviconUrl(cleanUrl),
      order: rootMaxOrder + 1,
      createdAt: Date.now(),
    };
    set({ bookmarks: [...bookmarks, bookmark] });
    await saveBookmark(bookmark);

    // 新增书签后后台抓取高清图标并持久化到本地缓存
    if (isTauri()) {
      void get().ensureFaviconCached(cleanUrl, explicitIcon || undefined, Boolean(explicitIcon));
    }
  },

  updateBookmark: async (id, patch) => {
    const explicitIcon = patch.iconUrl !== undefined ? patch.iconUrl.trim() : undefined;
    const next = get().bookmarks.map((bm) => {
      if (bm.id !== id) return bm;
      const nextUrl = patch.url ? resolveAddressInput(patch.url, get().settings) : bm.url;
      return {
        ...bm,
        title: patch.title !== undefined ? patch.title.trim() || bm.title : bm.title,
        url: nextUrl,
        iconUrl:
          patch.iconUrl !== undefined ? explicitIcon || getDefaultFaviconUrl(nextUrl) : bm.iconUrl,
      };
    });
    const updated = next.find((b) => b.id === id);
    if (!updated) return;
    set({ bookmarks: next });
    await saveBookmark(updated);

    if ((patch.url !== undefined || patch.iconUrl !== undefined) && isTauri()) {
      void get().ensureFaviconCached(updated.url, explicitIcon || undefined, true);
    }
  },

  removeBookmark: async (id) => {
    const target = get().bookmarks.find((b) => b.id === id);
    const nextBookmarks = get().bookmarks.filter((b) => b.id !== id);
    let removedEmptyFolderId: string | null = null;
    let nextFolders = get().bookmarkFolders;

    if (target?.folderId) {
      const remainingInFolder = nextBookmarks.filter((b) => b.folderId === target.folderId);
      if (remainingInFolder.length === 0) {
        removedEmptyFolderId = target.folderId;
        nextFolders = nextFolders.filter((f) => f.id !== target.folderId);
      }
    }

    set({ bookmarks: nextBookmarks, bookmarkFolders: nextFolders });
    await deleteBookmark(id);
    if (removedEmptyFolderId) {
      await deleteBookmarkFolderInDb(removedEmptyFolderId);
    }
  },

  toggleBookmarkForUrl: async (url, title, favicon) => {
    const trimmed = url.trim();
    if (!trimmed) return;
    const existing = get().bookmarks.find((b) => b.url === trimmed);
    if (existing) {
      await get().removeBookmark(existing.id);
    } else {
      await get().addBookmark(title || extractHostname(trimmed) || trimmed, trimmed, favicon);
    }
  },

  // 重排根网格中的顶层书签与文件夹顺序
  reorderRootItems: async (orderedEntries) => {
    const orderMap = new Map<string, number>();
    orderedEntries.forEach((entry, idx) => {
      orderMap.set(`${entry.kind}:${entry.id}`, idx);
    });

    const changedBookmarks: BrowserBookmark[] = [];
    const nextBookmarks = get().bookmarks.map((bm) => {
      if (bm.folderId) return bm;
      const nextOrder = orderMap.get(`bookmark:${bm.id}`);
      if (nextOrder === undefined || nextOrder === bm.order) return bm;
      const updated = { ...bm, order: nextOrder };
      changedBookmarks.push(updated);
      return updated;
    });

    const changedFolders: BrowserBookmarkFolder[] = [];
    const nextFolders = get().bookmarkFolders.map((folder) => {
      const nextOrder = orderMap.get(`folder:${folder.id}`);
      if (nextOrder === undefined || nextOrder === folder.order) return folder;
      const updated = { ...folder, order: nextOrder };
      changedFolders.push(updated);
      return updated;
    });

    set({ bookmarks: nextBookmarks, bookmarkFolders: nextFolders });
    await Promise.all([
      saveBookmarksBulk(changedBookmarks),
      saveBookmarkFoldersBulk(changedFolders),
    ]);
  },

  // 将两个书签重叠合并为一个新文件夹
  createFolderFromBookmarks: async (sourceBookmarkId, targetBookmarkId, defaultName) => {
    if (sourceBookmarkId === targetBookmarkId) return null;
    const { bookmarks, bookmarkFolders } = get();
    const source = bookmarks.find((b) => b.id === sourceBookmarkId);
    const target = bookmarks.find((b) => b.id === targetBookmarkId);
    if (!source || !target) return null;

    const newFolder: BrowserBookmarkFolder = {
      id: `bmf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: defaultName.trim() || 'New Folder',
      order: target.order,
      createdAt: Date.now(),
    };

    const sourcePrevFolderId = source.folderId;
    const updatedTarget: BrowserBookmark = {
      ...target,
      folderId: newFolder.id,
      order: 0,
    };
    const updatedSource: BrowserBookmark = {
      ...source,
      folderId: newFolder.id,
      order: 1,
    };

    const nextBookmarks = bookmarks.map((b) => {
      if (b.id === target.id) return updatedTarget;
      if (b.id === source.id) return updatedSource;
      return b;
    });

    let emptyFolderToDelete: string | null = null;
    let nextFolders = [...bookmarkFolders, newFolder];
    if (sourcePrevFolderId) {
      const hasLeft = nextBookmarks.some((b) => b.folderId === sourcePrevFolderId);
      if (!hasLeft) {
        emptyFolderToDelete = sourcePrevFolderId;
        nextFolders = nextFolders.filter((f) => f.id !== sourcePrevFolderId);
      }
    }

    set({ bookmarks: nextBookmarks, bookmarkFolders: nextFolders });
    await Promise.all([
      saveBookmarkFolder(newFolder),
      saveBookmarksBulk([updatedTarget, updatedSource]),
      emptyFolderToDelete ? deleteBookmarkFolderInDb(emptyFolderToDelete) : Promise.resolve(),
    ]);
    return newFolder.id;
  },

  // 将书签拖入已有文件夹
  moveBookmarkToFolder: async (bookmarkId, folderId) => {
    const { bookmarks, bookmarkFolders } = get();
    const source = bookmarks.find((b) => b.id === bookmarkId);
    const targetFolder = bookmarkFolders.find((f) => f.id === folderId);
    if (!source || !targetFolder || source.folderId === folderId) return;

    const sourcePrevFolderId = source.folderId;
    const maxChildOrder = bookmarks
      .filter((b) => b.folderId === folderId)
      .reduce((acc, b) => Math.max(acc, b.order), -1);

    const updatedSource: BrowserBookmark = {
      ...source,
      folderId,
      order: maxChildOrder + 1,
    };
    const nextBookmarks = bookmarks.map((b) => (b.id === bookmarkId ? updatedSource : b));

    let emptyFolderToDelete: string | null = null;
    let nextFolders = bookmarkFolders;
    if (sourcePrevFolderId) {
      const hasLeft = nextBookmarks.some((b) => b.folderId === sourcePrevFolderId);
      if (!hasLeft) {
        emptyFolderToDelete = sourcePrevFolderId;
        nextFolders = bookmarkFolders.filter((f) => f.id !== sourcePrevFolderId);
      }
    }

    set({ bookmarks: nextBookmarks, bookmarkFolders: nextFolders });
    await Promise.all([
      saveBookmark(updatedSource),
      emptyFolderToDelete ? deleteBookmarkFolderInDb(emptyFolderToDelete) : Promise.resolve(),
    ]);
  },

  // 将书签从文件夹移回根网格（若文件夹变空则自动清理）
  removeBookmarkFromFolder: async (bookmarkId) => {
    const { bookmarks, bookmarkFolders } = get();
    const source = bookmarks.find((b) => b.id === bookmarkId);
    if (!source || !source.folderId) return;

    const prevFolderId = source.folderId;
    const rootMaxOrder = [
      ...bookmarks.filter((item) => !item.folderId).map((item) => item.order),
      ...bookmarkFolders.map((folder) => folder.order),
    ].reduce((acc, ord) => Math.max(acc, ord), -1);

    const updatedSource: BrowserBookmark = {
      ...source,
      folderId: undefined,
      order: rootMaxOrder + 1,
    };

    const nextBookmarks = bookmarks.map((b) => (b.id === bookmarkId ? updatedSource : b));
    const remaining = nextBookmarks.filter((b) => b.folderId === prevFolderId);
    let emptyFolderToDelete: string | null = null;
    let nextFolders = bookmarkFolders;
    if (remaining.length === 0) {
      emptyFolderToDelete = prevFolderId;
      nextFolders = bookmarkFolders.filter((f) => f.id !== prevFolderId);
    }

    set({ bookmarks: nextBookmarks, bookmarkFolders: nextFolders });
    await Promise.all([
      saveBookmark(updatedSource),
      emptyFolderToDelete ? deleteBookmarkFolderInDb(emptyFolderToDelete) : Promise.resolve(),
    ]);
  },

  // 重排指定文件夹内的书签顺序
  reorderFolderBookmarks: async (folderId, orderedBookmarkIds) => {
    const orderMap = new Map<string, number>();
    orderedBookmarkIds.forEach((id, idx) => orderMap.set(id, idx));

    const changed: BrowserBookmark[] = [];
    const nextBookmarks = get().bookmarks.map((bm) => {
      if (bm.folderId !== folderId) return bm;
      const nextOrder = orderMap.get(bm.id);
      if (nextOrder === undefined || nextOrder === bm.order) return bm;
      const updated = { ...bm, order: nextOrder };
      changed.push(updated);
      return updated;
    });

    set({ bookmarks: nextBookmarks });
    await saveBookmarksBulk(changed);
  },

  // 重命名收藏文件夹
  renameBookmarkFolder: async (folderId, name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    let updatedFolder: BrowserBookmarkFolder | null = null;
    const nextFolders = get().bookmarkFolders.map((f) => {
      if (f.id !== folderId) return f;
      updatedFolder = { ...f, name: trimmed };
      return updatedFolder;
    });
    if (!updatedFolder) return;
    set({ bookmarkFolders: nextFolders });
    await saveBookmarkFolder(updatedFolder);
  },

  // 解散文件夹：将其中的书签原地释放回根网格并移除该文件夹
  ungroupBookmarkFolder: async (folderId) => {
    const { bookmarks, bookmarkFolders } = get();
    const targetFolder = bookmarkFolders.find((f) => f.id === folderId);
    if (!targetFolder) return;

    const children = bookmarks
      .filter((b) => b.folderId === folderId)
      .sort((a, b) => a.order - b.order);

    const rootEntries: Array<{ kind: 'bookmark' | 'folder'; id: string; order: number }> = [
      ...bookmarks
        .filter((b) => !b.folderId)
        .map((b) => ({ kind: 'bookmark' as const, id: b.id, order: b.order })),
      ...bookmarkFolders.map((f) => ({ kind: 'folder' as const, id: f.id, order: f.order })),
    ].sort((a, b) => a.order - b.order);

    const expandedOrder: Array<{ kind: 'bookmark' | 'folder'; id: string }> = [];
    for (const entry of rootEntries) {
      if (entry.kind === 'folder' && entry.id === folderId) {
        for (const child of children) {
          expandedOrder.push({ kind: 'bookmark', id: child.id });
        }
      } else {
        expandedOrder.push({ kind: entry.kind, id: entry.id });
      }
    }

    const orderMap = new Map<string, number>();
    expandedOrder.forEach((entry, idx) => orderMap.set(`${entry.kind}:${entry.id}`, idx));

    const changedBookmarks: BrowserBookmark[] = [];
    const nextBookmarks = bookmarks.map((bm) => {
      const isReleased = bm.folderId === folderId;
      const nextOrder = orderMap.get(`bookmark:${bm.id}`);
      if (!isReleased && (bm.folderId || nextOrder === undefined || nextOrder === bm.order)) {
        return bm;
      }
      const updated: BrowserBookmark = {
        ...bm,
        folderId: undefined,
        order: nextOrder ?? bm.order,
      };
      changedBookmarks.push(updated);
      return updated;
    });

    const changedFolders: BrowserBookmarkFolder[] = [];
    const nextFolders = bookmarkFolders
      .filter((f) => f.id !== folderId)
      .map((f) => {
        const nextOrder = orderMap.get(`folder:${f.id}`);
        if (nextOrder === undefined || nextOrder === f.order) return f;
        const updated = { ...f, order: nextOrder };
        changedFolders.push(updated);
        return updated;
      });

    set({ bookmarks: nextBookmarks, bookmarkFolders: nextFolders });
    await Promise.all([
      saveBookmarksBulk(changedBookmarks),
      saveBookmarkFoldersBulk(changedFolders),
      deleteBookmarkFolderInDb(folderId),
    ]);
  },

  // 删除文件夹及其内部书签
  deleteBookmarkFolder: async (folderId) => {
    const { bookmarks, bookmarkFolders } = get();
    const childIds = bookmarks.filter((b) => b.folderId === folderId).map((b) => b.id);
    set({
      bookmarks: bookmarks.filter((b) => b.folderId !== folderId),
      bookmarkFolders: bookmarkFolders.filter((f) => f.id !== folderId),
    });
    await Promise.all([deleteBookmarkFolderInDb(folderId), deleteBookmarksBulk(childIds)]);
  },

  updateSettings: async (patch) => {
    const next = normalizeBrowserSettings({ ...get().settings, ...patch });
    set({ settings: next });
    await setStoredBrowserSettings(next);

    if (isTauri()) {
      const stats = await nativeSyncAdblockConfig({
        enabled: next.adblockEnabled,
        blockPopups: next.blockPopups,
        customRules: next.adblockCustomRules,
        filterLists: next.filterLists,
      }).catch(() => null);
      if (stats) set({ adblockStats: stats });

      if (patch.userscriptsEnabled !== undefined) {
        await nativeSyncUserscripts(next.userscriptsEnabled, get().userscripts).catch(
          console.error
        );
      }
    }
  },

  updateFilterLists: async (targetIds) => {
    if (!isTauri() || get().isUpdatingFilters) return;
    const allLists = get().settings.filterLists;
    const toUpdate = targetIds
      ? allLists.filter((l) => targetIds.includes(l.id))
      : allLists.filter((l) => l.enabled);
    if (toUpdate.length === 0) return;

    set({ isUpdatingFilters: true, lastFilterUpdateError: null });
    try {
      const results = await nativeUpdateFilterLists(toUpdate);
      const resultMap = new Map(results.map((r) => [r.id, r]));
      const nextLists = get().settings.filterLists.map((list) => {
        const res = resultMap.get(list.id);
        if (!res || !res.ok) return list;
        return {
          ...list,
          ruleCount: res.ruleCount,
          updatedAt: res.updatedAt,
        };
      });
      const failed = results.filter((r) => !r.ok);
      await get().updateSettings({ filterLists: nextLists });
      const stats = await nativeGetAdblockStats().catch(() => null);
      set({
        adblockStats: stats ?? get().adblockStats,
        lastFilterUpdateError:
          failed.length > 0 ? failed.map((f) => f.error || f.id).join('; ') : null,
      });
    } catch (err) {
      set({
        lastFilterUpdateError: err instanceof Error ? err.message : String(err),
      });
    } finally {
      set({ isUpdatingFilters: false });
    }
  },

  toggleFilterList: async (id, enabled) => {
    const nextLists = get().settings.filterLists.map((l) => (l.id === id ? { ...l, enabled } : l));
    await get().updateSettings({ filterLists: nextLists });
  },

  addCustomFilterList: async (name, url) => {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) return;
    const newItem: BrowserFilterList = {
      id: `fl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim() || extractHostname(trimmedUrl) || 'Custom List',
      url: trimmedUrl,
      enabled: true,
      builtIn: false,
    };
    const nextLists = [...get().settings.filterLists, newItem];
    await get().updateSettings({ filterLists: nextLists });
    await get().updateFilterLists([newItem.id]);
  },

  removeFilterList: async (id) => {
    const nextLists = get().settings.filterLists.filter((l) => l.id !== id);
    await get().updateSettings({ filterLists: nextLists });
  },

  clearBrowsingData: async () => {
    await nativeClearBrowsingData().catch(console.error);
  },

  // 拉取并缓存单个站点的高清图标到本地 IndexedDB（默认 7 天内直接复用缓存）
  ensureFaviconCached: async (url, preferredIconUrl, force = false) => {
    if (!isTauri()) return;
    const host = extractHostname(url);
    if (!host) return;

    const now = Date.now();
    const existing = get().faviconCache[host];
    if (!force && existing && now - existing.updatedAt < FAVICON_CACHE_TTL_MS) {
      return;
    }
    if (!force) {
      const lastFail = failedFaviconHosts.get(host);
      if (lastFail && now - lastFail < FAVICON_FAIL_COOLDOWN_MS) {
        return;
      }
    }
    if (inFlightFaviconHosts.has(host)) return;

    inFlightFaviconHosts.add(host);
    try {
      const fetched = await nativeFetchFaviconData(url, preferredIconUrl);
      if (!fetched?.dataUrl) {
        failedFaviconHosts.set(host, Date.now());
        return;
      }
      failedFaviconHosts.delete(host);
      const record: BrowserFaviconCache = {
        host,
        dataUrl: fetched.dataUrl,
        sourceUrl: fetched.sourceUrl,
        width: fetched.width,
        updatedAt: Date.now(),
      };
      await saveFaviconCache(record);
      set((state) => ({
        faviconCache: {
          ...state.faviconCache,
          [host]: record,
        },
      }));
    } catch (err) {
      failedFaviconHosts.set(host, Date.now());
      console.error('Failed to cache site favicon:', err);
    } finally {
      inFlightFaviconHosts.delete(host);
    }
  },

  // 手动强制拉取并刷新全部收藏站点与已打开标签页的图标缓存
  refreshAllFavicons: async () => {
    if (!isTauri() || get().isRefreshingFavicons) return;
    set({ isRefreshingFavicons: true });
    failedFaviconHosts.clear();

    try {
      const targets: Array<{ url: string; preferredIconUrl?: string }> = [];
      const seenHosts = new Set<string>();

      for (const bm of get().bookmarks) {
        const host = extractHostname(bm.url);
        if (!host || seenHosts.has(host)) continue;
        seenHosts.add(host);
        targets.push({ url: bm.url, preferredIconUrl: bm.iconUrl });
      }
      for (const tab of get().tabs) {
        if (tab.isHome || !tab.url) continue;
        const host = extractHostname(tab.url);
        if (!host || seenHosts.has(host)) continue;
        seenHosts.add(host);
        targets.push({ url: tab.url, preferredIconUrl: tab.favicon });
      }

      const batchSize = 4;
      for (let i = 0; i < targets.length; i += batchSize) {
        const slice = targets.slice(i, i + batchSize);
        await Promise.all(
          slice.map((item) => get().ensureFaviconCached(item.url, item.preferredIconUrl, true))
        );
      }
    } finally {
      set({ isRefreshingFavicons: false });
    }
  },

  // 清空全部本地站点图标缓存（Dexie 与内存同步清理）
  clearFaviconCache: async () => {
    failedFaviconHosts.clear();
    clearSessionFaviconMemoryCache();
    set({ faviconCache: {} });
    await clearAllFaviconCachesInDb();
  },

  saveUserscriptCode: async (code, existingId, sourceUrl) => {
    const existing = existingId ? get().userscripts.find((s) => s.id === existingId) : undefined;
    const record = buildUserscriptRecord(code, existing, sourceUrl);
    const nextList = existing
      ? get().userscripts.map((s) => (s.id === existing.id ? record : s))
      : [record, ...get().userscripts];

    set({ userscripts: nextList });
    await saveUserscript(record);
    await nativeSyncUserscripts(get().settings.userscriptsEnabled, nextList).catch(console.error);
    return record;
  },

  installUserscriptFromUrl: async (url) => {
    const code = await nativeFetchUserscriptUrl(url);
    return get().saveUserscriptCode(code, undefined, url.trim());
  },

  toggleUserscript: async (id, enabled) => {
    const nextList = get().userscripts.map((s) =>
      s.id === id ? { ...s, enabled, updatedAt: Date.now() } : s
    );
    const target = nextList.find((s) => s.id === id);
    if (!target) return;
    set({ userscripts: nextList });
    await saveUserscript(target);
    await nativeSyncUserscripts(get().settings.userscriptsEnabled, nextList).catch(console.error);
  },

  removeUserscript: async (id) => {
    const nextList = get().userscripts.filter((s) => s.id !== id);
    set({ userscripts: nextList });
    await deleteUserscript(id);
    await nativeSyncUserscripts(get().settings.userscriptsEnabled, nextList).catch(console.error);
  },

  triggerUserscriptMenu: async (menuId) => {
    const tab = get().tabs.find((t) => t.id === get().activeTabId);
    if (!tab || !tab.hasWebview || tab.isHome) return;
    await nativeTriggerUserscriptMenu(tab.id, menuId).catch(console.error);
  },
}));
