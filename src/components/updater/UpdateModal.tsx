/**
 * @file UpdateModal.tsx
 * @description 应用更新详情与进度弹窗：展示新版本更新说明、下载/安装进度与重启操作
 */

import React from 'react';
import { Icon } from '@iconify/react';
import { Button, Modal, ProgressBar, useOverlayState } from '@heroui/react';
import { useTranslation } from 'react-i18next';
import { isTauri } from '@/services/fileSystem';
import {
  formatBytes,
  getDownloadPercent,
  GITHUB_RELEASES_URL,
  openExternalLink,
  useUpdaterStore,
} from '@/stores/updaterStore';
import { ReleaseNotesContent } from './ReleaseNotesContent';
import appLogoDark from '@/assets/svg/tik-clip.svg';
import appLogoLight from '@/assets/svg/tik-clip-white.svg';

export const UpdateModal: React.FC = () => {
  const { t } = useTranslation();
  const {
    currentVersion,
    status,
    availableVersion,
    releaseNotes,
    isFetchingReleaseNotes,
    downloadedBytes,
    totalBytes,
    errorMessage,
    isUpdateModalOpen,
    closeUpdateModal,
    downloadAndInstallUpdate,
    relaunchApp,
  } = useUpdaterStore();

  const modalState = useOverlayState({
    isOpen: isUpdateModalOpen,
    onOpenChange: (open) => {
      if (!open) {
        closeUpdateModal();
      }
    },
  });

  const inTauri = isTauri();
  const downloadPercent = getDownloadPercent(downloadedBytes, totalBytes);
  const isBusy = status === 'downloading' || status === 'installing';

  return (
    <Modal state={modalState}>
      <Modal.Backdrop variant="blur">
        <Modal.Container placement="center" className={inTauri ? 'pt-8 sm:pt-12' : undefined}>
          <Modal.Dialog className="w-full max-w-md bg-surface border border-border rounded-3xl p-5 shadow-floating text-foreground flex flex-col gap-4">
            {/* 头部：应用图标、标题与版本号对比 */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="size-10 rounded-xl overflow-hidden shadow-subtle shrink-0">
                  <img
                    src={appLogoDark}
                    alt="TikClip"
                    className="size-full object-cover dark:hidden"
                  />
                  <img
                    src={appLogoLight}
                    alt="TikClip"
                    className="size-full object-cover hidden dark:block"
                  />
                </div>
                <div className="flex flex-col min-w-0">
                  <Modal.Heading className="text-base font-semibold text-foreground truncate">
                    {t('updater.modalTitle')}
                  </Modal.Heading>
                  <span className="text-xs text-foreground-muted tabular-nums truncate">
                    {`v${currentVersion} → v${availableVersion ?? currentVersion}`}
                  </span>
                </div>
              </div>
              <Modal.CloseTrigger className="static shrink-0" />
            </div>

            {/* 更新说明内容区 */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-foreground">
                  {t('updater.releaseNotes')}
                </span>
                {isFetchingReleaseNotes && (
                  <Icon
                    icon="lucide:loader-2"
                    className="size-3.5 animate-spin text-foreground-muted"
                    aria-hidden="true"
                  />
                )}
              </div>
              <div className="scrollbar max-h-56 overflow-y-auto overscroll-contain rounded-xl bg-background/60 border border-border/60 p-3.5 text-xs leading-relaxed text-foreground-muted">
                {releaseNotes ? (
                  <ReleaseNotesContent content={releaseNotes} />
                ) : (
                  <span>{t('updater.noReleaseNotes')}</span>
                )}
              </div>
            </div>

            {/* 下载与安装进度 */}
            {isBusy && (
              <div className="space-y-2">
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
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-center justify-between text-xs text-foreground-muted tabular-nums"
                >
                  <span>
                    {status === 'installing'
                      ? t('updater.installing')
                      : totalBytes
                        ? t('updater.downloadingProgress', { percent: downloadPercent })
                        : t('updater.downloading')}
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

            {/* 就绪重启提示 */}
            {status === 'ready' && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-2 rounded-xl bg-accent/10 border border-accent/20 px-3 py-2.5 text-xs text-accent"
              >
                <Icon icon="lucide:check" className="size-4 shrink-0" aria-hidden="true" />
                <span>{t('updater.readyToRestart')}</span>
              </div>
            )}

            {/* 错误提示与手动下载链接 */}
            {status === 'error' && (
              <div className="rounded-xl bg-danger/10 border border-danger/20 px-3 py-2.5 space-y-1.5">
                <p className="text-xs text-danger break-all">
                  {errorMessage || t('updater.updateFailed')}
                </p>
                <button
                  type="button"
                  onClick={() => openExternalLink(GITHUB_RELEASES_URL)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-danger hover:underline cursor-pointer"
                >
                  <span>{t('updater.downloadFromGithub')}</span>
                  <Icon icon="lucide:external-link" className="size-3" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* 底部操作按钮 */}
            <div className="flex items-center justify-end gap-2 pt-1">
              {status === 'downloading' ? (
                <Button size="sm" variant="secondary" onPress={closeUpdateModal}>
                  {t('updater.downloadInBackground')}
                </Button>
              ) : status === 'installing' ? (
                <Button size="sm" variant="primary" isDisabled>
                  <Icon
                    icon="lucide:loader-2"
                    className="size-3.5 animate-spin"
                    aria-hidden="true"
                  />
                  <span>{t('updater.installing')}</span>
                </Button>
              ) : status === 'ready' ? (
                <>
                  <Button size="sm" variant="secondary" onPress={closeUpdateModal}>
                    {t('updater.restartLater')}
                  </Button>
                  <Button size="sm" variant="primary" onPress={relaunchApp}>
                    <Icon icon="lucide:rotate-cw" className="size-3.5" aria-hidden="true" />
                    <span>{t('updater.restartNow')}</span>
                  </Button>
                </>
              ) : (
                <>
                  <Button size="sm" variant="secondary" onPress={closeUpdateModal}>
                    {t('updater.later')}
                  </Button>
                  <Button size="sm" variant="primary" onPress={downloadAndInstallUpdate}>
                    <span>{status === 'error' ? t('updater.retry') : t('updater.updateNow')}</span>
                  </Button>
                </>
              )}
            </div>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
};
