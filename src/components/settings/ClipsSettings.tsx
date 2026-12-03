/**
 * @file ClipsSettings.tsx
 * @description 片段设置模块：片段随机播放模式、计时器样式等片段流相关偏好设置
 */

import React from 'react';
import { ListBox, Select, Surface, Switch } from '@heroui/react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@/stores/settingsStore';
import { ClipTimerStyle } from '@/types/settings';

export const ClipsSettings: React.FC = () => {
  const { t } = useTranslation();
  const { clipsRandomVideoMode, setClipsRandomVideoMode, clipTimerStyle, setClipTimerStyle } =
    useSettingsStore();

  const timerStyleOptions: { id: ClipTimerStyle; label: string }[] = [
    { id: 'capsule', label: t('settings.clipTimerStyleCapsule') },
    { id: 'ring', label: t('settings.clipTimerStyleRing') },
  ];

  /**
   * 处理计时器样式下拉选择变更
   * @param key 选中的选项键值
   */
  const handleTimerStyleChange = (key: React.Key | null) => {
    if (key === 'capsule' || key === 'ring') {
      setClipTimerStyle(key);
    }
  };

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

        {/* 计时器样式 */}
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex flex-col gap-0.5 min-w-0">
            <label className="text-sm font-medium text-foreground">
              {t('settings.clipTimerStyle')}
            </label>
            <span className="text-xs text-foreground-muted">
              {t('settings.clipTimerStyleDesc')}
            </span>
          </div>
          <Select
            value={clipTimerStyle}
            onChange={handleTimerStyleChange}
            aria-label={t('settings.clipTimerStyle')}
            className="w-38 sm:w-40 shrink-0"
          >
            <Select.Trigger className="text-sm rounded-full">
              <Select.Value className="text-sm truncate" />
              <Select.Indicator className="text-foreground-muted" />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {timerStyleOptions.map((option) => (
                  <ListBox.Item key={option.id} id={option.id} textValue={option.label}>
                    <span>{option.label}</span>
                    <ListBox.ItemIndicator className="text-accent" />
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
        </div>
      </Surface>
    </div>
  );
};
