import React, { useMemo, useState } from 'react';
import { NavLink, useMatch } from 'react-router-dom';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@/stores/settingsStore';
import { useSidebarStore } from '@/stores/sidebarStore';
import { useClipsFeedStore } from '@/stores/clipsFeedStore';
import { getVisibleSidebarTabs, SIDEBAR_TAB_MAP } from '@/utils/constants';
import { cn } from '@/utils/cn';
import brandIconLight from '@/assets/svg/tik-clip-text-dark.svg';
import brandIconDark from '@/assets/svg/tik-clip-text-white.svg';
import { isTauri } from '@/services/fileSystem';

export const Sidebar: React.FC = () => {
  const { t } = useTranslation();
  const isDesktop = isTauri();
  const isClipsPage = Boolean(useMatch('/clips'));
  const { setIsSettingsOpen, sidebarTabOrder, hiddenSidebarTabs } = useSettingsStore();
  const { isOpen, isMobile, closeSidebar } = useSidebarStore();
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
   * 点击片段标签页右侧刷新图标：清空已播放记录并重新洗牌播放
   * 仅由刷新按钮本身触发，点击标签页其他区域不会触发
   * @param e 鼠标点击事件
   */
  const handleRefreshClips = (e: React.MouseEvent<HTMLButtonElement>) => {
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
      inert={!isOpen}
      className={cn(
        'flex flex-col justify-between items-center select-none bg-background transition-[translate,width,opacity,padding,border-width,box-shadow] duration-300 ease-in-out',
        // 移动端样式：悬浮抽屉
        isMobile && [
          'fixed inset-y-0 left-0 z-70 w-44 py-6 px-3.5 border-r border-border/40 backdrop-blur-md',
          isDesktop ? 'pt-14' : '',
          isOpen ? 'translate-x-0 shadow-floating' : '-translate-x-full pointer-events-none',
        ],
        // 桌面端样式：常规 flex 侧边栏与折叠过渡
        !isMobile && [
          'relative h-full z-20 shrink-0',
          isOpen
            ? 'w-40 opacity-100 translate-x-0 py-4 px-3 border-r border-border/40'
            : 'w-0 opacity-0 -translate-x-full py-4 px-0 border-r-0 overflow-hidden pointer-events-none',
        ]
      )}
    >
      {/* 顶部区域：品牌图标 + 导航标签 */}
      <div className="flex flex-col items-center gap-3 w-full">
        <div className="w-full flex items-center justify-start pb-0.5">
          {/* 品牌图标 */}
          <div className="pl-2.5">
            <img src={brandIconLight} className="w-25 dark:hidden" alt="Tik Clip" />
            <img src={brandIconDark} className="w-25 hidden dark:block" alt="Tik Clip" />
          </div>
        </div>

        <nav aria-label={t('nav.navigation')} className="flex flex-col items-center gap-1.5 w-full">
          {visibleTabs.map((tabId) => {
            const tab = SIDEBAR_TAB_MAP[tabId];
            const clipsRefreshAction =
              tab.id === '/clips' && isClipsPage ? (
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
                to={tab.id}
                icon={tab.icon}
                activeIcon={tab.activeIcon}
                text={t(tab.labelKey)}
                onClick={handleNavClick}
                action={clipsRefreshAction}
              />
            );
          })}
        </nav>
      </div>

      {/* 底部操作按钮 */}
      <div className="flex justify-center gap-2 items-center w-full">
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
  action?: React.ReactNode;
  onClick?: () => void;
}

// 导航标签组件
const NavTab: React.FC<NavTabProps> = ({
  to,
  icon,
  activeIcon,
  iconClassName = 'size-5 shrink-0',
  className,
  text,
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
            'w-full py-2.5 px-3 rounded-xl flex items-center justify-start gap-2.5 text-sm bg-background transition-[color] duration-150',
            'group-hover:bg-surface active:bg-surface-hover',
            'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
            action && 'pr-9',
            isActive
              ? 'text-accent font-semibold'
              : 'text-foreground/75 font-medium group-hover:text-foreground',
            className
          )
        }
        {...props}
      >
        {({ isActive }) => {
          const currentIcon = isActive && activeIcon ? activeIcon : icon;
          return (
            <>
              {currentIcon && (
                <Icon icon={currentIcon} className={iconClassName} aria-hidden="true" />
              )}
              {text ? <span className="shrink-0 truncate">{text}</span> : children}
            </>
          );
        }}
      </NavLink>
      {action}
    </div>
  );
};
