/**
 * @file BrowserSettingsModal.tsx
 * @description 独立的内置浏览器设置弹窗，与主应用 SettingsModal 保持一致的分栏导航与视觉风格
 */

import React, { useEffect, useState } from 'react';
import { Icon } from '@iconify/react';
import { Modal, Tabs, useOverlayState } from '@heroui/react';
import { useTranslation } from 'react-i18next';
import { useBrowserStore } from '@/stores/browserStore';
import { BrowserSettingsCategory } from '@/types/browser';
import { isTauri } from '@/services/fileSystem';
import { cn } from '@/utils/cn';
import { BrowserGeneralSettings } from './BrowserGeneralSettings';
import { BrowserAdblockSettings } from './BrowserAdblockSettings';
import { BrowserHideRulesSettings } from './BrowserHideRulesSettings';
import { BrowserUserscriptsSettings } from './BrowserUserscriptsSettings';

const MOBILE_QUERY = '(max-width: 639px)';

function getIsCompactViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia(MOBILE_QUERY).matches;
}

export const BrowserSettingsModal: React.FC = () => {
  const { t } = useTranslation();
  const {
    isBrowserSettingsOpen,
    browserSettingsTab,
    closeBrowserSettings,
    setBrowserSettingsTab,
  } = useBrowserStore();

  const [isCompact, setIsCompact] = useState<boolean>(getIsCompactViewport);
  const [mobileView, setMobileView] = useState<'menu' | 'detail'>('menu');

  const modalState = useOverlayState({
    isOpen: isBrowserSettingsOpen,
    onOpenChange: (open) => {
      if (!open) {
        closeBrowserSettings();
        setMobileView('menu');
      }
    },
  });

  useEffect(() => {
    const mediaQuery = window.matchMedia(MOBILE_QUERY);
    const handleChange = (event: MediaQueryListEvent) => {
      setIsCompact(event.matches);
    };
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  const inTauri = isTauri();

  const tabs: { id: BrowserSettingsCategory; label: string; icon: string }[] = [
    { id: 'general', label: t('browser.settingsTabGeneral'), icon: 'lucide:sliders-horizontal' },
    { id: 'adblock', label: t('browser.panelAdblock'), icon: 'lucide:shield-check' },
    { id: 'hideRules', label: t('browser.panelHideRules'), icon: 'lucide:crosshair' },
    { id: 'userscripts', label: t('browser.panelUserscripts'), icon: 'lucide:code-2' },
  ];

  const activeTabMeta = tabs.find((tab) => tab.id === browserSettingsTab) ?? tabs[0];

  const renderTabContent = (category: BrowserSettingsCategory) => {
    switch (category) {
      case 'general':
        return <BrowserGeneralSettings />;
      case 'adblock':
        return <BrowserAdblockSettings />;
      case 'hideRules':
        return <BrowserHideRulesSettings />;
      case 'userscripts':
        return <BrowserUserscriptsSettings />;
    }
  };

  const handleSelectMobileCategory = (category: BrowserSettingsCategory) => {
    setBrowserSettingsTab(category);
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
          <Modal.Dialog className="w-full h-full max-w-none max-h-full rounded-none border-0 shadow-none p-0 bg-surface text-foreground flex flex-col overflow-hidden sm:max-w-185 sm:h-[min(580px,100%)] sm:rounded-3xl sm:border sm:border-border sm:shadow-floating">
            {isCompact ? (
              <div className="flex flex-col flex-1 min-h-0">
                <div
                  className={cn(
                    'flex items-center justify-between gap-2 h-14 pr-4 border-b border-border/60 shrink-0',
                    mobileView === 'menu' ? 'pl-5' : 'pl-3'
                  )}
                >
                  {mobileView === 'menu' ? (
                    <Modal.Heading className="text-lg font-semibold text-foreground truncate">
                      {t('browser.settingsModalTitle')}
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
                    aria-label={t('browser.settingsModalTitle')}
                    className="scrollbar flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-3"
                  >
                    <div className="flex flex-col gap-1">
                      {tabs.map((tab) => (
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
                    {renderTabContent(browserSettingsTab)}
                  </div>
                )}
              </div>
            ) : (
              <Tabs
                orientation="vertical"
                selectedKey={browserSettingsTab}
                onSelectionChange={(key) => setBrowserSettingsTab(key as BrowserSettingsCategory)}
                aria-label={t('browser.settingsModalTitle')}
                className="flex flex-row flex-1 min-h-0 w-full gap-0"
              >
                {/* 左侧导航栏 */}
                <aside className="w-38 md:w-44 shrink-0 border-r border-border/70 bg-background/35 flex flex-col min-h-0">
                  <div className="px-4 pt-5 pb-3 shrink-0">
                    <Modal.Heading className="text-base font-semibold text-foreground">
                      {t('browser.settingsModalTitle')}
                    </Modal.Heading>
                  </div>

                  <div className="scrollbar flex-1 min-h-0 overflow-y-auto overscroll-contain px-2.5 pb-3">
                    <Tabs.ListContainer className="w-full bg-transparent rounded-none">
                      <Tabs.List className="w-full p-0 gap-1">
                        {tabs.map((tab) => (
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

                {/* 右侧设置内容区 */}
                <section className="flex-1 min-w-0 min-h-0 flex flex-col">
                  <div className="flex items-center justify-between gap-3 px-6 pt-5 pb-3 shrink-0">
                    <h3 className="text-base font-semibold text-foreground truncate">
                      {activeTabMeta.label}
                    </h3>
                    <Modal.CloseTrigger className="static shrink-0" />
                  </div>

                  <div className="scrollbar flex-1 min-h-0 overflow-y-auto overscroll-contain px-6 pb-6 pt-1">
                    {tabs.map((tab) => (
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
