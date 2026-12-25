/**
 * @file BrowserAdblockSettings.tsx
 * @description 浏览器广告拦截设置：拦截总开关、弹窗拦截、规则订阅列表与自定义 ABP 过滤规则
 */

import React, { useState } from 'react';
import { Button, Input, Surface, Switch, TextArea } from '@heroui/react';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { useBrowserStore } from '@/stores/browserStore';

export const BrowserAdblockSettings: React.FC = () => {
  const { t } = useTranslation();
  const {
    settings,
    adblockStats,
    isUpdatingFilters,
    lastFilterUpdateError,
    updateSettings,
    updateFilterLists,
    toggleFilterList,
    addCustomFilterList,
    removeFilterList,
  } = useBrowserStore();

  const [customFilterName, setCustomFilterName] = useState('');
  const [customFilterUrl, setCustomFilterUrl] = useState('');
  const [customRulesDraft, setCustomRulesDraft] = useState(settings.adblockCustomRules);
  const [customRulesSaved, setCustomRulesSaved] = useState(false);

  const handleSaveCustomRules = async () => {
    await updateSettings({ adblockCustomRules: customRulesDraft });
    setCustomRulesSaved(true);
    window.setTimeout(() => setCustomRulesSaved(false), 1800);
  };

  const handleAddFilterList = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customFilterUrl.trim()) return;
    await addCustomFilterList(customFilterName, customFilterUrl);
    setCustomFilterName('');
    setCustomFilterUrl('');
  };

  return (
    <div className="space-y-4">
      {/* 拦截总开关与弹窗控制 */}
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="space-y-0.5 min-w-0">
            <div className="text-sm font-medium text-foreground">{t('browser.adblockEnabled')}</div>
            <p className="text-xs text-foreground-muted">
              {t('browser.adblockStatsSummary', {
                rules: adblockStats?.activeFilterCount ?? 0,
                blocked: adblockStats?.totalBlocked ?? 0,
              })}
            </p>
          </div>
          <Switch
            size="md"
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

        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="space-y-0.5 min-w-0">
            <div className="text-sm font-medium text-foreground">{t('browser.blockPopups')}</div>
            <p className="text-xs text-foreground-muted">{t('browser.blockPopupsDesc')}</p>
          </div>
          <Switch
            size="md"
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
      </Surface>

      {/* 订阅规则列表 */}
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <span className="text-sm font-medium text-foreground">{t('browser.filterLists')}</span>
          <Button
            size="sm"
            variant="secondary"
            isDisabled={isUpdatingFilters || !settings.adblockEnabled}
            onPress={() => updateFilterLists()}
            className="gap-1.5"
          >
            <Icon
              icon="lucide:refresh-cw"
              className={`size-3.5 ${isUpdatingFilters ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>
              {isUpdatingFilters ? t('browser.updatingFilters') : t('browser.updateFilters')}
            </span>
          </Button>
        </div>

        <div className="px-4 py-3.5 space-y-3">
          {lastFilterUpdateError && (
            <p className="text-xs text-danger break-all">{lastFilterUpdateError}</p>
          )}

          <div className="space-y-2">
            {settings.filterLists.map((list) => (
              <div
                key={list.id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-background/60 border border-border/60"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-foreground truncate">{list.name}</div>
                  <div className="text-[11px] text-foreground-muted truncate">
                    {list.ruleCount
                      ? t('browser.filterRuleCount', { count: list.ruleCount })
                      : list.url}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Switch
                    size="sm"
                    isSelected={list.enabled}
                    isDisabled={!settings.adblockEnabled}
                    onChange={(checked) => toggleFilterList(list.id, checked)}
                    aria-label={list.name}
                  >
                    <Switch.Content>
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                    </Switch.Content>
                  </Switch>
                  {!list.builtIn && (
                    <button
                      type="button"
                      aria-label={t('common.delete')}
                      onClick={() => removeFilterList(list.id)}
                      className="size-6 rounded-md flex items-center justify-center text-foreground-muted hover:text-danger hover:bg-danger/10 cursor-pointer"
                    >
                      <Icon icon="lucide:trash-2" className="size-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleAddFilterList} className="flex flex-wrap sm:flex-nowrap gap-2">
            <Input
              value={customFilterName}
              onChange={(e) => setCustomFilterName(e.target.value)}
              placeholder={t('browser.filterNamePlaceholder')}
              className="w-full sm:w-32 text-xs"
            />
            <Input
              value={customFilterUrl}
              onChange={(e) => setCustomFilterUrl(e.target.value)}
              placeholder={t('browser.filterUrlPlaceholder')}
              className="flex-1 min-w-0 text-xs"
            />
            <Button
              type="submit"
              size="sm"
              variant="secondary"
              isDisabled={!customFilterUrl.trim()}
            >
              {t('browser.add')}
            </Button>
          </form>
        </div>
      </Surface>

      {/* 自定义过滤规则 */}
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <span className="text-sm font-medium text-foreground">
            {t('browser.customAdblockRules')}
          </span>
          <Button size="sm" variant="secondary" onPress={handleSaveCustomRules}>
            {customRulesSaved ? t('browser.saved') : t('common.save')}
          </Button>
        </div>
        <div className="px-4 py-3.5">
          <TextArea
            value={customRulesDraft}
            onChange={(e) => setCustomRulesDraft(e.target.value)}
            placeholder={t('browser.customAdblockRulesPlaceholder')}
            rows={4}
            className="w-full text-xs"
          />
        </div>
      </Surface>
    </div>
  );
};
