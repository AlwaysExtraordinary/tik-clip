import React, { useEffect, useState } from 'react';
import { Button, Modal, Switch, useOverlayState } from '@heroui/react';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { useBrowserStore } from '@/stores/browserStore';

/**
 * 外部应用协议确认弹窗（如点击磁力 magnet: / thunder: / ed2k: 链接时确认唤起迅雷等本机客户端）
 */
export const ExternalProtocolModal: React.FC = () => {
  const { t } = useTranslation();
  const { pendingExternalProtocol, confirmExternalProtocol, dismissExternalProtocol } =
    useBrowserStore();
  const [rememberScheme, setRememberScheme] = useState(false);

  useEffect(() => {
    if (pendingExternalProtocol) {
      setRememberScheme(false);
    }
  }, [pendingExternalProtocol]);

  const modalState = useOverlayState({
    isOpen: Boolean(pendingExternalProtocol),
    onOpenChange: (open) => {
      if (!open) {
        dismissExternalProtocol();
      }
    },
  });

  const scheme = pendingExternalProtocol?.scheme ?? '';
  const url = pendingExternalProtocol?.url ?? '';

  return (
    <Modal state={modalState}>
      <Modal.Backdrop variant="blur">
        <Modal.Container placement="center" size="md">
          <Modal.Dialog className="bg-surface border border-border rounded-3xl text-foreground p-0 overflow-hidden shadow-floating">
            <Modal.CloseTrigger className="absolute top-4 right-4" />
            <Modal.Header className="px-6 pt-5 pb-3 border-b border-border/70">
              <div className="flex items-center gap-2.5">
                <span className="size-8 rounded-xl bg-accent/15 text-accent flex items-center justify-center shrink-0">
                  <Icon icon="lucide:external-link" className="size-4" aria-hidden="true" />
                </span>
                <Modal.Heading className="text-base font-semibold">
                  {t('browser.openExternalAppTitle')}
                </Modal.Heading>
              </div>
            </Modal.Header>

            <Modal.Body className="px-6 py-4 space-y-3.5">
              <p className="text-sm text-foreground leading-relaxed">
                {t('browser.openExternalAppDesc', { scheme })}
              </p>

              <div className="rounded-xl bg-background/70 border border-border/70 px-3 py-2.5 text-xs text-foreground-muted break-all max-h-24 overflow-y-auto scrollbar select-text">
                {url}
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-xs text-foreground-muted">
                  {t('browser.rememberProtocol', { scheme })}
                </span>
                <Switch
                  size="sm"
                  isSelected={rememberScheme}
                  onChange={setRememberScheme}
                  aria-label={t('browser.rememberProtocol', { scheme })}
                >
                  <Switch.Content>
                    <Switch.Control>
                      <Switch.Thumb />
                    </Switch.Control>
                  </Switch.Content>
                </Switch>
              </div>
            </Modal.Body>

            <Modal.Footer className="px-6 py-3.5 border-t border-border/70 flex justify-end gap-2">
              <Button variant="secondary" size="sm" onPress={dismissExternalProtocol}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onPress={() => confirmExternalProtocol(rememberScheme)}
              >
                {t('browser.openExternalAppConfirm')}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
};
