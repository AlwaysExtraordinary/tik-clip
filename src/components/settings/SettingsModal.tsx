/**
 * @file SettingsModal.tsx
 * @description 设置弹窗主容器：宽屏 (>=sm) 采用统一高度的左右分栏布局，窄屏 (<sm) 采用全屏分层级导航
 */

import React, { useEffect, useState } from 'react';
import { Icon } from '@iconify/react';
import { Modal, Tabs, useOverlayState } from '@heroui/react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@/stores/settingsStore';
import { isTauri } from '@/services/fileSystem';
import { cn } from '@/utils/cn';
import { GeneralSettings } from './GeneralSettings';
import { ClipsSettings } from './ClipsSettings';
import { PlaybackSettings } from './PlaybackSettings';
import { CoverflowSettings } from './CoverflowSettings';
import { AboutSettings } from './AboutSettings';
import { SettingCategory, SettingTabItem } from './types';

const MOBILE_QUERY = '(max-width: 639px)';

// 读取当前窗口是否处于小于 sm 断点的紧凑视图
function getIsCompactViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia(MOBILE_QUERY).matches;
}

export const SettingsModal: React.FC = () => {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<SettingCategory>('general');
  const [isCompact, setIsCompact] = useState<boolean>(getIsCompactViewport);
  const [mobileView, setMobileView] = useState<'menu' | 'detail'>('menu');
  const { isSettingsOpen, setIsSettingsOpen } = useSettingsStore();

  const modalState = useOverlayState({
    isOpen: isSettingsOpen,
    onOpenChange: (open) => {
      setIsSettingsOpen(open);
      if (!open) {
        setMobileView('menu');
      }
    },
  });

  // 监听 sm 断点变化，在桌面分栏与移动全屏分层布局之间切换
  useEffect(() => {
    const mediaQuery = window.matchMedia(MOBILE_QUERY);
    const handleChange = (event: MediaQueryListEvent) => {
      setIsCompact(event.matches);
    };

    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  const settingTabs: SettingTabItem[] = [
    { id: 'general', label: t('settings.tabGeneral'), icon: 'lucide:settings' },
    { id: 'clips', label: t('settings.tabClips'), icon: 'lucide:zap' },
    { id: 'playback', label: t('settings.tabPlayback'), icon: 'lucide:square-play' },
    { id: 'coverflow', label: t('settings.tabCoverflow'), icon: 'lucide:gallery-horizontal-end' },
    { id: 'about', label: t('settings.tabAbout'), icon: 'lucide:info' },
  ];

  const activeTabMeta = settingTabs.find((tab) => tab.id === activeTab) ?? settingTabs[0];
  const inTauri = isTauri();

  // 根据当前分类渲染对应的设置子页面
  const renderTabContent = (category: SettingCategory) => {
    switch (category) {
      case 'general':
        return <GeneralSettings />;
      case 'clips':
        return <ClipsSettings />;
      case 'playback':
        return <PlaybackSettings />;
      case 'coverflow':
        return <CoverflowSettings />;
      case 'about':
        return <AboutSettings />;
    }
  };

  // 窄屏点击一级分类项进入二级详情页
  const handleSelectMobileCategory = (category: SettingCategory) => {
    setActiveTab(category);
    setMobileView('detail');
  };

  return (
    <Modal state={modalState}>
      <Modal.Backdrop variant="blur">
        <Modal.Container
          placement="center"
          scroll="inside"
          className={cn('w-full p-0 sm:w-full sm:p-6', inTauri && 'pt-8 sm:pt-12')}
        >
          <Modal.Dialog className="w-full h-full max-w-none max-h-full rounded-none border-0 shadow-none p-0 bg-surface text-foreground flex flex-col overflow-hidden sm:max-w-[740px] sm:h-[min(580px,100%)] sm:rounded-3xl sm:border sm:border-border sm:shadow-floating">
            {isCompact ? (
              /* 窄屏 (<sm)：全屏分层级视图，共用固定高度顶栏确保右上角关闭按钮位置完全一致 */
              <div className="flex flex-col flex-1 min-h-0">
                <div
                  className={cn(
                    'flex items-center justify-between gap-2 h-14 pr-4 border-b border-border/60 shrink-0',
                    mobileView === 'menu' ? 'pl-5' : 'pl-3'
                  )}
                >
                  {mobileView === 'menu' ? (
                    <Modal.Heading className="text-lg font-semibold text-foreground truncate">
                      {t('settings.title')}
                    </Modal.Heading>
                  ) : (
                    <div className="flex items-center gap-1.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => setMobileView('menu')}
                        aria-label={t('common.back')}
                        className="size-8 rounded-full flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface-hover active:bg-surface-active transition-colors cursor-pointer shrink-0"
                      >
                        <Icon icon="lucide:arrow-left" className="size-4.5" aria-hidden="true" />
                      </button>
                      <Modal.Heading className="text-base font-semibold text-foreground truncate">
                        {activeTabMeta.label}
                      </Modal.Heading>
                    </div>
                  )}
                  <Modal.CloseTrigger className="static shrink-0" />
                </div>

                {mobileView === 'menu' ? (
                  <nav
                    aria-label={t('settings.title')}
                    className="scrollbar flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-3"
                  >
                    <div className="flex flex-col gap-1">
                      {settingTabs.map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => handleSelectMobileCategory(tab.id)}
                          className="w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl text-left text-foreground hover:bg-surface-hover active:bg-surface-active transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <Icon
                              icon={tab.icon}
                              className="size-4.5 text-foreground-muted shrink-0"
                              aria-hidden="true"
                            />
                            <span className="text-sm font-medium truncate">{tab.label}</span>
                          </div>
                          <Icon
                            icon="lucide:chevron-right"
                            className="size-4 text-foreground-muted/70 shrink-0"
                            aria-hidden="true"
                          />
                        </button>
                      ))}
                    </div>
                  </nav>
                ) : (
                  <div className="scrollbar flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4">
                    {renderTabContent(activeTab)}
                  </div>
                )}
              </div>
            ) : (
              /* 宽屏 (>=sm)：左侧分类导航 + 右侧统一高度可滚动内容区 */
              <Tabs
                orientation="vertical"
                selectedKey={activeTab}
                onSelectionChange={(key) => setActiveTab(key as SettingCategory)}
                aria-label={t('settings.title')}
                className="flex flex-row flex-1 min-h-0 w-full gap-0"
              >
                {/* 左侧导航栏 */}
                <aside className="w-38 md:w-44 shrink-0 border-r border-border/70 bg-background/35 flex flex-col min-h-0">
                  <div className="px-4 pt-5 pb-3 shrink-0">
                    <Modal.Heading className="text-base font-semibold text-foreground">
                      {t('settings.title')}
                    </Modal.Heading>
                  </div>

                  <div className="scrollbar flex-1 min-h-0 overflow-y-auto overscroll-contain px-2.5 pb-3">
                    <Tabs.ListContainer className="w-full bg-transparent rounded-none">
                      <Tabs.List className="w-full p-0 gap-1">
                        {settingTabs.map((tab) => (
                          <Tabs.Tab
                            key={tab.id}
                            id={tab.id}
                            className="h-9 px-3 rounded-xl justify-start gap-2.5 text-sm font-medium text-foreground-muted data-[selected=true]:text-foreground hover:bg-surface-hover/70 hover:opacity-100"
                          >
                            <Icon icon={tab.icon} className="size-4 shrink-0" aria-hidden="true" />
                            <span className="truncate">{tab.label}</span>
                            <Tabs.Indicator className="rounded-xl bg-surface-active shadow-none" />
                          </Tabs.Tab>
                        ))}
                      </Tabs.List>
                    </Tabs.ListContainer>
                  </div>
                </aside>

                {/* 右侧设置内容区：滚动容器紧贴弹窗右侧边缘 */}
                <section className="flex-1 min-w-0 min-h-0 flex flex-col">
                  <div className="flex items-center justify-between gap-3 px-6 pt-5 pb-3 shrink-0">
                    <h3 className="text-base font-semibold text-foreground truncate">
                      {activeTabMeta.label}
                    </h3>
                    <Modal.CloseTrigger className="static shrink-0" />
                  </div>

                  <div className="scrollbar flex-1 min-h-0 overflow-y-auto overscroll-contain px-6 pb-6 pt-1">
                    {settingTabs.map((tab) => (
                      <Tabs.Panel key={tab.id} id={tab.id} className="p-0 m-0 ms-0 outline-none">
                        {renderTabContent(tab.id)}
                      </Tabs.Panel>
                    ))}
                  </div>
                </section>
              </Tabs>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
};
