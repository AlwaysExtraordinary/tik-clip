/**
 * @file SidebarTabsSetting.tsx
 * @description 侧边栏导航标签排序与显隐控制组件，支持拖拽手柄排序、键盘重排与开关控制显示
 */

import React, { useCallback, useId, useMemo } from 'react';
import { Icon } from '@iconify/react';
import { Surface, Switch } from '@heroui/react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@/stores/settingsStore';
import { useVerticalDragSort } from '@/hooks/useVerticalDragSort';
import { SidebarTabId } from '@/types/settings';
import {
  DEFAULT_SIDEBAR_TAB_ORDER,
  isSidebarTabAvailable,
  SIDEBAR_TAB_MAP,
} from '@/utils/constants';
import { cn } from '@/utils/cn';

export const SidebarTabsSetting: React.FC = () => {
  const { t } = useTranslation();
  const {
    sidebarTabOrder,
    hiddenSidebarTabs,
    setSidebarTabOrder,
    setSidebarTabVisible,
    resetSidebarTabs,
  } = useSettingsStore();
  const reorderHintId = useId();

  const availableTabs = useMemo(
    () => sidebarTabOrder.filter((id) => isSidebarTabAvailable(id)),
    [sidebarTabOrder]
  );

  const hiddenSet = useMemo(() => new Set(hiddenSidebarTabs), [hiddenSidebarTabs]);
  const visibleCount = availableTabs.filter((id) => !hiddenSet.has(id)).length;

  // 判断当前排序或显隐配置是否偏离默认状态
  const isModified = useMemo(
    () =>
      hiddenSidebarTabs.length > 0 ||
      sidebarTabOrder.some((id, index) => id !== DEFAULT_SIDEBAR_TAB_ORDER[index]),
    [hiddenSidebarTabs, sidebarTabOrder]
  );

  // 获取导航标签显示名称
  const getTabLabel = useCallback((tabId: SidebarTabId) => t(SIDEBAR_TAB_MAP[tabId].labelKey), [t]);

  // 格式化排序变更的无障碍播报文案
  const formatReorderedMessage = useCallback(
    (label: string, position: number, total: number) =>
      t('nav.reordered', { label, position, total }),
    [t]
  );

  // 格式化取消排序的无障碍播报文案
  const formatCancelledMessage = useCallback(
    (label: string) => t('nav.reorderCancelled', { label }),
    [t]
  );

  const {
    containerRef,
    announcement,
    registerItemRef,
    registerHandleRef,
    handleItemPointerDown,
    handleItemKeyDown,
    handleContainerClickCapture,
    handleContainerFocus,
  } = useVerticalDragSort<SidebarTabId, HTMLDivElement>({
    items: availableTabs,
    onReorder: setSidebarTabOrder,
    getItemLabel: getTabLabel,
    formatReorderedMessage,
    formatCancelledMessage,
  });

  return (
    <div>
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        {/* 标题与重置操作 */}
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <label className="text-sm font-medium text-foreground">{t('settings.sidebarTabs')}</label>
          {isModified && (
            <button
              type="button"
              onClick={resetSidebarTabs}
              className="-my-0.5 text-xs flex items-center gap-1 py-1 px-2 text-foreground-muted hover:text-foreground hover:bg-surface-hover rounded-full cursor-pointer transition-colors shrink-0"
            >
              <Icon icon="lucide:rotate-ccw" className="size-3.5" aria-hidden="true" />
              <span>{t('settings.resetDefault')}</span>
            </button>
          )}
        </div>

        {/* 可拖拽排序与显隐切换列表 */}
        <div className="p-2">
          <div
            ref={containerRef}
            role="list"
            aria-label={t('settings.sidebarTabs')}
            onClickCapture={handleContainerClickCapture}
            onFocus={handleContainerFocus}
            className="sidebar-tab-list relative flex flex-col gap-1.5"
          >
            {availableTabs.map((tabId) => {
              const tab = SIDEBAR_TAB_MAP[tabId];
              const label = t(tab.labelKey);
              const isVisible = !hiddenSet.has(tabId);
              const isLastVisible = isVisible && visibleCount <= 1;

              return (
                <div
                  key={tab.id}
                  ref={registerItemRef(tab.id)}
                  role="listitem"
                  data-sort-id={tab.id}
                  className={cn(
                    'grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 px-2.5 py-2 rounded-xl bg-background/70 border border-border/60 transition-colors',
                    !isVisible && 'opacity-55'
                  )}
                >
                  {/* 独立拖拽手柄 */}
                  <button
                    ref={registerHandleRef(tab.id)}
                    type="button"
                    aria-label={t('settings.dragToReorderTab', { label })}
                    aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                    aria-describedby={reorderHintId}
                    onPointerDown={(e) => handleItemPointerDown(tab.id, e)}
                    onKeyDown={(e) => handleItemKeyDown(tab.id, e)}
                    className="sidebar-tab-handle size-7 rounded-lg flex items-center justify-center text-foreground-muted transition-colors shrink-0"
                  >
                    <Icon icon="lucide:grip-vertical" className="size-4" aria-hidden="true" />
                  </button>

                  {/* 标签图标与名称 */}
                  <div className="flex items-center gap-2 min-w-0">
                    <Icon
                      icon={tab.icon}
                      className="size-4 text-foreground-muted shrink-0"
                      aria-hidden="true"
                    />
                    <span className="text-sm font-medium text-foreground truncate">{label}</span>
                  </div>

                  {/* 显示 / 隐藏开关 */}
                  <span
                    title={isLastVisible ? t('settings.sidebarTabsMinOneHint') : undefined}
                    className="flex items-center shrink-0"
                  >
                    <Switch
                      isSelected={isVisible}
                      isDisabled={isLastVisible}
                      onChange={(checked) => setSidebarTabVisible(tab.id, checked)}
                      aria-label={t('settings.toggleTabVisibility', { label })}
                      size="sm"
                    >
                      <Switch.Content>
                        <Switch.Control>
                          <Switch.Thumb />
                        </Switch.Control>
                      </Switch.Content>
                    </Switch>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </Surface>

      {/* 屏幕阅读器排序提示与状态播报区域 */}
      <span id={reorderHintId} className="sr-only">
        {t('nav.reorderHint')}
      </span>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
};
