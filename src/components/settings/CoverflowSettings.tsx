/**
 * @file CoverflowSettings.tsx
 * @description 封面流设置模块：3D 封面流预览、循环滚动、视频库单页封面与自定义封面比例偏好
 */

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Icon } from '@iconify/react';
import { Input, Label, ListBox, Select, Surface, Switch, TextField } from '@heroui/react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@/stores/settingsStore';
import { CoverflowBackgroundStyle } from '@/types/settings';
import { COVERFLOW_BACKGROUND_OPTIONS } from '@/utils/coverflowBackground';
import {
  CoverRatioFieldKey,
  CoverRatioValidationErrorCode,
  DEFAULT_COVER_ASPECT_RATIO,
  validateCoverAspectRatioDraft,
} from '@/utils/coverAspectRatio';

const ERROR_MESSAGE_KEY_MAP: Record<CoverRatioValidationErrorCode, string> = {
  invalid_number: 'settings.coverRatioInvalid',
  single_exceeds_width: 'settings.coverRatioSingleExceedsWidth',
  single_too_small_for_width: 'settings.coverRatioSingleTooSmall',
  full_aspect_out_of_range: 'settings.coverRatioFullAspectInvalid',
  single_aspect_out_of_range: 'settings.coverRatioSingleAspectInvalid',
};

