/**
 * @file BrowserHideRulesSettings.tsx
 * @description 浏览器手动元素隐藏规则管理：支持手动新增、按域名查看、启停与批量清理
 */

import React, { useState } from 'react';
import { Button, Input, Surface, Switch } from '@heroui/react';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { useBrowserStore } from '@/stores/browserStore';

export const BrowserHideRulesSettings: React.FC = () => {
  const { t } = useTranslation();
  const { hideRules, addHideRule, toggleHideRule, removeHideRule, clearAllHideRules } =
    useBrowserStore();

  const [hostInput, setHostInput] = useState('');
  const [selectorInput, setSelectorInput] = useState('');

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectorInput.trim()) return;
    await addHideRule(hostInput.trim() || '*', selectorInput.trim());
    setHostInput('');
    setSelectorInput('');
  };

  return (
    <div className="space-y-4">
      {/* 手动添加规则 */}
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        <div className="px-4 py-3 space-y-0.5">
          <div className="text-sm font-medium text-foreground">{t('browser.addHideRule')}</div>
          <p className="text-xs text-foreground-muted">{t('browser.hideRulesSettingsDesc')}</p>
        </div>
        <form onSubmit={handleAddRule} className="px-4 py-3.5 flex flex-wrap sm:flex-nowrap gap-2">
          <Input
            value={hostInput}
            onChange={(e) => setHostInput(e.target.value)}
            placeholder={t('browser.hideRuleHostPlaceholder')}
            className="w-full sm:w-40 text-xs"
          />
          <Input
            value={selectorInput}
            onChange={(e) => setSelectorInput(e.target.value)}
            placeholder={t('browser.selectorPlaceholder')}
            className="flex-1 min-w-0 text-xs"
          />
          <Button type="submit" size="sm" variant="primary" isDisabled={!selectorInput.trim()}>
            {t('browser.add')}
          </Button>
        </form>
      </Surface>

      {/* 已保存的隐藏规则列表 */}
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <span className="text-sm font-medium text-foreground">
            {t('browser.panelHideRules')} ({hideRules.length})
          </span>
          {hideRules.length > 0 && (
            <Button size="sm" variant="ghost" onPress={clearAllHideRules} className="text-danger">
              {t('browser.clearAll')}
            </Button>
          )}
        </div>

        <div className="px-4 py-3.5">
          {hideRules.length === 0 ? (
            <p className="text-xs text-foreground-muted text-center py-6">
              {t('browser.noHideRules')}
            </p>
          ) : (
            <div className="space-y-2">
              {hideRules.map((rule) => (
                <div
                  key={rule.id}
                  className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-background/60 border border-border/60"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-medium text-accent truncate">{rule.host}</div>
                    <div className="text-xs text-foreground break-all leading-snug mt-0.5">
                      {rule.selector}
                    </div>
                  </div>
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
              ))}
            </div>
          )}
        </div>
      </Surface>
    </div>
  );
};
