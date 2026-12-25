import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dropdown } from '@heroui/react';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { useBrowserStore } from '@/stores/browserStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useSidebarStore } from '@/stores/sidebarStore';
import { useUpdaterStore } from '@/stores/updaterStore';
import { BrowserBookmark, BrowserTab } from '@/types/browser';
import { extractHostname } from '@/services/browser/nativeBrowser';
import { openExternalUrl } from '@/services/fileSystem/index';
import { BrowserBookmarksHome } from '@/components/browser/BrowserBookmarksHome';
import { BrowserSidePanel } from '@/components/browser/BrowserSidePanel';
import { BookmarkModal } from '@/components/browser/BookmarkModal';
import { ExternalProtocolModal } from '@/components/browser/ExternalProtocolModal';
import { BrowserSettingsModal } from '@/components/browser/settings/BrowserSettingsModal';
import { SiteFavicon } from '@/components/browser/SiteFavicon';
import { cn } from '@/utils/cn';

interface BrowserPageProps {
  /** 当前「浏览器」标签页是否处于可见激活态 */
  isVisible: boolean;
}

interface BrowserTabItemProps {
  tab: BrowserTab;
  isActive: boolean;
  animateEnter: boolean;
  newTabLabel: string;
  loadingLabel: string;
  closeTabLabel: string;
  onSelect: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onHover: (tabId: string) => void;
}

const BrowserTabItem = React.memo<BrowserTabItemProps>(
  ({
    tab,
    isActive,
    animateEnter,
    newTabLabel,
    loadingLabel,
    closeTabLabel,
    onSelect,
    onClose,
    onHover,
  }) => {
    const tabTitle = tab.isHome
      ? newTabLabel
      : tab.title || extractHostname(tab.url) || loadingLabel;

    return (
      <div
        data-tab-id={tab.id}
        role="tab"
        tabIndex={0}
        aria-selected={isActive}
        title={tabTitle}
        onMouseEnter={() => onHover(tab.id)}
        onClick={() => onSelect(tab.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(tab.id);
          }
        }}
        className={cn(
          'group flex items-center gap-1.5 h-8 px-2.5 rounded-xl w-44 flex-[0_1_176px] min-w-24 max-w-44 overflow-hidden whitespace-nowrap text-xs font-normal transition-colors cursor-pointer',
          animateEnter && 'browser-tab-enter',
          isActive
            ? 'bg-surface text-foreground border border-border/80 shadow-subtle'
            : 'text-foreground-muted hover:text-foreground hover:bg-surface/60 border border-transparent'
        )}
      >
        {tab.isLoading ? (
          <Icon
            icon="lucide:loader-2"
            className="size-3.5 animate-spin text-accent shrink-0"
            aria-hidden="true"
          />
        ) : tab.isHome ? (
          <Icon
            icon="lucide:compass"
            className="size-3.5 text-accent shrink-0"
            aria-hidden="true"
          />
        ) : (
          <SiteFavicon url={tab.url} title={tab.title} iconUrl={tab.favicon} size="sm" />
        )}

        <span className="truncate flex-1 min-w-0">{tabTitle}</span>

        <button
          type="button"
          aria-label={closeTabLabel}
          onClick={(e) => {
            e.stopPropagation();
            onClose(tab.id);
          }}
          className={cn(
            'size-4.5 rounded-md flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-opacity cursor-pointer shrink-0',
            isActive ? 'opacity-70 hover:opacity-100' : 'opacity-0 group-hover:opacity-100'
          )}
        >
          <Icon icon="lucide:x" className="size-3" aria-hidden="true" />
        </button>
      </div>
    );
  }
);

const COMPACT_TOOLBAR_BREAKPOINT = 680;
const NARROW_TOOLBAR_BREAKPOINT = 460;
const ULTRA_NARROW_BREAKPOINT = 380;
const OVERLAY_SIDEPANEL_BREAKPOINT = 580;
const SLIM_SIDEPANEL_BREAKPOINT = 760;

/**
 * 桌面端内置浏览器主页面
 * 顶部为可缩放/横向滚动多标签条 + 自适应地址栏与折叠功能菜单，主体为收藏站点主页或隔离的原生子 Webview 视图
 */