export const CoverflowSettings: React.FC = () => {
  const { t } = useTranslation();
  const errorMessageId = useId();
  const resetButtonRef = useRef<HTMLButtonElement>(null);
  const {
    showCoverflowPreview,
    setShowCoverflowPreview,
    coverflowLoopScroll,
    setCoverflowLoopScroll,
    coverflowBackground,
    setCoverflowBackground,
    showSinglePageCover,
    setShowSinglePageCover,
    blurCovers,
    setBlurCovers,
    coverAspectRatio,
    setCoverAspectRatio,
    resetCoverAspectRatio,
  } = useSettingsStore();

  const [drafts, setDrafts] = useState<Record<CoverRatioFieldKey, string>>(() => ({
    height: String(coverAspectRatio.height),
    width: String(coverAspectRatio.width),
    singleWidth: String(coverAspectRatio.singleWidth),
  }));
  const [invalidFields, setInvalidFields] = useState<Partial<Record<CoverRatioFieldKey, boolean>>>(
    {}
  );
  const [errorCode, setErrorCode] = useState<CoverRatioValidationErrorCode | null>(null);

  // 外部更新（如恢复默认或数据库初始化同步）时同步输入框草稿
  useEffect(() => {
    setDrafts({
      height: String(coverAspectRatio.height),
      width: String(coverAspectRatio.width),
      singleWidth: String(coverAspectRatio.singleWidth),
    });
    setInvalidFields({});
    setErrorCode(null);
  }, [coverAspectRatio.height, coverAspectRatio.width, coverAspectRatio.singleWidth]);

  /**
   * 失焦时统一校验三个封面比例草稿：合法则落库生效，不合理则保留草稿并展示原因提示
   * @param nextDrafts 当前三个输入框草稿值
   */
  const commitDraftsOnBlur = useCallback(
    (nextDrafts: Record<CoverRatioFieldKey, string>) => {
      const result = validateCoverAspectRatioDraft(nextDrafts);
      if (!result.isValid || !result.normalized) {
        setInvalidFields(result.invalidFields);
        setErrorCode(result.errorCode ?? 'invalid_number');
        return;
      }

      setInvalidFields({});
      setErrorCode(null);
      setDrafts({
        height: String(result.normalized.height),
        width: String(result.normalized.width),
        singleWidth: String(result.normalized.singleWidth),
      });
      setCoverAspectRatio(result.normalized);
    },
    [setCoverAspectRatio]
  );

  /**
   * 处理单个字段输入变更：仅更新本地草稿并清除旧错误，失焦后再校验生效
   * @param field 目标字段键名
   * @param nextValue 新输入文本
   */
  const handleFieldChange = useCallback((field: CoverRatioFieldKey, nextValue: string) => {
    if (nextValue !== '' && !/^\d*\.?\d*$/.test(nextValue)) {
      return;
    }

    setDrafts((prev) => ({ ...prev, [field]: nextValue }));
    setInvalidFields({});
    setErrorCode(null);
  }, []);

  // 恢复默认封面比例并清空错误提示
  const handleResetRatio = useCallback(() => {
    setInvalidFields({});
    setErrorCode(null);
    setDrafts({
      height: String(DEFAULT_COVER_ASPECT_RATIO.height),
      width: String(DEFAULT_COVER_ASPECT_RATIO.width),
      singleWidth: String(DEFAULT_COVER_ASPECT_RATIO.singleWidth),
    });
    resetCoverAspectRatio();
  }, [resetCoverAspectRatio]);

  const ratioFields: {
    key: CoverRatioFieldKey;
    label: string;
    placeholder: string;
  }[] = [
    {
      key: 'height',
      label: t('settings.coverRatioHeight'),
      placeholder: String(DEFAULT_COVER_ASPECT_RATIO.height),
    },
    {
      key: 'width',
      label: t('settings.coverRatioWidth'),
      placeholder: String(DEFAULT_COVER_ASPECT_RATIO.width),
    },
    {
      key: 'singleWidth',
      label: t('settings.coverRatioSingleWidth'),
      placeholder: String(DEFAULT_COVER_ASPECT_RATIO.singleWidth),
    },
  ];

  const errorMessage = errorCode ? t(ERROR_MESSAGE_KEY_MAP[errorCode]) : null;

  return (
    <div className="space-y-4">
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        {/* 封面流展示预览 */}
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex flex-col gap-0.5 min-w-0">
            <label className="text-sm font-medium text-foreground">
              {t('settings.coverflowPreview')}
            </label>
            <span className="text-xs text-foreground-muted">
              {t('settings.coverflowPreviewDesc')}
            </span>
          </div>
          <Switch
            isSelected={showCoverflowPreview}
            onChange={setShowCoverflowPreview}
            aria-label={t('settings.coverflowPreview')}
            size="md"
          >
            <Switch.Content>
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
            </Switch.Content>
          </Switch>
        </div>

        {/* 循环滚动封面 */}
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex flex-col gap-0.5 min-w-0">
            <label className="text-sm font-medium text-foreground">
              {t('settings.coverflowLoopScroll')}
            </label>
            <span className="text-xs text-foreground-muted">
              {t('settings.coverflowLoopScrollDesc')}
            </span>
          </div>
          <Switch
            isSelected={coverflowLoopScroll}
            onChange={setCoverflowLoopScroll}
            aria-label={t('settings.coverflowLoopScroll')}
            size="md"
          >
            <Switch.Content>
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
            </Switch.Content>
          </Switch>
        </div>

        {/* 封面流创意背景 */}
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex flex-col gap-0.5 min-w-0">
            <label className="text-sm font-medium text-foreground">
              {t('settings.coverflowBackground')}
            </label>
            <span className="text-xs text-foreground-muted">
              {t('settings.coverflowBackgroundDesc')}
            </span>
          </div>
          <Select
            value={coverflowBackground}
            onChange={(key) => {
              if (key) setCoverflowBackground(key as CoverflowBackgroundStyle);
            }}
            aria-label={t('settings.coverflowBackground')}
            className="w-38 sm:w-44 shrink-0"
          >
            <Select.Trigger className="text-sm rounded-full">
              <Select.Value className="text-sm truncate" />
              <Select.Indicator className="text-foreground-muted" />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {COVERFLOW_BACKGROUND_OPTIONS.map((option) => (
                  <ListBox.Item key={option.id} id={option.id} textValue={t(option.labelKey)}>
                    <div className="flex items-center gap-2">
                      <Icon
                        icon={option.icon}
                        className="size-4 text-foreground-muted shrink-0"
                        aria-hidden="true"
                      />
                      <span>{t(option.labelKey)}</span>
                    </div>
                    <ListBox.ItemIndicator className="text-accent" />
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
        </div>
      </Surface>

      {/* 封面展示偏好（单页封面、模糊封面） */}
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex flex-col gap-0.5 min-w-0">
            <label className="text-sm font-medium text-foreground">
              {t('settings.singlePageCover')}
            </label>
            <span className="text-xs text-foreground-muted">
              {t('settings.singlePageCoverDesc')}
            </span>
          </div>
          <Switch
            isSelected={showSinglePageCover}
            onChange={setShowSinglePageCover}
            aria-label={t('settings.singlePageCover')}
            size="md"
          >
            <Switch.Content>
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
            </Switch.Content>
          </Switch>
        </div>

        {/* 模糊封面 */}
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex flex-col gap-0.5 min-w-0">
            <label className="text-sm font-medium text-foreground">
              {t('settings.blurCovers')}
            </label>
            <span className="text-xs text-foreground-muted">
              {t('settings.blurCoversDesc')}
            </span>
          </div>
          <Switch
            isSelected={blurCovers}
            onChange={setBlurCovers}
            aria-label={t('settings.blurCovers')}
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

      {/* 自定义封面比例 */}
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="flex flex-col gap-0.5 min-w-0">
            <span className="text-sm font-medium text-foreground">
              {t('settings.coverAspectRatio')}
            </span>
            <span className="text-xs text-foreground-muted">
              {t('settings.coverAspectRatioDesc')}
            </span>
          </div>
          <button
            ref={resetButtonRef}
            type="button"
            onClick={handleResetRatio}
            className="-my-0.5 text-xs flex items-center gap-1 py-1 px-2 text-foreground-muted hover:text-foreground hover:bg-surface-hover rounded-full cursor-pointer transition-colors shrink-0"
          >
            <Icon icon="lucide:rotate-ccw" className="size-3.5" aria-hidden="true" />
            <span>{t('settings.resetDefault')}</span>
          </button>
        </div>

        <div className="px-4 py-3.5 space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {ratioFields.map((field) => {
              const isInvalid = Boolean(invalidFields[field.key]);
              return (
                <TextField
                  key={field.key}
                  name={`cover-ratio-${field.key}`}
                  value={drafts[field.key]}
                  onChange={(val) => handleFieldChange(field.key, val)}
                  isInvalid={isInvalid}
                  fullWidth
                >
                  <Label className="ps-1.5 text-xs font-medium text-foreground-muted">
                    {field.label}
                  </Label>
                  <Input
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    enterKeyHint="done"
                    placeholder={field.placeholder}
                    aria-describedby={isInvalid && errorMessage ? errorMessageId : undefined}
                    className="tabular-nums"
                    onBlur={(e) => {
                      // 点击恢复默认按钮时跳过失焦提交，避免触发多余重绘
                      if (e.relatedTarget === resetButtonRef.current) {
                        return;
                      }
                      commitDraftsOnBlur(drafts);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        e.currentTarget.blur();
                      }
                    }}
                  />
                </TextField>
              );
            })}
          </div>

          {errorMessage && (
            <p
              id={errorMessageId}
              role="alert"
              className="flex items-center gap-1.5 ps-1 text-xs text-danger"
            >
              <Icon icon="lucide:alert-circle" className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </p>
          )}
        </div>
      </Surface>
    </div>
  );
};
