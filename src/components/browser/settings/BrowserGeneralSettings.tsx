/**
 * @file BrowserGeneralSettings.tsx
 * @description 浏览器常规设置：搜索引擎、网页深浅色策略、外部应用协议唤起、视频跳转与浏览数据清理
 */

import React, { useState } from 'react';
import { Button, Input, ListBox, Select, Surface, Switch, Tabs } from '@heroui/react';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { useBrowserStore } from '@/stores/browserStore';
import {
  BrowserColorScheme,
  BrowserExternalProtocolMode,
  BrowserSearchEngine,
} from '@/types/browser';

export const BrowserGeneralSettings: React.FC = () => {
  const { t } = useTranslation();
  const {
    settings,
    faviconCache,
    isRefreshingFavicons,
    updateSettings,
    removeAllowedProtocol,
    clearBrowsingData,
    refreshAllFavicons,
    clearFaviconCache,
  } = useBrowserStore();
  const [clearedDataDone, setClearedDataDone] = useState(false);
  const [refreshedIconsDone, setRefreshedIconsDone] = useState(false);
  const [clearedIconsDone, setClearedIconsDone] = useState(false);
  const cachedFaviconCount = Object.keys(faviconCache).length;

  const searchEngines: { id: BrowserSearchEngine; label: string }[] = [
    { id: 'bing', label: 'Bing' },
    { id: 'google', label: 'Google' },
    { id: 'baidu', label: t('browser.engineBaidu') },
    { id: 'duckduckgo', label: 'DuckDuckGo' },
    { id: 'custom', label: t('browser.engineCustom') },
  ];

  const colorSchemes: { id: BrowserColorScheme; label: string; icon: string }[] = [
    { id: 'followApp', label: t('browser.schemeFollowApp'), icon: 'lucide:sparkles' },
    { id: 'system', label: t('settings.themeSystem'), icon: 'lucide:laptop' },
    { id: 'light', label: t('settings.themeLight'), icon: 'lucide:sun' },
    { id: 'dark', label: t('settings.themeDark'), icon: 'lucide:moon' },
  ];

  const protocolModes: { id: BrowserExternalProtocolMode; label: string }[] = [
    { id: 'ask', label: t('browser.protocolAsk') },
    { id: 'always', label: t('browser.protocolAlways') },
    { id: 'block', label: t('browser.protocolBlock') },
  ];

  const handleClearBrowsingData = async () => {
    await clearBrowsingData();
    setClearedDataDone(true);
    window.setTimeout(() => setClearedDataDone(false), 2000);
  };

  const handleRefreshFavicons = async () => {
    await refreshAllFavicons();
    setRefreshedIconsDone(true);
    window.setTimeout(() => setRefreshedIconsDone(false), 2000);
  };

  const handleClearFaviconCache = async () => {
    await clearFaviconCache();
    setClearedIconsDone(true);
    window.setTimeout(() => setClearedIconsDone(false), 2000);
  };

  return (
    <div className="space-y-4">
      {/* 搜索引擎与网页深浅色 */}
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <label className="text-sm font-medium text-foreground shrink-0">
            {t('browser.searchEngine')}
          </label>
          <Select
            value={settings.searchEngine}
            onChange={(key) => {
              if (key) updateSettings({ searchEngine: key as BrowserSearchEngine });
            }}
            aria-label={t('browser.searchEngine')}
            className="w-40"
          >
            <Select.Trigger className="text-sm rounded-full">
              <Select.Value className="text-sm truncate" />
              <Select.Indicator className="text-foreground-muted" />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {searchEngines.map((engine) => (
                  <ListBox.Item key={engine.id} id={engine.id} textValue={engine.label}>
                    <span>{engine.label}</span>
                    <ListBox.ItemIndicator className="text-accent" />
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
        </div>

        {settings.searchEngine === 'custom' && (
          <div className="px-4 py-3 flex flex-col gap-2">
            <label className="text-xs font-medium text-foreground-muted">
              {t('browser.customSearchUrl')}
            </label>
            <Input
              value={settings.customSearchUrl}
              onChange={(e) => updateSettings({ customSearchUrl: e.target.value })}
              placeholder="https://www.google.com/search?q={query}"
              className="w-full text-xs"
            />
          </div>
        )}

        {/* 网页深浅色模式（优先跟随应用设置） */}
        <div className="px-4 py-3.5 space-y-2.5">
          <div className="space-y-0.5">
            <div className="text-sm font-medium text-foreground">{t('browser.webColorScheme')}</div>
            <p className="text-xs text-foreground-muted">{t('browser.webColorSchemeDesc')}</p>
          </div>
          <Tabs
            selectedKey={settings.colorScheme}
            onSelectionChange={(key) => updateSettings({ colorScheme: key as BrowserColorScheme })}
            aria-label={t('browser.webColorScheme')}
          >
            <Tabs.ListContainer className="min-w-0">
              <Tabs.List>
                {colorSchemes.map((item) => (
                  <Tabs.Tab
                    key={item.id}
                    id={item.id}
                    className="px-2.5 sm:px-3 gap-1.5 cursor-pointer"
                  >
                    <Icon icon={item.icon} className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="text-xs whitespace-nowrap">{item.label}</span>
                    <Tabs.Indicator />
                  </Tabs.Tab>
                ))}
              </Tabs.List>
            </Tabs.ListContainer>
          </Tabs>
        </div>
      </Surface>

      {/* 外部应用协议唤起（磁力 / 迅雷 / 邮件等） */}
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <div className="space-y-0.5 min-w-0">
            <div className="text-sm font-medium text-foreground">
              {t('browser.externalProtocols')}
            </div>
            <p className="text-xs text-foreground-muted">{t('browser.externalProtocolsDesc')}</p>
          </div>
          <Select
            value={settings.externalProtocolMode}
            onChange={(key) => {
              if (key) {
                updateSettings({ externalProtocolMode: key as BrowserExternalProtocolMode });
              }
            }}
            aria-label={t('browser.externalProtocols')}
            className="w-36 shrink-0"
          >
            <Select.Trigger className="text-sm rounded-full">
              <Select.Value className="text-sm truncate" />
              <Select.Indicator className="text-foreground-muted" />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {protocolModes.map((mode) => (
                  <ListBox.Item key={mode.id} id={mode.id} textValue={mode.label}>
                    <span>{mode.label}</span>
                    <ListBox.ItemIndicator className="text-accent" />
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
        </div>

        {settings.allowedProtocols.length > 0 && (
          <div className="px-4 py-3 space-y-2">
            <div className="text-xs font-medium text-foreground-muted">
              {t('browser.trustedProtocols')}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {settings.allowedProtocols.map((scheme) => (
                <span
                  key={scheme}
                  className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full text-xs font-medium bg-background/70 border border-border/70 text-foreground"
                >
                  <span>{scheme}://</span>
                  <button
                    type="button"
                    aria-label={t('common.delete')}
                    onClick={() => removeAllowedProtocol(scheme)}
                    className="size-4 rounded-full flex items-center justify-center text-foreground-muted hover:text-danger hover:bg-danger/10 cursor-pointer"
                  >
                    <Icon icon="lucide:x" className="size-3" aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}
      </Surface>

      {/* 视频联动与浏览数据 */}
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="space-y-0.5 min-w-0">
            <div className="text-sm font-medium text-foreground">
              {t('browser.openVideoLinksInApp')}
            </div>
            <p className="text-xs text-foreground-muted">{t('browser.openVideoLinksInAppDesc')}</p>
          </div>
          <Switch
            size="md"
            isSelected={settings.openVideoLinksInApp}
            onChange={(checked) => updateSettings({ openVideoLinksInApp: checked })}
            aria-label={t('browser.openVideoLinksInApp')}
          >
            <Switch.Content>
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
            </Switch.Content>
          </Switch>
        </div>

        <div className="px-4 py-3 space-y-1.5">
          <div className="text-sm font-medium text-foreground">
            {t('browser.videoSearchTemplate')}
          </div>
          <p className="text-xs text-foreground-muted">{t('browser.videoSearchTemplateDesc')}</p>
          <Input
            value={settings.videoSearchTemplate}
            onChange={(e) => updateSettings({ videoSearchTemplate: e.target.value })}
            placeholder="https://example.com/search?q={title}"
            className="w-full text-xs"
          />
        </div>

        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <div className="space-y-0.5 min-w-0">
            <div className="text-sm font-medium text-foreground">{t('browser.faviconCache')}</div>
            <p className="text-xs text-foreground-muted">
              {t('browser.faviconCacheDesc', { count: cachedFaviconCount })}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              size="sm"
              variant="secondary"
              isDisabled={isRefreshingFavicons}
              onPress={handleRefreshFavicons}
              className="gap-1.5"
            >
              <Icon
                icon="lucide:refresh-cw"
                className={isRefreshingFavicons ? 'size-3.5 animate-spin' : 'size-3.5'}
                aria-hidden="true"
              />
              <span>
                {isRefreshingFavicons
                  ? t('browser.refreshingFavicons')
                  : refreshedIconsDone
                    ? t('browser.faviconsRefreshed')
                    : t('browser.refreshFavicons')}
              </span>
            </Button>
            <Button
              size="sm"
              variant="secondary"
              isDisabled={isRefreshingFavicons || cachedFaviconCount === 0}
              onPress={handleClearFaviconCache}
            >
              {clearedIconsDone ? t('browser.cleared') : t('browser.clearCache')}
            </Button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <div className="space-y-0.5 min-w-0">
            <div className="text-sm font-medium text-foreground">
              {t('browser.clearBrowsingData')}
            </div>
            <p className="text-xs text-foreground-muted">{t('browser.clearBrowsingDataDesc')}</p>
          </div>
          <Button size="sm" variant="secondary" onPress={handleClearBrowsingData}>
            {clearedDataDone ? t('browser.cleared') : t('browser.clearNow')}
          </Button>
        </div>
      </Surface>
    </div>
  );
};
