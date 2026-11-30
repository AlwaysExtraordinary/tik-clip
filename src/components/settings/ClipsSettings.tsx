/**
 * @file ClipsSettings.tsx
 * @description 片段设置模块：片段随机播放模式等片段流相关偏好设置
 */

import React from 'react';
import { Surface, Switch } from '@heroui/react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@/stores/settingsStore';

export const ClipsSettings: React.FC = () => {
  const { t } = useTranslation();
  const { clipsRandomVideoMode, setClipsRandomVideoMode } = useSettingsStore();

  return (
    <div className="space-y-4">
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        {/* 开启片段随机播放模式 */}
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex flex-col gap-0.5 min-w-0">
            <label className="text-sm font-medium text-foreground">
              {t('settings.clipsRandomMode')}
            </label>
            <span className="text-xs text-foreground-muted">
              {t('settings.clipsRandomModeDesc')}
            </span>
          </div>
          <Switch
            isSelected={clipsRandomVideoMode}
            onChange={setClipsRandomVideoMode}
            aria-label={t('settings.clipsRandomMode')}
            size="md"
          >
            <Switch.Content>
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
            </Switch.Content>
          </Switch>
        </div>
      </Surface>
    </div>
  );
};
