import React, { useMemo, useState } from 'react';
import { NavLink, useMatch } from 'react-router-dom';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@/stores/settingsStore';
import { useSidebarStore } from '@/stores/sidebarStore';
import { useClipsFeedStore } from '@/stores/clipsFeedStore';
import { useVideosPageStore } from '@/stores/videosPageStore';
import { getVisibleSidebarTabs, SIDEBAR_TAB_MAP } from '@/utils/constants';
import { cn } from '@/utils/cn';
import { BrandLogo } from '@/components/general/BrandLogo';
import { isTauri } from '@/services/fileSystem';

export const Sidebar: React.FC = () => {
  const { t } = useTranslation();
  const isDesktop = isTauri();
  const isClipsPage = Boolean(useMatch('/clips'));
  const isVideoDetailPage = Boolean(useMatch('/videos/:videoId'));
  const activeVideoDetailId = useVideosPageStore((s) => s.activeVideoDetailId);
  const { setIsSettingsOpen, sidebarTabOrder, hiddenSidebarTabs } = useSettingsStore();
  const { isOpen, mode, closeSidebar } = useSidebarStore();
  const isMobile = mode === 'mobile';
  const isCompact = mode === 'compact';
  const requestReshuffle = useClipsFeedStore((s) => s.requestReshuffle);
  const [refreshSpinCount, setRefreshSpinCount] = useState(0);

  const visibleTabs = useMemo(
    () => getVisibleSidebarTabs(sidebarTabOrder, hiddenSidebarTabs),
    [sidebarTabOrder, hiddenSidebarTabs]
  );

  // 移动端点击导航后自动收起抽屉
  const handleNavClick = () => {
    if (isMobile) {
      closeSidebar();
    }
  };

  /**
   * 点击片段刷新操作：清空已播放记录并重新洗牌播放
   * 展开态由右侧刷新按钮触发，缩略态由当前激活的片段标签页点击触发
   * @param e 鼠标点击事件
   */
  const handleRefreshClips = (e: React.MouseEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    requestReshuffle();
    setRefreshSpinCount((count) => count + 1);
    if (isMobile) {
      closeSidebar();
    }
  };

  // 打开设置弹窗并在移动端收起抽屉
  const handleSettingsClick = () => {
    setIsSettingsOpen(true);
    if (isMobile) {
      closeSidebar();
    }
  };

  return (
    <aside
      id="app-sidebar"
      data-sidebar-pinned={!isMobile && isOpen ? 'true' : undefined}
      inert={!isOpen}
      className={cn(
        'flex flex-col justify-between items-center select-none bg-background transition-[translate,width,opacity,padding,border-width,box-shadow] duration-300 ease-in-out motion-reduce:transition-none',
        // 移动端样式：悬浮抽屉
        isMobile && [
          'fixed inset-y-0 left-0 z-70 w-44 py-6 px-3.5 border-r border-border/40 backdrop-blur-md',
          isDesktop ? 'pt-14' : '',
          isOpen ? 'translate-x-0 shadow-floating' : '-translate-x-full pointer-events-none',
        ],
        // 常规桌面端 / 缩略态样式：flex 侧边栏与折叠过渡
        !isMobile && [
          'relative h-full z-20 shrink-0 overflow-hidden',
          isOpen
            ? isCompact
              ? 'w-20 opacity-100 translate-x-0 py-4 px-1.5 border-r border-border/40'
              : 'w-40 opacity-100 translate-x-0 py-4 px-3 border-r border-border/40'
            : 'w-0 opacity-0 -translate-x-full py-4 px-0 border-r-0 pointer-events-none',
        ]
      )}
    >
      {/* 顶部区域：品牌图标 + 导航标签 */}
      <div className={cn('flex flex-col items-center w-full', isCompact ? 'gap-4' : 'gap-3')}>
        <div
          className={cn(
            'w-full flex items-center pb-0.5',
            isCompact ? 'justify-center' : 'justify-start'
          )}
        >
          {/* 品牌图标：缩略态省略文字仅展示纯图标 */}
          {isCompact ? (
            <BrandLogo variant="icon" className="size-8 shrink-0" />
          ) : (
            <div className="pl-2.5">
              <BrandLogo variant="horizontal" className="w-25 h-auto" />
            </div>
          )}
        </div>

        <nav
          aria-label={t('nav.navigation')}
          className={cn('flex flex-col items-center w-full', isCompact ? 'gap-2' : 'gap-1.5')}
        >
          {visibleTabs.map((tabId) => {
            const tab = SIDEBAR_TAB_MAP[tabId];
            const isActiveClipsTab = tab.id === '/clips' && isClipsPage;
            const useCompactHoverRefresh = isCompact && isActiveClipsTab;
            // 从其它页面切回视频库时，若存在保活中的播放视频则直接回到该视频详情页；已在播放页时点击则回到视频库列表
            const targetTo =
              tab.id === '/videos' && !isVideoDetailPage && activeVideoDetailId
                ? `/videos/${activeVideoDetailId}`
                : tab.id;

            const clipsRefreshAction =
              !isCompact && isActiveClipsTab ? (
                <button
                  type="button"
                  onClick={handleRefreshClips}
                  aria-label={t('clipsFeed.refreshAndReshuffle')}
                  title={t('clipsFeed.refreshAndReshuffle')}
                  className={cn(
                    'absolute right-1.5 top-1/2 -translate-y-1/2 z-10',
                    'inline-flex size-6 items-center justify-center rounded-md',
                    'text-accent/80 hover:text-accent hover:bg-accent/15 active:scale-90',
                    'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto',
                    'focus-visible:opacity-100 focus-visible:pointer-events-auto focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent',
                    'transition-[opacity,background-color,color,scale] duration-150 cursor-pointer'
                  )}
                >
                  <Icon
                    icon="lucide:refresh-cw"
                    className="size-3.5 transition-transform duration-300 ease-out"
                    style={{ transform: `rotate(${refreshSpinCount * 360}deg)` }}
                    aria-hidden="true"
                  />
                </button>
              ) : undefined;

            return (
              <NavTab
                key={tab.id}
                to={targetTo}
                icon={tab.icon}
                activeIcon={tab.activeIcon}
                text={t(tab.labelKey)}
                compact={isCompact}
                hoverRefresh={useCompactHoverRefresh}
                refreshSpinCount={refreshSpinCount}
                title={useCompactHoverRefresh ? t('clipsFeed.refreshAndReshuffle') : undefined}
                aria-label={
                  useCompactHoverRefresh
                    ? `${t(tab.labelKey)} - ${t('clipsFeed.refreshAndReshuffle')}`
                    : undefined
                }
                onClick={useCompactHoverRefresh ? handleRefreshClips : handleNavClick}
                action={clipsRefreshAction}
              />
            );
          })}
        </nav>
      </div>

      {/* 底部操作按钮 */}
      <div
        className={cn(
          'flex justify-center gap-2 items-center w-full',
          isCompact ? 'flex-col' : 'flex-row'
        )}
      >
        {/* Web 端无标题栏，保留底部收起侧边栏按钮 */}
        {!isDesktop && (
          <button
            type="button"
            onClick={closeSidebar}
            aria-label={t('nav.collapseSidebar')}
            aria-expanded={isOpen}
            aria-controls="app-sidebar"
            title={t('nav.collapseSidebar')}
            className="w-10 h-10 rounded-full flex items-center justify-center text-foreground-muted 
            hover:text-foreground bg-surface/60 hover:bg-surface-hover active:bg-surface-active transition-all 
            duration-150 shadow-subtle cursor-pointer"
          >
            <Icon icon="lucide:panel-left-close" className="w-5 h-5" aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          onClick={handleSettingsClick}
          aria-label={t('nav.settings')}
          title={t('nav.settings')}
          className="w-10 h-10 rounded-full flex items-center justify-center text-foreground-muted 
          hover:text-foreground bg-surface/60 hover:bg-surface-hover active:bg-surface-active transition-all 
          duration-150 shadow-subtle cursor-pointer"
        >
          <Icon icon="lucide:settings" className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
};

interface NavTabProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  to: string;
  icon?: string;
  activeIcon?: string;
  iconClassName?: string;
  className?: string;
  text?: string;
  compact?: boolean;
  hoverRefresh?: boolean;
  refreshSpinCount?: number;
  action?: React.ReactNode;
  onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
}

// 导航标签组件
const NavTab: React.FC<NavTabProps> = ({
  to,
  icon,
  activeIcon,
  iconClassName = 'size-5 shrink-0',
  className,
  text,
  compact = false,
  hoverRefresh = false,
  refreshSpinCount = 0,
  action,
  children,
  onClick,
  ...props
}) => {
  return (
    <div className="group relative w-full">
      <NavLink
        to={to}
        onClick={onClick}
        className={({ isActive }) =>
          cn(
            'group/tab w-full rounded-xl flex items-center transition-colors duration-150',
            'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
            compact
              ? 'flex-col justify-center gap-1 py-2 px-0.5 text-[10px] leading-tight'
              : 'justify-start gap-2.5 py-2.5 px-3 text-sm',
            !compact && action && 'pr-9',
            isActive
              ? 'bg-accent/15 text-accent font-semibold group-hover:bg-accent/20 active:bg-accent/25'
              : 'bg-transparent text-foreground/75 font-medium group-hover:bg-surface group-hover:text-foreground active:bg-surface-hover',
            className
          )
        }
        {...props}
      >
        {({ isActive }) => {
          const currentIcon = isActive && activeIcon ? activeIcon : icon;
          return (
            <>
              {currentIcon &&
                (hoverRefresh ? (
                  <span className="relative flex size-5 shrink-0 items-center justify-center">
                    <Icon
                      icon={currentIcon}
                      className={cn(
                        iconClassName,
                        'transition-[opacity,scale] duration-200 ease-out motion-reduce:transition-none',
                        'group-hover/tab:opacity-0 group-hover/tab:scale-75 group-focus-visible/tab:opacity-0 group-focus-visible/tab:scale-75'
                      )}
                      aria-hidden="true"
                    />
                    <span
                      className={cn(
                        'absolute inset-0 flex items-center justify-center',
                        'opacity-0 scale-75 transition-[opacity,scale] duration-200 ease-out motion-reduce:transition-none',
                        'group-hover/tab:opacity-100 group-hover/tab:scale-100 group-focus-visible/tab:opacity-100 group-focus-visible/tab:scale-100'
                      )}
                      aria-hidden="true"
                    >
                      <Icon
                        icon="lucide:refresh-cw"
                        className="size-5 transition-transform duration-300 ease-out motion-reduce:transition-none"
                        style={{ transform: `rotate(${refreshSpinCount * 360}deg)` }}
                        aria-hidden="true"
                      />
                    </span>
                  </span>
                ) : (
                  <Icon icon={currentIcon} className={iconClassName} aria-hidden="true" />
                ))}
              {text ? (
                <span className={cn('truncate', compact ? 'max-w-full text-center' : 'shrink-0')}>
                  {text}
                </span>
              ) : (
                children
              )}
            </>
          );
        }}
      </NavLink>
      {action}
    </div>
  );
};
