/**
 * @file PlaybackSettings.tsx
 * @description 播放设置模块：进度条缩略图悬停预览等播放相关偏好
 */

import React from 'react';
import { Surface, Switch } from '@heroui/react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@/stores/settingsStore';

export const PlaybackSettings: React.FC = () => {
  const { t } = useTranslation();
  const {
    showThumbnailPreview,
    setShowThumbnailPreview,
    autoFillVideoEdges,
    setAutoFillVideoEdges,
  } = useSettingsStore();

  return (
    <div className="space-y-4">
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        {/* 进度条缩略图预览 */}
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <label className="text-sm font-medium text-foreground">
            {t('settings.thumbnailPreview')}
          </label>
          <Switch
            isSelected={showThumbnailPreview}
            onChange={setShowThumbnailPreview}
            aria-label={t('settings.thumbnailPreview')}
            size="md"
          >
            <Switch.Content>
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
            </Switch.Content>
          </Switch>
        </div>

        {/* 自动填充视频边缘 */}
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <label className="text-sm font-medium text-foreground">
            {t('settings.autoFillVideoEdges')}
          </label>
          <Switch
            isSelected={autoFillVideoEdges}
            onChange={setAutoFillVideoEdges}
            aria-label={t('settings.autoFillVideoEdges')}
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