export const BrowserPage: React.FC<BrowserPageProps> = ({ isVisible }) => {
  const { t } = useTranslation();
  const {
    tabs,
    activeTabId,
    bookmarks,
    bookmarkFolders,
    hideRules,
    userscripts,
    settings,
    sidePanelTab,
    isBrowserSettingsOpen,
    pendingExternalProtocol,
    openBrowserSettings,
    setViewportBounds,
    setSidePanelTab,
    syncNativeVisibility,
    createNewTab,
    navigateActiveTab,
    goHomeTab,
    setActiveTab,
    closeTab,
    goBack,
    goForward,
    reloadOrStop,
    toggleElementPicker,
    addBookmark,
    updateBookmark,
    removeBookmark,
    toggleBookmarkForUrl,
    reorderRootItems,
    createFolderFromBookmarks,
    moveBookmarkToFolder,
    removeBookmarkFromFolder,
    reorderFolderBookmarks,
    renameBookmarkFolder,
    ungroupBookmarkFolder,
    deleteBookmarkFolder,
  } = useBrowserStore();

  const isSettingsOpen = useSettingsStore((s) => s.isSettingsOpen);
  const isUpdateModalOpen = useUpdaterStore((s) => s.isUpdateModalOpen);
  const sidebarIsOpen = useSidebarStore((s) => s.isOpen);
  const sidebarMode = useSidebarStore((s) => s.mode);

  const pageRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const addressInputRef = useRef<HTMLInputElement>(null);
  const tabStripRef = useRef<HTMLDivElement>(null);

  // 记录首次挂载时已存在的标签 ID，仅对后续新增标签应用 Chrome 风格平滑展开入场动效
  const [initialTabIds] = useState<Set<string>>(() => new Set(tabs.map((tab) => tab.id)));

  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId]
  );

  const [pageWidth, setPageWidth] = useState(960);
  const [tabScrollEdges, setTabScrollEdges] = useState({ left: false, right: false });
  const [hoveredTabId, setHoveredTabId] = useState<string | null>(null);
  const [addressValue, setAddressValue] = useState('');
  const [isAddressFocused, setIsAddressFocused] = useState(false);
  const [bookmarkModalOpen, setBookmarkModalOpen] = useState(false);
  const [editingBookmark, setEditingBookmark] = useState<BrowserBookmark | null>(null);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);

  const isCompactToolbar = pageWidth < COMPACT_TOOLBAR_BREAKPOINT;
  const isNarrowToolbar = pageWidth < NARROW_TOOLBAR_BREAKPOINT;
  const isUltraNarrow = pageWidth < ULTRA_NARROW_BREAKPOINT;
  const isOverlaySidePanel = pageWidth < OVERLAY_SIDEPANEL_BREAKPOINT;
  const isSlimSidePanel =
    pageWidth >= OVERLAY_SIDEPANEL_BREAKPOINT && pageWidth < SLIM_SIDEPANEL_BREAKPOINT;

  // 非聚焦状态下自动将当前标签 URL 同步到地址栏
  const displayedAddress = isAddressFocused ? addressValue : activeTab.isHome ? '' : activeTab.url;

  const isCurrentBookmarked = useMemo(() => {
    if (activeTab.isHome || !activeTab.url) return false;
    return bookmarks.some((bm) => bm.url === activeTab.url);
  }, [activeTab.isHome, activeTab.url, bookmarks]);

  const activeUserscriptCount = useMemo(
    () => (settings.userscriptsEnabled ? userscripts.filter((u) => u.enabled).length : 0),
    [settings.userscriptsEnabled, userscripts]
  );

  const currentHostHideCount = useMemo(() => {
    if (activeTab.isHome || !activeTab.url) return 0;
    const host = extractHostname(activeTab.url);
    if (!host) return 0;
    return hideRules.filter(
      (r) => r.enabled && (r.host === '*' || host === r.host || host.endsWith(`.${r.host}`))
    ).length;
  }, [activeTab.isHome, activeTab.url, hideRules]);

  // 当存在应用弹窗、折叠菜单、窄屏覆盖侧栏或移动端侧边抽屉遮挡时暂时隐藏原生子 Webview
  const isOverlayBlocking =
    isSettingsOpen ||
    isBrowserSettingsOpen ||
    Boolean(pendingExternalProtocol) ||
    isUpdateModalOpen ||
    bookmarkModalOpen ||
    isMoreMenuOpen ||
    (Boolean(sidePanelTab) && isOverlaySidePanel) ||
    (sidebarMode === 'mobile' && sidebarIsOpen);

  // 窗口变宽恢复常规工具栏时自动关闭折叠菜单
  useEffect(() => {
    if (!isCompactToolbar && isMoreMenuOpen) {
      setIsMoreMenuOpen(false);
    }
  }, [isCompactToolbar, isMoreMenuOpen]);

  // 监测浏览器容器实际宽度以驱动响应式工具栏、标签栏与侧边面板适配（忽略窗口最小化时的异常小尺寸）
  useEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    const syncWidth = () => {
      if (document.hidden || window.innerWidth < 300 || window.innerHeight < 300) return;
      const w = el.getBoundingClientRect().width;
      if (w > 0) setPageWidth(w);
    };
    syncWidth();
    const observer = new ResizeObserver(syncWidth);
    observer.observe(el);
    document.addEventListener('visibilitychange', syncWidth);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', syncWidth);
    };
  }, [isVisible]);

  // 更新标签条左右溢出渐隐提示状态（替代 CSS mask 避免新建标签时整条标签栏合成闪烁）
  const syncTabScrollEdges = useCallback(() => {
    const el = tabStripRef.current;
    if (!el) return;
    const hasOverflow = el.scrollWidth > el.clientWidth + 2;
    const left = hasOverflow && el.scrollLeft > 2;
    const right = hasOverflow && el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setTabScrollEdges((prev) =>
      prev.left === left && prev.right === right ? prev : { left, right }
    );
  }, []);

  // 标签条支持鼠标垂直滚轮横向滚动，同时保留触控板原生横向滑动
  useEffect(() => {
    const el = tabStripRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    el.addEventListener('scroll', syncTabScrollEdges, { passive: true });
    const observer = new ResizeObserver(syncTabScrollEdges);
    observer.observe(el);
    syncTabScrollEdges();

    return () => {
      el.removeEventListener('wheel', handleWheel);
      el.removeEventListener('scroll', syncTabScrollEdges);
      observer.disconnect();
    };
  }, [syncTabScrollEdges]);

  // 切换或新建激活标签时仅在标签条溢出时平滑滚动到可见区域
  useEffect(() => {
    const strip = tabStripRef.current;
    if (!strip) return;

    const revealActive = () => {
      syncTabScrollEdges();
      if (strip.scrollWidth <= strip.clientWidth + 1) return;
      const target = strip.querySelector<HTMLElement>(`[data-tab-id="${activeTab.id}"]`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    };

    const rafId = window.requestAnimationFrame(revealActive);
    // 新标签展开动画（200ms）结束后再校准一次滚动位置与溢出渐隐
    const settleTimer = window.setTimeout(revealActive, 215);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
    };
  }, [activeTab.id, tabs.length, syncTabScrollEdges]);

  // 测量占位容器逻辑坐标并同步至 Rust 子 Webview（窗口最小化期间冻结坐标，恢复时即刻保持原尺寸不重绘）
  const measureAndSyncBounds = useCallback(() => {
    if (document.hidden || window.innerWidth < 300 || window.innerHeight < 300) return;
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return;
    setViewportBounds({
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    });
  }, [setViewportBounds]);

  // 监听容器尺寸、窗口缩放、侧边栏折叠与右侧面板显隐变化
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    measureAndSyncBounds();
    const observer = new ResizeObserver(() => {
      measureAndSyncBounds();
    });
    observer.observe(el);

    const handleWindowResize = () => measureAndSyncBounds();
    window.addEventListener('resize', handleWindowResize);

    // 侧边栏过渡动画中与结束后补精确坐标校准（避免窗口缩放跨断点时位置滞后）
    const midTimer = window.setTimeout(measureAndSyncBounds, 160);
    const settleTimer = window.setTimeout(measureAndSyncBounds, 340);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', handleWindowResize);
      window.clearTimeout(midTimer);
      window.clearTimeout(settleTimer);
    };
  }, [
    measureAndSyncBounds,
    isVisible,
    sidebarIsOpen,
    sidebarMode,
    sidePanelTab,
    isOverlaySidePanel,
    isSlimSidePanel,
    isUltraNarrow,
  ]);

  // 同步原生子 Webview 显隐状态
  useEffect(() => {
    if (isVisible) {
      measureAndSyncBounds();
    }
    syncNativeVisibility(isVisible, isOverlayBlocking).catch(console.error);
  }, [
    isVisible,
    isOverlayBlocking,
    activeTab.id,
    activeTab.isHome,
    activeTab.hasWebview,
    measureAndSyncBounds,
    syncNativeVisibility,
  ]);

  const handleSelectTab = useCallback(
    (tabId: string) => {
      setActiveTab(tabId);
    },
    [setActiveTab]
  );

  const handleCloseTab = useCallback(
    (tabId: string) => {
      closeTab(tabId);
    },
    [closeTab]
  );

  const handleHoverTab = useCallback((tabId: string) => {
    setHoveredTabId(tabId);
  }, []);

  const handleAddressSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = addressValue.trim();
    if (!trimmed) return;
    addressInputRef.current?.blur();
    setIsAddressFocused(false);
    navigateActiveTab(trimmed).catch(console.error);
  };

  const handleOpenAddBookmark = () => {
    setEditingBookmark(null);
    setBookmarkModalOpen(true);
  };

  const handleOpenEditBookmark = (bm: BrowserBookmark) => {
    setEditingBookmark(bm);
    setBookmarkModalOpen(true);
  };

  const handleSaveBookmark = async (data: { title: string; url: string; iconUrl?: string }) => {
    if (editingBookmark) {
      await updateBookmark(editingBookmark.id, data);
    } else {
      await addBookmark(data.title, data.url, data.iconUrl);
    }
  };

  const handleOpenBrowserSettings = () => {
    openBrowserSettings('general');
  };

  const handleOverflowAction = (key: React.Key) => {
    const action = String(key);
    if (action === 'forward') {
      goForward();
    } else if (action === 'home') {
      goHomeTab(activeTab.id);
    } else if (action === 'pickElement') {
      toggleElementPicker();
    } else if (action === 'adblock') {
      setSidePanelTab('adblock');
    } else if (action === 'userscripts') {
      setSidePanelTab('userscripts');
    } else if (action === 'openExternal' && !activeTab.isHome && activeTab.url) {
      openExternalUrl(activeTab.url);
    } else if (action === 'settings') {
      handleOpenBrowserSettings();
    }
  };

  const isHttps = !activeTab.isHome && activeTab.url.startsWith('https://');
  const navBtnSize = isUltraNarrow ? 'size-7' : 'size-8';

  const newTabLabel = t('browser.newTab');
  const loadingLabel = t('browser.loading');
  const closeTabLabel = t('browser.closeTab');

  return (
    <div
      ref={pageRef}
      className="flex flex-col h-full w-full bg-background overflow-hidden select-none"
    >
      {/* 顶部标签页条：填满宽度时自动收缩，达到最小宽度后支持滚轮与触控板横向滑动 */}
      <div
        className={cn(
          'flex items-center gap-1 py-1.5 bg-background border-b border-border/50 shrink-0 min-w-0',
          isUltraNarrow ? 'px-2' : 'px-2.5'
        )}
      >
        <div className="relative flex min-w-0 flex-initial overflow-hidden">
          <div
            ref={tabStripRef}
            role="tablist"
            aria-label={t('nav.browser')}
            onMouseLeave={() => setHoveredTabId(null)}
            className="flex items-center gap-0.5 min-w-0 flex-initial overflow-x-auto no-scrollbar"
          >
            {tabs.map((tab, index) => {
              const isActive = tab.id === activeTab.id;
              const nextTab = tabs[index + 1];
              const isNextActive = nextTab?.id === activeTab.id;
              const hideDivider =
                isActive ||
                isNextActive ||
                hoveredTabId === tab.id ||
                (nextTab ? hoveredTabId === nextTab.id : false);

              return (
                <React.Fragment key={tab.id}>
                  <BrowserTabItem
                    tab={tab}
                    isActive={isActive}
                    animateEnter={!initialTabIds.has(tab.id)}
                    newTabLabel={newTabLabel}
                    loadingLabel={loadingLabel}
                    closeTabLabel={closeTabLabel}
                    onSelect={handleSelectTab}
                    onClose={handleCloseTab}
                    onHover={handleHoverTab}
                  />
                  {index < tabs.length - 1 && (
                    <span
                      aria-hidden="true"
                      className={cn(
                        'w-px h-3.5 rounded-full bg-border-strong/55 shrink-0 transition-opacity duration-150',
                        hideDivider ? 'opacity-0' : 'opacity-100'
                      )}
                    />
                  )}
                </React.Fragment>
              );
            })}
          </div>

          {/* 非合成遮罩边缘渐隐，避免新增标签时触发旧标签闪烁 */}
          <div
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute inset-y-0 left-0 w-5 bg-linear-to-r from-background to-transparent transition-opacity duration-150',
              tabScrollEdges.left ? 'opacity-100' : 'opacity-0'
            )}
          />
          <div
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute inset-y-0 right-0 w-5 bg-linear-to-l from-background to-transparent transition-opacity duration-150',
              tabScrollEdges.right ? 'opacity-100' : 'opacity-0'
            )}
          />
        </div>

        <button
          type="button"
          aria-label={newTabLabel}
          title={newTabLabel}
          onClick={() => createNewTab()}
          className="size-8 rounded-xl flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface transition-colors cursor-pointer shrink-0"
        >
          <Icon icon="lucide:plus" className="size-4" aria-hidden="true" />
        </button>
      </div>

      {/* 地址栏与自适应快捷功能区 */}
      <div
        role="toolbar"
        aria-label={t('nav.browser')}
        className={cn(
          'flex items-center bg-background border-b border-border/60 shrink-0 min-w-0',
          isUltraNarrow
            ? 'gap-1.5 px-2 py-1.5'
            : isCompactToolbar
              ? 'gap-1.5 px-2.5 py-2'
              : 'gap-2 px-3 py-2'
        )}
      >
        {/* 左侧导航键 */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            disabled={activeTab.isHome || !activeTab.canGoBack}
            onClick={goBack}
            aria-label={t('browser.back')}
            title={t('browser.back')}
            className={cn(
              navBtnSize,
              'rounded-xl flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer'
            )}
          >
            <Icon icon="lucide:arrow-left" className="size-4" aria-hidden="true" />
          </button>

          {!isNarrowToolbar && (
            <button
              type="button"
              disabled={activeTab.isHome || !activeTab.canGoForward}
              onClick={goForward}
              aria-label={t('browser.forward')}
              title={t('browser.forward')}
              className={cn(
                navBtnSize,
                'rounded-xl flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer'
              )}
            >
              <Icon icon="lucide:arrow-right" className="size-4" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            disabled={activeTab.isHome || !activeTab.hasWebview}
            onClick={reloadOrStop}
            aria-label={activeTab.isLoading ? t('browser.stop') : t('browser.reload')}
            title={activeTab.isLoading ? t('browser.stop') : t('browser.reload')}
            className={cn(
              navBtnSize,
              'rounded-xl flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer'
            )}
          >
            <Icon
              icon={activeTab.isLoading ? 'lucide:x' : 'lucide:rotate-cw'}
              className="size-3.5"
              aria-hidden="true"
            />
          </button>

          {!isNarrowToolbar && (
            <button
              type="button"
              onClick={() => goHomeTab(activeTab.id)}
              aria-label={t('browser.home')}
              title={t('browser.home')}
              className={cn(
                navBtnSize,
                'rounded-xl flex items-center justify-center transition-colors cursor-pointer',
                activeTab.isHome
                  ? 'bg-accent/15 text-accent'
                  : 'text-foreground-muted hover:text-foreground hover:bg-surface'
              )}
            >
              <Icon icon="lucide:house" className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* 中央地址输入框 */}
        <form
          onSubmit={handleAddressSubmit}
          className={cn(
            'flex-1 min-w-28 flex items-center rounded-full bg-surface border border-border/80 focus-within:border-accent focus-within:ring-1 focus-within:ring-accent transition-[border-color,box-shadow]',
            isUltraNarrow ? 'h-8 px-2.5 gap-1.5' : 'h-9 px-3 gap-2'
          )}
        >
          {!(isUltraNarrow && isAddressFocused) && (
            <Icon
              icon={activeTab.isHome ? 'lucide:search' : isHttps ? 'lucide:lock' : 'lucide:globe'}
              className={cn('size-3.5 shrink-0', isHttps ? 'text-accent' : 'text-foreground-muted')}
              aria-hidden="true"
            />
          )}
          <input
            ref={addressInputRef}
            type="text"
            value={displayedAddress}
            onFocus={(e) => {
              setAddressValue(activeTab.isHome ? '' : activeTab.url);
              setIsAddressFocused(true);
              e.currentTarget.select();
            }}
            onBlur={() => setIsAddressFocused(false)}
            onChange={(e) => setAddressValue(e.target.value)}
            placeholder={t('browser.addressPlaceholder')}
            aria-label={t('browser.addressPlaceholder')}
            className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm text-foreground placeholder:text-foreground-muted/70 outline-none select-text"
          />

          {!activeTab.isHome && activeTab.url && (
            <button
              type="button"
              onClick={() =>
                toggleBookmarkForUrl(activeTab.url, activeTab.title, activeTab.favicon)
              }
              aria-label={
                isCurrentBookmarked ? t('browser.removeBookmark') : t('browser.bookmarkThisPage')
              }
              title={
                isCurrentBookmarked ? t('browser.removeBookmark') : t('browser.bookmarkThisPage')
              }
              className={cn(
                'size-6 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0',
                isCurrentBookmarked
                  ? 'text-accent bg-accent/15'
                  : 'text-foreground-muted hover:text-foreground hover:bg-surface-hover'
              )}
            >
              <Icon icon="lucide:star" className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </form>

        {/* 右侧功能区：宽屏展开全部图标，窄屏收起至折叠菜单保障地址栏可见 */}
        {isCompactToolbar ? (
          <div className="flex items-center gap-1 shrink-0">
            {/* 元素拾取激活态始终保留显眼退出按钮 */}
            {activeTab.isPickerActive && (
              <button
                type="button"
                onClick={toggleElementPicker}
                aria-label={t('browser.stopElementPicker')}
                title={t('browser.stopElementPicker')}
                className={cn(
                  navBtnSize,
                  'rounded-xl flex items-center justify-center bg-danger text-white transition-colors cursor-pointer'
                )}
              >
                <Icon icon="lucide:crosshair" className="size-4" aria-hidden="true" />
              </button>
            )}

            <Dropdown isOpen={isMoreMenuOpen} onOpenChange={setIsMoreMenuOpen}>
              <Dropdown.Trigger
                aria-label={t('browser.moreActions')}
                className={cn(
                  navBtnSize,
                  'rounded-xl flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface transition-colors cursor-pointer',
                  isMoreMenuOpen && 'bg-surface text-foreground'
                )}
              >
                <Icon icon="lucide:ellipsis-vertical" className="size-4" aria-hidden="true" />
              </Dropdown.Trigger>

              <Dropdown.Popover placement="bottom end" className="min-w-48 rounded-2xl">
                <Dropdown.Menu onAction={handleOverflowAction}>
                  {isNarrowToolbar && (
                    <Dropdown.Item
                      id="forward"
                      isDisabled={activeTab.isHome || !activeTab.canGoForward}
                      className="rounded-lg px-2.5 py-1.5 min-h-0"
                    >
                      <div className="flex items-center gap-2.5 text-xs font-medium text-foreground">
                        <Icon icon="lucide:arrow-right" className="size-4" aria-hidden="true" />
                        <span>{t('browser.forward')}</span>
                      </div>
                    </Dropdown.Item>
                  )}

                  {isNarrowToolbar && (
                    <Dropdown.Item id="home" className="rounded-lg px-2.5 py-1.5 min-h-0">
                      <div
                        className={cn(
                          'flex items-center gap-2.5 text-xs font-medium',
                          activeTab.isHome ? 'text-accent' : 'text-foreground'
                        )}
                      >
                        <Icon icon="lucide:house" className="size-4" aria-hidden="true" />
                        <span>{t('browser.home')}</span>
                      </div>
                    </Dropdown.Item>
                  )}

                  <Dropdown.Item
                    id="pickElement"
                    isDisabled={activeTab.isHome || !activeTab.hasWebview}
                    className="rounded-lg px-2.5 py-1.5 min-h-0"
                  >
                    <div className="flex items-center justify-between gap-3 w-full text-xs font-medium text-foreground">
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          icon="lucide:crosshair"
                          className="size-4 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="truncate">{t('browser.panelHideRules')}</span>
                      </span>
                      {currentHostHideCount > 0 && (
                        <span className="text-[11px] text-foreground-muted tabular-nums">
                          {currentHostHideCount}
                        </span>
                      )}
                    </div>
                  </Dropdown.Item>

                  <Dropdown.Item id="adblock" className="rounded-lg px-2.5 py-1.5 min-h-0">
                    <div className="flex items-center justify-between gap-3 w-full text-xs font-medium text-foreground">
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          icon={
                            settings.adblockEnabled ? 'lucide:shield-check' : 'lucide:shield-off'
                          }
                          className={cn(
                            'size-4 shrink-0',
                            settings.adblockEnabled && 'text-accent'
                          )}
                          aria-hidden="true"
                        />
                        <span className="truncate">{t('browser.panelAdblock')}</span>
                      </span>
                      {activeTab.blockedCount > 0 && (
                        <span className="text-[11px] text-accent tabular-nums">
                          {activeTab.blockedCount}
                        </span>
                      )}
                    </div>
                  </Dropdown.Item>

                  <Dropdown.Item id="userscripts" className="rounded-lg px-2.5 py-1.5 min-h-0">
                    <div className="flex items-center justify-between gap-3 w-full text-xs font-medium text-foreground">
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon icon="lucide:code-2" className="size-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">{t('browser.panelUserscripts')}</span>
                      </span>
                      {activeUserscriptCount > 0 && (
                        <span className="text-[11px] text-foreground-muted tabular-nums">
                          {activeUserscriptCount}
                        </span>
                      )}
                    </div>
                  </Dropdown.Item>

                  {!activeTab.isHome && activeTab.url && (
                    <Dropdown.Item id="openExternal" className="rounded-lg px-2.5 py-1.5 min-h-0">
                      <div className="flex items-center gap-2.5 text-xs font-medium text-foreground">
                        <Icon icon="lucide:external-link" className="size-4" aria-hidden="true" />
                        <span>{t('browser.openExternal')}</span>
                      </div>
                    </Dropdown.Item>
                  )}

                  <Dropdown.Item id="settings" className="rounded-lg px-2.5 py-1.5 min-h-0">
                    <div className="flex items-center gap-2.5 text-xs font-medium text-foreground">
                      <Icon icon="lucide:settings" className="size-4" aria-hidden="true" />
                      <span>{t('browser.settingsModalTitle')}</span>
                    </div>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          </div>
        ) : (
          <div className="flex items-center gap-1 shrink-0">
            {/* 手动点选隐藏页面元素 */}
            <button
              type="button"
              disabled={activeTab.isHome || !activeTab.hasWebview}
              onClick={toggleElementPicker}
              aria-label={t('browser.pickElement')}
              title={t('browser.pickElement')}
              className={cn(
                'relative h-8 px-2 rounded-xl flex items-center gap-1 text-xs font-medium transition-colors cursor-pointer disabled:opacity-35 disabled:pointer-events-none',
                activeTab.isPickerActive
                  ? 'bg-danger text-white'
                  : 'text-foreground-muted hover:text-foreground hover:bg-surface'
              )}
            >
              <Icon icon="lucide:crosshair" className="size-4" aria-hidden="true" />
              {currentHostHideCount > 0 && !activeTab.isPickerActive && (
                <span className="text-[10px] tabular-nums">{currentHostHideCount}</span>
              )}
            </button>

            {/* 广告拦截状态与管理面板 */}
            <button
              type="button"
              onClick={() => setSidePanelTab('adblock')}
              aria-label={t('browser.panelAdblock')}
              title={t('browser.panelAdblock')}
              className={cn(
                'h-8 px-2 rounded-xl flex items-center gap-1 text-xs font-medium transition-colors cursor-pointer',
                sidePanelTab === 'adblock' || sidePanelTab === 'hideRules'
                  ? 'bg-accent/15 text-accent'
                  : 'text-foreground-muted hover:text-foreground hover:bg-surface'
              )}
            >
              <Icon
                icon={settings.adblockEnabled ? 'lucide:shield-check' : 'lucide:shield-off'}
                className={cn('size-4', settings.adblockEnabled && 'text-accent')}
                aria-hidden="true"
              />
              {activeTab.blockedCount > 0 && (
                <span className="text-[10px] tabular-nums">{activeTab.blockedCount}</span>
              )}
            </button>

            {/* 油猴脚本面板 */}
            <button
              type="button"
              onClick={() => setSidePanelTab('userscripts')}
              aria-label={t('browser.panelUserscripts')}
              title={t('browser.panelUserscripts')}
              className={cn(
                'h-8 px-2 rounded-xl flex items-center gap-1 text-xs font-medium transition-colors cursor-pointer',
                sidePanelTab === 'userscripts'
                  ? 'bg-accent/15 text-accent'
                  : 'text-foreground-muted hover:text-foreground hover:bg-surface'
              )}
            >
              <Icon icon="lucide:code-2" className="size-4" aria-hidden="true" />
              {activeUserscriptCount > 0 && (
                <span className="text-[10px] tabular-nums">{activeUserscriptCount}</span>
              )}
            </button>

            {/* 在外部系统浏览器中打开当前网页 */}
            {!activeTab.isHome && activeTab.url && (
              <button
                type="button"
                onClick={() => openExternalUrl(activeTab.url)}
                aria-label={t('browser.openExternal')}
                title={t('browser.openExternal')}
                className="size-8 rounded-xl flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface transition-colors cursor-pointer"
              >
                <Icon icon="lucide:external-link" className="size-4" aria-hidden="true" />
              </button>
            )}

            {/* 快捷进入浏览器设置 */}
            <button
              type="button"
              onClick={handleOpenBrowserSettings}
              aria-label={t('settings.tabBrowser')}
              title={t('settings.tabBrowser')}
              className="size-8 rounded-xl flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface transition-colors cursor-pointer"
            >
              <Icon icon="lucide:settings" className="size-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {/* 主体区域：左侧收藏主页 / 原生子 Webview 占位区 + 右侧可折叠功能面板 */}
      <div className="flex flex-1 min-h-0 overflow-hidden relative">
        <div ref={viewportRef} className="flex-1 min-w-0 h-full relative bg-background">
          {activeTab.isHome ? (
            <BrowserBookmarksHome
              bookmarks={bookmarks}
              folders={bookmarkFolders}
              onOpenBookmark={(url) => navigateActiveTab(url)}
              onAddBookmark={handleOpenAddBookmark}
              onEditBookmark={handleOpenEditBookmark}
              onDeleteBookmark={removeBookmark}
              onReorderRootItems={reorderRootItems}
              onCreateFolder={createFolderFromBookmarks}
              onMoveBookmarkToFolder={moveBookmarkToFolder}
              onRemoveBookmarkFromFolder={removeBookmarkFromFolder}
              onReorderFolderBookmarks={reorderFolderBookmarks}
              onRenameFolder={renameBookmarkFolder}
              onUngroupFolder={ungroupBookmarkFolder}
              onDeleteFolder={deleteBookmarkFolder}
            />
          ) : (
            isOverlayBlocking && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-foreground-muted bg-background/95">
                <Icon icon="lucide:compass" className="size-7 opacity-50" aria-hidden="true" />
                <span className="text-xs truncate max-w-md px-4">{activeTab.url}</span>
              </div>
            )
          )}
        </div>

        <BrowserSidePanel
          activeTab={activeTab}
          isOverlay={isOverlaySidePanel}
          isCompact={isSlimSidePanel}
          showTabSwitcher={isCompactToolbar}
          onOpenBrowserSettings={(tab) => openBrowserSettings(tab ?? 'general')}
          onAddBookmarkClick={handleOpenAddBookmark}
        />
      </div>

      <BookmarkModal
        isOpen={bookmarkModalOpen}
        bookmark={editingBookmark}
        defaultTitle={activeTab.isHome ? '' : activeTab.title}
        defaultUrl={activeTab.isHome ? '' : activeTab.url}
        onClose={() => setBookmarkModalOpen(false)}
        onSubmit={handleSaveBookmark}
      />

      <BrowserSettingsModal />
      <ExternalProtocolModal />
    </div>
  );
};
