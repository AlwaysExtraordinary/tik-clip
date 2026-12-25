import React, { useEffect, useState } from 'react';
import { matchPath, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { clsx } from 'clsx';
import { Sidebar } from '@/components/layout/Sidebar';
import { TitleBar } from '@/components/layout/TitleBar';
import { SettingsModal } from '@/components/settings/SettingsModal';
import { UpdateModal } from '@/components/updater/UpdateModal';
import {
  getSidebarModeFromViewport,
  SIDEBAR_COMPACT_BREAKPOINT,
  SIDEBAR_EXPANDED_BREAKPOINT,
  useSidebarStore,
} from '@/stores/sidebarStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useVideosPageStore } from '@/stores/videosPageStore';
import { CoverflowPage } from '@/pages/CoverflowPage';
import { ClipsPage } from '@/pages/ClipsPage';
import { VideoDetailPage } from '@/pages/VideoDetailPage';
import { BrowserPage } from '@/pages/BrowserPage';
import { isTauri } from '@/services/fileSystem/index';
import { getVisibleSidebarTabs, isSidebarTabAvailable } from '@/utils/constants';
import { SidebarTabId } from '@/types/settings';
import { cn } from '@/utils/cn';

export const MainLayout: React.FC = () => {
  const { t } = useTranslation();
  const isDesktop = isTauri();
  const { isOpen, mode, openSidebar, closeSidebar, setMode } = useSidebarStore();
  const isMobile = mode === 'mobile';
  const sidebarTabOrder = useSettingsStore((state) => state.sidebarTabOrder);
  const hiddenSidebarTabs = useSettingsStore((state) => state.hiddenSidebarTabs);
  const location = useLocation();
  const navigate = useNavigate();

  const isClips = location.pathname === '/clips';
  const isCoverflow = location.pathname === '/coverflow';
  const isBrowser = isDesktop && location.pathname === '/browser';
  const isVideosList = location.pathname === '/videos';
  const videoDetailMatch = matchPath('/videos/:videoId', location.pathname);
  const routeVideoId = videoDetailMatch?.params.videoId ?? null;
  const isVideoDetail = Boolean(routeVideoId);
  const [hasVisitedClips, setHasVisitedClips] = useState(isClips);
  const [hasVisitedCoverflow, setHasVisitedCoverflow] = useState(isCoverflow);
  const [hasVisitedBrowser, setHasVisitedBrowser] = useState(isBrowser);

  const activeVideoDetailId = useVideosPageStore((state) => state.activeVideoDetailId);
  const setActiveVideoDetailId = useVideosPageStore((state) => state.setActiveVideoDetailId);

  // 当前挂载或保活的视频详情 ID：路由命中播放页时同步挂载，显式回到视频库列表时立即卸载，切去其它页时保活
  const keptAliveVideoId = routeVideoId ?? (isVideosList ? null : activeVideoDetailId);

  // 同步视频详情保活状态至 Store（回到视频库列表页时自动清空）
  useEffect(() => {
    if (routeVideoId) {
      setActiveVideoDetailId(routeVideoId);
    } else if (isVideosList) {
      setActiveVideoDetailId(null);
    }
  }, [routeVideoId, isVideosList, setActiveVideoDetailId]);

  // 当前所处顶层导航页被隐藏或在当前平台不可用时，自动跳转至首个可见标签页
  useEffect(() => {
    const pathname = location.pathname as SidebarTabId;
    const isTopLevelTab =
      pathname === '/clips' ||
      pathname === '/videos' ||
      pathname === '/coverflow' ||
      pathname === '/browser';
    if (
      isTopLevelTab &&
      (hiddenSidebarTabs.includes(pathname) || !isSidebarTabAvailable(pathname))
    ) {
      const visibleTabs = getVisibleSidebarTabs(sidebarTabOrder, hiddenSidebarTabs);
      navigate(visibleTabs[0], { replace: true });
    }
  }, [hiddenSidebarTabs, location.pathname, navigate, sidebarTabOrder]);

  // 首次访问片段流、Coverflow 或浏览器时激活挂载，之后常驻保活
  useEffect(() => {
    if (isClips && !hasVisitedClips) {
      setHasVisitedClips(true);
    }
  }, [isClips, hasVisitedClips]);

  useEffect(() => {
    if (isCoverflow && !hasVisitedCoverflow) {
      setHasVisitedCoverflow(true);
    }
  }, [isCoverflow, hasVisitedCoverflow]);

  useEffect(() => {
    if (isBrowser && !hasVisitedBrowser) {
      setHasVisitedBrowser(true);
    }
  }, [isBrowser, hasVisitedBrowser]);

  // 监听视口断点变化，同步侧边栏三态（完整 / 缩略 / 移动端抽屉）
  useEffect(() => {
    const compactMedia = window.matchMedia(`(min-width: ${SIDEBAR_COMPACT_BREAKPOINT}px)`);
    const expandedMedia = window.matchMedia(`(min-width: ${SIDEBAR_EXPANDED_BREAKPOINT}px)`);

    // 桌面端最小窗口为 390×600，Windows 最小化时会产生 0×0 或 160×28 等瞬态尺寸，需忽略以保持原有布局与状态
    const isWindowMinimizedViewport = () =>
      document.hidden ||
      window.innerWidth === 0 ||
      window.innerHeight === 0 ||
      (isDesktop && (window.innerWidth < 300 || window.innerHeight < 300));

    const handleViewportChange = () => {
      if (isWindowMinimizedViewport()) return;
      setMode(getSidebarModeFromViewport());
    };

    handleViewportChange();
    compactMedia.addEventListener('change', handleViewportChange);
    expandedMedia.addEventListener('change', handleViewportChange);
    document.addEventListener('visibilitychange', handleViewportChange);
    return () => {
      compactMedia.removeEventListener('change', handleViewportChange);
      expandedMedia.removeEventListener('change', handleViewportChange);
      document.removeEventListener('visibilitychange', handleViewportChange);
    };
  }, [isDesktop, setMode]);

  // 移动端抽屉展开时支持按 Escape 键收起
  useEffect(() => {
    if (!isMobile || !isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeSidebar();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMobile, isOpen, closeSidebar]);

  return (
    <div className="flex flex-col h-screen w-screen bg-background overflow-hidden font-sans relative">
      {/* 桌面端自定义沉浸式标题栏 */}
      <TitleBar />

      <div className="flex flex-1 overflow-hidden relative z-0">
        {/* 移动端侧边栏遮罩 */}
        {isMobile && (
          <div
            onClick={closeSidebar}
            aria-hidden="true"
            className={`fixed inset-0 z-60 bg-black/40 backdrop-blur-xs transition-opacity duration-300 ${
              isOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
            }`}
          />
        )}

        {/* 侧边栏 */}
        <Sidebar />

        {/* 非桌面端（无 TitleBar）且侧边栏收起时，在左下角保留展开按钮兜底 */}
        {!isDesktop && (
          <button
            type="button"
            inert={isOpen}
            onClick={openSidebar}
            aria-label={t('nav.toggleSidebar')}
            aria-expanded={isOpen}
            aria-controls="app-sidebar"
            title={t('nav.expandSidebar')}
            className={cn(
              `fixed bottom-2.5 left-3 z-30 size-7 pointer-coarse:size-11 rounded-lg hover:bg-surface-hover active:bg-surface-active
               text-foreground-muted hover:text-foreground backdrop-blur-md flex items-center 
               justify-center active:scale-95 transition-all duration-300 cursor-pointer`,
              !isOpen
                ? 'opacity-100 scale-100 pointer-events-auto'
                : 'opacity-0 scale-75 pointer-events-none'
            )}
          >
            <Icon icon="lucide:panel-left-open" className="size-4.5" aria-hidden="true" />
          </button>
        )}

        {/* 主内容区域 */}
        <main id="app-main" className="flex-1 h-full overflow-hidden relative flex flex-col">
          {/* 片段流轻量保活容器：切走时暂停播放并释放相邻预载，仅保留当前帧缓冲，切回即刻出画 */}
          {hasVisitedClips && !hiddenSidebarTabs.includes('/clips') && (
            <div
              aria-hidden={!isClips}
              inert={!isClips}
              className={clsx(
                'absolute inset-0 w-full h-full flex flex-col',
                isClips ? 'z-10 visible opacity-100' : 'z-0 invisible opacity-0 pointer-events-none'
              )}
            >
              <ClipsPage isVisible={isClips} />
            </div>
          )}

          {/* Coverflow 独立持久化缓存容器，切换页面时不销毁 WebGL 场景与纹理 */}
          {hasVisitedCoverflow && (
            <div
              className={clsx(
                'absolute inset-0 w-full h-full',
                isCoverflow
                  ? 'z-10 visible opacity-100'
                  : 'z-0 invisible opacity-0 pointer-events-none'
              )}
            >
              <CoverflowPage isVisible={isCoverflow} />
            </div>
          )}

          {/* 视频详情播放页轻量保活容器：切换其它导航页时暂停并保留播放现场，切回即刻续播 */}
          {keptAliveVideoId && (
            <div
              aria-hidden={!isVideoDetail}
              inert={!isVideoDetail}
              className={clsx(
                'absolute inset-0 w-full h-full flex flex-col',
                isVideoDetail
                  ? 'visible opacity-100'
                  : 'z-0 invisible opacity-0 pointer-events-none'
              )}
            >
              <VideoDetailPage
                key={keptAliveVideoId}
                videoId={keptAliveVideoId}
                isVisible={isVideoDetail}
              />
            </div>
          )}

          {/* 桌面端内置浏览器保活容器：切走时隐藏原生子 Webview 保留浏览现场 */}
          {isDesktop && hasVisitedBrowser && !hiddenSidebarTabs.includes('/browser') && (
            <div
              aria-hidden={!isBrowser}
              inert={!isBrowser}
              className={clsx(
                'absolute inset-0 w-full h-full flex flex-col',
                isBrowser
                  ? 'z-10 visible opacity-100'
                  : 'z-0 invisible opacity-0 pointer-events-none'
              )}
            >
              <BrowserPage isVisible={isBrowser} />
            </div>
          )}

          {/* 其它常规页面通过 Outlet 渲染 */}
          <div
            className={clsx(
              'w-full h-full flex flex-col',
              isCoverflow || isClips || isVideoDetail || isBrowser ? 'hidden' : 'block'
            )}
          >
            <Outlet />
          </div>
        </main>
      </div>

      <SettingsModal />
      {isDesktop && <UpdateModal />}
    </div>
  );
};
