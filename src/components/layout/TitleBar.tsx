import React, { useEffect, useState, useMemo } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { isTauri } from '@/services/fileSystem/index';
import { useSidebarStore } from '@/stores/sidebarStore';
import { useDesktopFullscreen } from '@/hooks/useFullscreen';
import { cn } from '@/utils/cn';
import { throttle } from '@/utils/common';

/**
 * 桌面端自定义标题栏组件
 * 兼容 macOS 原生红绿灯与 Windows 自定义窗口控制按钮，保证窗口背景色统一沉浸
 */
export const TitleBar: React.FC = () => {
  const { t } = useTranslation();
  const { isOpen, toggleSidebar } = useSidebarStore();
  const isDesktopFullscreen = useDesktopFullscreen();
  const [isMac, setIsMac] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);

  // 切换最大化 / 还原窗口（增加 300ms 前置节流避免双击事件重复触发）
  const throttledToggleMaximize = useMemo(
    () =>
      throttle(
        async () => {
          if (!isTauri()) return;
          try {
            const appWindow = getCurrentWindow();
            await appWindow.toggleMaximize();
          } catch (err) {
            console.error('Failed to toggle maximize window:', err);
          }
        },
        300,
        { leading: true, trailing: false }
      ),
    []
  );

  // 组件卸载时清理节流定时器
  useEffect(() => {
    return () => {
      throttledToggleMaximize.cancel();
    };
  }, [throttledToggleMaximize]);

  useEffect(() => {
    if (!isTauri()) return;

    // 判断是否为 macOS 平台
    setIsMac(navigator.userAgent.toLowerCase().includes('mac'));

    const appWindow = getCurrentWindow();

    //检查当前窗口是否最大化
    const checkMaximized = async () => {
      try {
        const maximized = await appWindow.isMaximized();
        setIsMaximized(maximized);
      } catch (err) {
        console.error('Failed to check window maximized state:', err);
      }
    };

    checkMaximized();

    // 监听窗口大小变动更新最大化状态
    const unlistenResize = appWindow.onResized(() => {
      checkMaximized();
    });

    return () => {
      unlistenResize.then((unlisten) => unlisten());
    };
  }, []);

  // 非 Tauri 桌面环境不渲染标题栏
  if (!isTauri()) {
    return null;
  }

  const appWindow = getCurrentWindow();

  // 鼠标按下：区分单击拖拽窗口与双击切换最大化
  const handleMouseDown = (e: React.MouseEvent) => {
    e.stopPropagation();
    // 仅响应鼠标左键点击，且排除点击到按钮的情况
    if (e.button === 0 && (e.target as HTMLElement).closest('button') === null) {
      if (e.detail === 2) {
        handleToggleMaximize(e);
      } else {
        appWindow.startDragging();
      }
    }
  };

  // 切换侧边栏展开与收起
  const handleToggleSidebar = (e: React.MouseEvent) => {
    e.stopPropagation();
    toggleSidebar();
  };

  // 最小化窗口
  const handleMinimize = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await appWindow.minimize();
    } catch (err) {
      console.error('Failed to minimize window:', err);
    }
  };

  // 最大化切换事件分发
  const handleToggleMaximize = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    throttledToggleMaximize();
  };

  // 关闭窗口
  const handleClose = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await appWindow.close();
    } catch (err) {
      console.error('Failed to close window:', err);
    }
  };

  const sidebarToggleLabel = isOpen ? t('nav.collapseSidebar') : t('nav.expandSidebar');

  return (
    <header
      data-react-aria-top-layer="true"
      onMouseDown={handleMouseDown}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('button') === null) {
          handleToggleMaximize(e);
        }
      }}
      className={cn(
        'h-8 w-full select-none flex items-center justify-between bg-background text-foreground shrink-0 z-999 relative border-b border-border/20 cursor-default',
        isDesktopFullscreen && 'hidden'
      )}
    >
      {/* 中间主要拖拽与标题栏区域 */}
      <div className="flex-1 h-full flex items-center justify-center text-xs text-foreground-muted cursor-default relative">
        {/* macOS 预留左侧红绿灯区域 */}
        {isMac ? <div className="w-20 h-full shrink-0 absolute left-0" /> : null}

        {/* 右侧控制按钮组（侧边栏开关 + Windows 窗口控制按钮） */}
        <div
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className="flex items-center h-full shrink-0 z-10 absolute right-0"
        >
          <button
            type="button"
            onClick={handleToggleSidebar}
            aria-label={t('nav.toggleSidebar')}
            aria-expanded={isOpen}
            aria-controls="app-sidebar"
            title={sidebarToggleLabel}
            className="h-full px-3.5 inline-flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface-hover active:bg-surface-active transition-colors cursor-pointer"
          >
            <Icon
              icon={isOpen ? 'lucide:panel-left-close' : 'lucide:panel-left-open'}
              className="size-3.5"
              aria-hidden="true"
            />
          </button>

          {!isMac && (
            <>
              <div className="w-px h-3.5 bg-border/60 shrink-0" aria-hidden="true" />

              <button
                type="button"
                onClick={handleMinimize}
                aria-label="Minimize"
                title="Minimize"
                className="h-full px-3.5 inline-flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface-hover active:bg-surface-active transition-colors cursor-pointer"
              >
                <Icon icon="lucide:minus" className="size-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={handleToggleMaximize}
                aria-label={isMaximized ? 'Restore' : 'Maximize'}
                title={isMaximized ? 'Restore' : 'Maximize'}
                className="h-full px-3.5 inline-flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface-hover active:bg-surface-active transition-colors cursor-pointer"
              >
                <Icon
                  icon={isMaximized ? 'lucide:copy' : 'lucide:square'}
                  className="size-3.5"
                  aria-hidden="true"
                />
              </button>

              <button
                type="button"
                onClick={handleClose}
                aria-label="Close"
                title="Close"
                className="h-full px-3.5 inline-flex items-center justify-center text-foreground-muted hover:text-white hover:bg-danger active:bg-danger-hover transition-colors cursor-pointer"
              >
                <Icon icon="lucide:x" className="size-3.5" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>
    </header>
  );
};
