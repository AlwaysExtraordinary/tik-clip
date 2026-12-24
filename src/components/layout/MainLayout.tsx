import React, { useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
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
import { CoverflowPage } from '@/pages/CoverflowPage';
import { ClipsPage } from '@/pages/ClipsPage';
import { isTauri } from '@/services/fileSystem/index';
import { getVisibleSidebarTabs } from '@/utils/constants';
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
  const [hasVisitedClips, setHasVisitedClips] = useState(isClips);
  const [hasVisitedCoverflow, setHasVisitedCoverflow] = useState(isCoverflow);

  // 当前所处顶层导航页被隐藏时，自动跳转至首个可见标签页
  useEffect(() => {
    const pathname = location.pathname as SidebarTabId;
    if (hiddenSidebarTabs.includes(pathname)) {
      const visibleTabs = getVisibleSidebarTabs(sidebarTabOrder, hiddenSidebarTabs);
      navigate(visibleTabs[0], { replace: true });
    }
  }, [hiddenSidebarTabs, location.pathname, navigate, sidebarTabOrder]);

  // 首次访问片段流或 Coverflow 时激活挂载，之后常驻保活（切走暂停并释放非当前预载）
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

  // 监听视口断点变化，同步侧边栏三态（完整 / 缩略 / 移动端抽屉）
  useEffect(() => {
    const compactMedia = window.matchMedia(`(min-width: ${SIDEBAR_COMPACT_BREAKPOINT}px)`);
    const expandedMedia = window.matchMedia(`(min-width: ${SIDEBAR_EXPANDED_BREAKPOINT}px)`);

    const handleViewportChange = () => {
      setMode(getSidebarModeFromViewport());
    };

    handleViewportChange();
    compactMedia.addEventListener('change', handleViewportChange);
    expandedMedia.addEventListener('change', handleViewportChange);
    return () => {
      compactMedia.removeEventListener('change', handleViewportChange);
      expandedMedia.removeEventListener('change', handleViewportChange);
    };
  }, [setMode]);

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

          {/* 其它常规页面通过 Outlet 渲染 */}
          <div
            className={clsx(
              'w-full h-full flex flex-col',
              isCoverflow || isClips ? 'hidden' : 'block'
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
