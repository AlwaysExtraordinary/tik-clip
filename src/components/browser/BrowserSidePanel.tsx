import React, { useMemo, useState } from 'react';
import { Button, Input, Switch } from '@heroui/react';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { useBrowserStore } from '@/stores/browserStore';
import { BrowserSettingsCategory, BrowserSidePanelTab, BrowserTab } from '@/types/browser';
import { extractHostname } from '@/services/browser/nativeBrowser';
import { SiteFavicon } from './SiteFavicon';
import { cn } from '@/utils/cn';

interface BrowserSidePanelProps {
  activeTab: BrowserTab;
  onOpenBrowserSettings: (tab?: BrowserSettingsCategory) => void;
  onAddBookmarkClick: () => void;
  /** 窄窗口下以铺满覆盖模式展示，避免挤压网页视图 */
  isOverlay?: boolean;
  /** 中等宽度下适当收窄面板宽度 */
  isCompact?: boolean;
  /** 是否在顶部显示多功能切换图标（宽屏下工具栏已展开时不重复显示） */
  showTabSwitcher?: boolean;
}

/**
 * 浏览器右侧可折叠管理侧栏：带连续展开/收起过渡动效，常规宽度下平滑收缩左侧视图，窄窗口下切换为全宽滑入层
 */
export const BrowserSidePanel: React.FC<BrowserSidePanelProps> = ({
  activeTab,
  onOpenBrowserSettings,
  onAddBookmarkClick,
  isOverlay = false,
  isCompact = false,
  showTabSwitcher = false,
}) => {
  const { t } = useTranslation();
  const {
    sidePanelTab,
    setSidePanelTab,
    settings,
    adblockStats,
    hideRules,
    userscripts,
    bookmarks,
    updateSettings,
    toggleElementPicker,
    addHideRule,
    toggleHideRule,
    removeHideRule,
    toggleUserscript,
    triggerUserscriptMenu,
    navigateActiveTab,
    removeBookmark,
  } = useBrowserStore();

  const [manualSelector, setManualSelector] = useState('');
  const [showAllDomains, setShowAllDomains] = useState(false);
  // 记住最近一次打开的面板页签，保证关闭滑出动画期间内容稳定不闪空
  const [renderedTab, setRenderedTab] = useState<BrowserSidePanelTab>(sidePanelTab ?? 'adblock');
  if (sidePanelTab && sidePanelTab !== renderedTab) {
    setRenderedTab(sidePanelTab);
  }

  const isOpen = sidePanelTab !== null;
  const activePanelTab = sidePanelTab ?? renderedTab;

  const currentHost = useMemo(
    () => (activeTab.isHome ? '' : extractHostname(activeTab.url)),
    [activeTab.isHome, activeTab.url]
  );

  const displayedHideRules = useMemo(() => {
    if (showAllDomains || !currentHost) return hideRules;
    return hideRules.filter(
      (r) => r.host === '*' || currentHost === r.host || currentHost.endsWith(`.${r.host}`)
    );
  }, [hideRules, currentHost, showAllDomains]);

  const panelTabs: { id: BrowserSidePanelTab; icon: string; label: string }[] = [
    { id: 'hideRules', icon: 'lucide:crosshair', label: t('browser.panelHideRules') },
    { id: 'adblock', icon: 'lucide:shield', label: t('browser.panelAdblock') },
    { id: 'userscripts', icon: 'lucide:code-2', label: t('browser.panelUserscripts') },
    { id: 'bookmarks', icon: 'lucide:star', label: t('browser.panelBookmarks') },
  ];

  const activePanelMeta = panelTabs.find((item) => item.id === activePanelTab) ?? panelTabs[0];

  const handleAddManualSelector = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualSelector.trim()) return;
    await addHideRule(currentHost || '*', manualSelector.trim());
    setManualSelector('');
  };

  return (
    <aside
      aria-hidden={!isOpen}
      inert={!isOpen}
      className={cn(
        'h-full bg-surface flex flex-col min-h-0 overflow-hidden motion-reduce:transition-none',
        isOverlay
          ? [
              'absolute inset-0 z-20 w-full transition-[transform,opacity] duration-250 ease-out',
              isOpen
                ? 'translate-x-0 opacity-100'
                : 'translate-x-full opacity-0 pointer-events-none',
            ]
          : [
              'shrink-0 transition-[width,opacity,border-color] duration-280 ease-out',
              isOpen
                ? [isCompact ? 'w-64' : 'w-78', 'opacity-100 border-l border-border/70']
                : 'w-0 opacity-0 border-l-0 pointer-events-none',
            ]
      )}
    >
      <div
        className={cn(
          'flex flex-col h-full min-h-0 transition-transform duration-280 ease-out motion-reduce:transition-none',
          isOverlay ? 'w-full' : isCompact ? 'w-64' : 'w-78',
          !isOverlay && (isOpen ? 'translate-x-0' : 'translate-x-4')
        )}
      >
        {/* 顶部栏：宽屏仅显示当前功能标题，窄屏（顶部图标已折叠）提供页签切换 */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border/60 shrink-0">
          {showTabSwitcher ? (
            <div className="flex items-center gap-1 min-w-0">
              {panelTabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  title={item.label}
                  onClick={() => {
                    if (activePanelTab !== item.id) {
                      setSidePanelTab(item.id);
                    }
                  }}
                  className={cn(
                    'h-7 px-2 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer',
                    activePanelTab === item.id
                      ? 'bg-accent/15 text-accent'
                      : 'text-foreground-muted hover:text-foreground hover:bg-surface-hover'
                  )}
                >
                  <Icon icon={item.icon} className="size-3.5 shrink-0" aria-hidden="true" />
                  {activePanelTab === item.id && <span className="truncate">{item.label}</span>}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-2 min-w-0">
              <Icon
                icon={activePanelMeta.icon}
                className="size-4 text-accent shrink-0"
                aria-hidden="true"
              />
              <span className="text-xs font-semibold text-foreground truncate">
                {activePanelMeta.label}
              </span>
            </div>
          )}

          <button
            type="button"
            aria-label={t('common.close')}
            onClick={() => setSidePanelTab(null)}
            className="size-7 rounded-lg flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface-hover cursor-pointer shrink-0"
          >
            <Icon icon="lucide:x" className="size-4" aria-hidden="true" />
          </button>
        </div>

        {/* 面板内容 */}
        <div className="scrollbar flex-1 min-h-0 overflow-y-auto overscroll-contain p-3.5 space-y-3.5">
          {activePanelTab === 'hideRules' && (
            <>
              <div className="space-y-2">
                <Button
                  size="sm"
                  variant={activeTab.isPickerActive ? 'danger' : 'primary'}
                  isDisabled={activeTab.isHome || !activeTab.hasWebview}
                  onPress={toggleElementPicker}
                  className="w-full gap-1.5"
                >
                  <Icon icon="lucide:crosshair" className="size-4" aria-hidden="true" />
                  <span>
                    {activeTab.isPickerActive
                      ? t('browser.stopElementPicker')
                      : t('browser.startElementPicker')}
                  </span>
                </Button>
                <p className="text-[11px] text-foreground-muted leading-relaxed">
                  {t('browser.pickerTip')}
                </p>
              </div>

              <form onSubmit={handleAddManualSelector} className="flex items-center gap-1.5">
                <Input
                  value={manualSelector}
                  onChange={(e) => setManualSelector(e.target.value)}
                  placeholder={t('browser.selectorPlaceholder')}
                  className="flex-1 min-w-0 text-xs"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="secondary"
                  isDisabled={!manualSelector.trim()}
                >
                  {t('browser.add')}
                </Button>
              </form>

              <div className="flex items-center justify-between text-xs text-foreground-muted pt-1">
                <span>
                  {showAllDomains || !currentHost
                    ? t('browser.allDomainRules', { count: displayedHideRules.length })
                    : t('browser.currentDomainRules', {
                        host: currentHost,
                        count: displayedHideRules.length,
                      })}
                </span>
                {currentHost && (
                  <button
                    type="button"
                    onClick={() => setShowAllDomains((v) => !v)}
                    className="text-accent hover:underline cursor-pointer shrink-0"
                  >
                    {showAllDomains ? t('browser.onlyCurrentSite') : t('browser.showAllSites')}
                  </button>
                )}
              </div>

              {displayedHideRules.length === 0 ? (
                <p className="text-xs text-foreground-muted text-center py-6">
                  {t('browser.noHideRules')}
                </p>
              ) : (
                <div className="space-y-2">
                  {displayedHideRules.map((rule) => (
                    <div
                      key={rule.id}
                      className="rounded-xl border border-border/60 bg-background/60 p-2.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-accent truncate">
                          {rule.host}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Switch
                            size="sm"
                            isSelected={rule.enabled}
                            onChange={(checked) => toggleHideRule(rule.id, checked)}
                            aria-label={rule.selector}
                          >
                            <Switch.Content>
                              <Switch.Control>
                                <Switch.Thumb />
                              </Switch.Control>
                            </Switch.Content>
                          </Switch>
                          <button
                            type="button"
                            aria-label={t('common.delete')}
                            onClick={() => removeHideRule(rule.id)}
                            className="size-6 rounded-md flex items-center justify-center text-foreground-muted hover:text-danger hover:bg-danger/10 cursor-pointer"
                          >
                            <Icon icon="lucide:trash-2" className="size-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                      <div className="text-xs text-foreground break-all leading-snug">
                        {rule.selector}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {activePanelTab === 'adblock' && (
            <>
              <div className="rounded-2xl border border-border/60 bg-background/60 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-foreground">
                    {t('browser.adblockEnabled')}
                  </span>
                  <Switch
                    size="sm"
                    isSelected={settings.adblockEnabled}
                    onChange={(checked) => updateSettings({ adblockEnabled: checked })}
                    aria-label={t('browser.adblockEnabled')}
                  >
                    <Switch.Content>
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                    </Switch.Content>
                  </Switch>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-foreground">
                    {t('browser.blockPopups')}
                  </span>
                  <Switch
                    size="sm"
                    isSelected={settings.blockPopups}
                    isDisabled={!settings.adblockEnabled}
                    onChange={(checked) => updateSettings({ blockPopups: checked })}
                    aria-label={t('browser.blockPopups')}
                  >
                    <Switch.Content>
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                    </Switch.Content>
                  </Switch>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl border border-border/60 bg-background/60 p-3">
                  <div className="text-[11px] text-foreground-muted">
                    {t('browser.blockedOnPage')}
                  </div>
                  <div className="text-lg font-semibold text-foreground tabular-nums mt-0.5">
                    {activeTab.blockedCount}
                  </div>
                </div>
                <div className="rounded-xl border border-border/60 bg-background/60 p-3">
                  <div className="text-[11px] text-foreground-muted">
                    {t('browser.activeRules')}
                  </div>
                  <div className="text-lg font-semibold text-foreground tabular-nums mt-0.5">
                    {adblockStats?.activeFilterCount ?? 0}
                  </div>
                </div>
              </div>

              <Button
                size="sm"
                variant="secondary"
                onPress={() => onOpenBrowserSettings('adblock')}
                className="w-full gap-1.5"
              >
                <Icon icon="lucide:settings" className="size-3.5" aria-hidden="true" />
                <span>{t('browser.manageInSettings')}</span>
              </Button>
            </>
          )}

          {activePanelTab === 'userscripts' && (
            <>
              <div className="rounded-2xl border border-border/60 bg-background/60 p-3 flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-foreground">
                  {t('browser.userscriptsEnabled')}
                </span>
                <Switch
                  size="sm"
                  isSelected={settings.userscriptsEnabled}
                  onChange={(checked) => updateSettings({ userscriptsEnabled: checked })}
                  aria-label={t('browser.userscriptsEnabled')}
                >
                  <Switch.Content>
                    <Switch.Control>
                      <Switch.Thumb />
                    </Switch.Control>
                  </Switch.Content>
                </Switch>
              </div>

              {/* 当前页面注册的 GM_registerMenuCommand 快捷菜单 */}
              {activeTab.menuCommands.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-foreground-muted">
                    {t('browser.scriptMenuCommands')}
                  </div>
                  <div className="space-y-1">
                    {activeTab.menuCommands.map((cmd) => (
                      <button
                        key={cmd.id}
                        type="button"
                        onClick={() => triggerUserscriptMenu(cmd.id)}
                        className="w-full text-left px-3 py-2 rounded-xl border border-border/60 bg-background/60 hover:bg-surface-hover transition-colors cursor-pointer"
                      >
                        <div className="text-xs font-medium text-foreground truncate">
                          {cmd.caption}
                        </div>
                        <div className="text-[11px] text-foreground-muted truncate">
                          {cmd.scriptName}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {userscripts.length === 0 ? (
                <p className="text-xs text-foreground-muted text-center py-6">
                  {t('browser.noUserscripts')}
                </p>
              ) : (
                <div className="space-y-2">
                  {userscripts.map((script) => (
                    <div
                      key={script.id}
                      className="rounded-xl border border-border/60 bg-background/60 p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-foreground truncate">
                          {script.name}
                        </div>
                        <div className="text-[11px] text-foreground-muted truncate">
                          {script.version ? `v${script.version}` : script.runAt}
                        </div>
                      </div>
                      <Switch
                        size="sm"
                        isSelected={script.enabled}
                        isDisabled={!settings.userscriptsEnabled}
                        onChange={(checked) => toggleUserscript(script.id, checked)}
                        aria-label={script.name}
                      >
                        <Switch.Content>
                          <Switch.Control>
                            <Switch.Thumb />
                          </Switch.Control>
                        </Switch.Content>
                      </Switch>
                    </div>
                  ))}
                </div>
              )}

              <Button
                size="sm"
                variant="secondary"
                onPress={() => onOpenBrowserSettings('userscripts')}
                className="w-full gap-1.5"
              >
                <Icon icon="lucide:code-2" className="size-3.5" aria-hidden="true" />
                <span>{t('browser.manageUserscripts')}</span>
              </Button>
            </>
          )}

          {activePanelTab === 'bookmarks' && (
            <>
              <Button
                size="sm"
                variant="primary"
                onPress={onAddBookmarkClick}
                className="w-full gap-1.5"
              >
                <Icon icon="lucide:plus" className="size-3.5" aria-hidden="true" />
                <span>{t('browser.addBookmark')}</span>
              </Button>

              {bookmarks.length === 0 ? (
                <p className="text-xs text-foreground-muted text-center py-6">
                  {t('browser.emptyBookmarks')}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {bookmarks.map((bm) => (
                    <div
                      key={bm.id}
                      className="group flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border border-border/50 bg-background/60 hover:bg-surface-hover transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => navigateActiveTab(bm.url)}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <SiteFavicon url={bm.url} title={bm.title} iconUrl={bm.iconUrl} size="sm" />
                        <span className="text-xs font-medium text-foreground truncate">
                          {bm.title}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={t('common.delete')}
                        onClick={() => removeBookmark(bm.id)}
                        className="size-6 rounded-md flex items-center justify-center text-foreground-muted hover:text-danger hover:bg-danger/10 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer shrink-0"
                      >
                        <Icon icon="lucide:trash-2" className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </aside>
  );
};
