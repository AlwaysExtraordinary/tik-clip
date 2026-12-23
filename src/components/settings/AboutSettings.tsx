/**
 * @file AboutSettings.tsx
 * @description 关于页面模块：展示应用 Logo、名称、版本号、应用内检查与更新操作
 */

import React from 'react';
import { Icon } from '@iconify/react';
import { Button, Chip, Disclosure, ProgressBar, Surface } from '@heroui/react';
import { useTranslation } from 'react-i18next';
import { isTauri } from '@/services/fileSystem';
import {
  formatBytes,
  getDownloadPercent,
  GITHUB_REPO,
  GITHUB_RELEASES_URL,
  GITHUB_REPO_URL,
  openExternalLink,
  useUpdaterStore,
} from '@/stores/updaterStore';
import { ReleaseNotesContent } from '@/components/updater/ReleaseNotesContent';
import { BrandLogo } from '@/components/general/BrandLogo';

export const AboutSettings: React.FC = () => {
  const { t } = useTranslation();
  const {
    currentVersion,
    status,
    availableVersion,
    releaseNotes,
    downloadedBytes,
    totalBytes,
    errorMessage,
    checkForUpdates,
    downloadAndInstallUpdate,
    relaunchApp,
  } = useUpdaterStore();

  const inTauri = isTauri();
  const downloadPercent = getDownloadPercent(downloadedBytes, totalBytes);

  // 根据当前更新状态生成状态提示文案
  const getStatusText = (): string => {
    switch (status) {
      case 'checking':
        return t('updater.checking');
      case 'up-to-date':
        return t('updater.upToDate');
      case 'available':
        return t('updater.newVersionAvailable', { version: availableVersion ?? '' });
      case 'downloading':
        return totalBytes
          ? t('updater.downloadingProgress', { percent: downloadPercent })
          : t('updater.downloading');
      case 'installing':
        return t('updater.installing');
      case 'ready':
        return t('updater.readyToRestart');
      case 'error':
        return t('updater.checkFailed');
      case 'idle':
      default:
        return `${t('updater.currentVersion')} v${currentVersion}`;
    }
  };

  // 根据状态渲染主操作按钮
  const renderActionButton = () => {
    if (status === 'checking') {
      return (
        <Button size="sm" variant="secondary" isDisabled>
          <Icon icon="lucide:loader-2" className="size-4 animate-spin" aria-hidden="true" />
          <span>{t('updater.checking')}</span>
        </Button>
      );
    }

    if (status === 'available') {
      return (
        <Button size="sm" variant="primary" onPress={downloadAndInstallUpdate}>
          <Icon icon="lucide:download" className="size-4" aria-hidden="true" />
          <span>{t('updater.updateNow')}</span>
        </Button>
      );
    }

    if (status === 'downloading' || status === 'installing') {
      return (
        <Button size="sm" variant="secondary" isDisabled>
          <Icon icon="lucide:loader-2" className="size-4 animate-spin" aria-hidden="true" />
          <span className="tabular-nums">
            {status === 'installing'
              ? t('updater.installingShort')
              : totalBytes
                ? `${downloadPercent}%`
                : t('updater.downloadingShort')}
          </span>
        </Button>
      );
    }

    if (status === 'ready') {
      return (
        <Button size="sm" variant="primary" onPress={relaunchApp}>
          <Icon icon="lucide:rotate-cw" className="size-4" aria-hidden="true" />
          <span>{t('updater.restartNow')}</span>
        </Button>
      );
    }

    return (
      <Button size="sm" variant="secondary" onPress={() => checkForUpdates({ silent: false })}>
        <Icon icon="lucide:refresh-cw" className="size-4" aria-hidden="true" />
        <span>{status === 'error' ? t('updater.retry') : t('updater.checkForUpdates')}</span>
      </Button>
    );
  };

  return (
    <div className="space-y-4">
      {/* 应用身份信息卡片：Logo、名称与版本号 */}
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 p-6 flex flex-col items-center text-center gap-3"
      >
        <BrandLogo variant="icon" className="size-16 shrink-0" />

        <div className="flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-2">
            <h4 className="text-lg font-bold tracking-tight text-(--brand-logo-wordmark) transition-colors duration-200">
              TikClip
            </h4>
            <Chip size="sm" variant="soft" color="default" className="tabular-nums">
              {`v${currentVersion}`}
            </Chip>
          </div>
          <p className="text-xs text-foreground-muted">{t('updater.aboutDesc')}</p>
        </div>
      </Surface>

      {/* 检查更新与版本信息卡片 */}
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        {/* 仅桌面端展示检查更新相关功能 */}
        {inTauri && (
          <>
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-4 py-3.5">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-sm font-medium text-foreground">
                  {t('updater.softwareUpdate')}
                </span>
                <span
                  role="status"
                  aria-live="polite"
                  className={`text-xs tabular-nums ${
                    status === 'error'
                      ? 'text-danger'
                      : status === 'available' || status === 'ready'
                        ? 'text-accent font-medium'
                        : 'text-foreground-muted'
                  }`}
                >
                  {getStatusText()}
                </span>
              </div>

              <div className="shrink-0">{renderActionButton()}</div>
            </div>

            {/* 下载与安装进度条 */}
            {(status === 'downloading' || status === 'installing') && (
              <div className="px-4 py-3 space-y-2">
                <ProgressBar
                  aria-label={t('updater.downloading')}
                  value={downloadPercent}
                  isIndeterminate={status === 'installing' || totalBytes === null}
                  color="accent"
                  size="sm"
                >
                  <ProgressBar.Track>
                    <ProgressBar.Fill />
                  </ProgressBar.Track>
                </ProgressBar>

                <div className="flex items-center justify-between text-xs text-foreground-muted tabular-nums">
                  <span>
                    {status === 'installing' ? t('updater.installing') : t('updater.downloading')}
                  </span>
                  {status === 'downloading' && (
                    <span>
                      {totalBytes
                        ? `${formatBytes(downloadedBytes)} / ${formatBytes(totalBytes)}`
                        : formatBytes(downloadedBytes)}
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* 新版本更新日志预览（支持展开与收起） */}
            {status === 'available' && releaseNotes && (
              <Disclosure>
                {({ isExpanded }) => (
                  <>
                    <Disclosure.Heading level={4} className="flex">
                      <Disclosure.Trigger className="group flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-medium text-foreground hover:bg-surface-hover/50 transition-colors">
                        <span>{t('updater.releaseNotes')}</span>
                        <span className="inline-flex items-center gap-1 text-xs font-normal text-foreground-muted group-hover:text-foreground transition-colors shrink-0">
                          <span aria-hidden="true">
                            {isExpanded ? t('common.collapse') : t('common.expand')}
                          </span>
                          <Disclosure.Indicator className="ms-0 size-3.5" />
                        </span>
                      </Disclosure.Trigger>
                    </Disclosure.Heading>
                    <Disclosure.Content>
                      <div className="px-4 pb-3">
                        <div className="scrollbar max-h-40 overflow-y-auto overscroll-contain rounded-xl bg-background/50 border border-border/50 p-3">
                          <ReleaseNotesContent content={releaseNotes} />
                        </div>
                      </div>
                    </Disclosure.Content>
                  </>
                )}
              </Disclosure>
            )}

            {/* 失败详情与手动下载兜底 */}
            {status === 'error' && (
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <p className="text-xs text-danger/90 break-all line-clamp-2">
                  {errorMessage || t('updater.checkFailed')}
                </p>
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() => openExternalLink(GITHUB_RELEASES_URL)}
                  className="shrink-0"
                >
                  <Icon icon="lucide:external-link" className="size-4" aria-hidden="true" />
                  <span>{t('updater.downloadFromGithub')}</span>
                </Button>
              </div>
            )}
          </>
        )}

        {/* GitHub 仓库入口 */}
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <span className="text-sm font-medium text-foreground">{t('updater.githubRepo')}</span>
          <button
            type="button"
            onClick={() => openExternalLink(GITHUB_REPO_URL)}
            className="inline-flex items-center gap-1.5 text-xs text-foreground-muted hover:text-foreground transition-colors cursor-pointer"
          >
            <span>{GITHUB_REPO}</span>
            <Icon icon="lucide:external-link" className="size-3.5 shrink-0" aria-hidden="true" />
          </button>
        </div>
      </Surface>
    </div>
  );
};
