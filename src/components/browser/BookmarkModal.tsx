import React, { useEffect, useId, useState } from 'react';
import { Button, Input, Modal, useOverlayState } from '@heroui/react';
import { useTranslation } from 'react-i18next';
import { BrowserBookmark } from '@/types/browser';

interface BookmarkModalProps {
  isOpen: boolean;
  bookmark: BrowserBookmark | null;
  defaultTitle?: string;
  defaultUrl?: string;
  onClose: () => void;
  onSubmit: (data: { title: string; url: string; iconUrl?: string }) => Promise<void> | void;
}

/**
 * 添加或编辑收藏站点弹窗
 */
export const BookmarkModal: React.FC<BookmarkModalProps> = ({
  isOpen,
  bookmark,
  defaultTitle = '',
  defaultUrl = '',
  onClose,
  onSubmit,
}) => {
  const { t } = useTranslation();
  const titleInputId = useId();
  const urlInputId = useId();
  const iconInputId = useId();

  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [iconUrl, setIconUrl] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (bookmark) {
      setTitle(bookmark.title);
      setUrl(bookmark.url);
      setIconUrl(bookmark.iconUrl || '');
    } else {
      setTitle(defaultTitle);
      setUrl(defaultUrl);
      setIconUrl('');
    }
  }, [isOpen, bookmark, defaultTitle, defaultUrl]);

  const modalState = useOverlayState({
    isOpen,
    onOpenChange: (open) => {
      if (!open && !isSaving) {
        onClose();
      }
    },
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim() || isSaving) return;
    setIsSaving(true);
    try {
      await onSubmit({
        title: title.trim(),
        url: url.trim(),
        iconUrl: iconUrl.trim() || undefined,
      });
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal state={modalState}>
      <Modal.Backdrop variant="blur">
        <Modal.Container placement="center" size="md" className="px-4 sm:px-6">
          <Modal.Dialog className="bg-surface border border-border rounded-3xl text-foreground p-0 overflow-hidden shadow-floating">
            <Modal.CloseTrigger className="absolute top-5 right-5" />
            <Modal.Header className="px-6 pt-6 pb-4 border-b border-border">
              <Modal.Heading className="text-base font-semibold">
                {bookmark ? t('browser.editBookmark') : t('browser.addBookmark')}
              </Modal.Heading>
            </Modal.Header>

            <form onSubmit={handleSubmit}>
              <Modal.Body className="px-6 py-5 space-y-4">
                <div className="flex flex-col gap-2">
                  <label htmlFor={titleInputId} className="text-sm text-foreground">
                    {t('browser.bookmarkName')}
                  </label>
                  <Input
                    id={titleInputId}
                    autoFocus
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={t('browser.bookmarkNamePlaceholder')}
                    className="w-full"
                  />
                </div>

                <div className="flex flex-col gap-2">
                  <label htmlFor={urlInputId} className="text-sm text-foreground">
                    {t('browser.bookmarkUrl')} <span className="text-danger">*</span>
                  </label>
                  <Input
                    id={urlInputId}
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://example.com"
                    className="w-full"
                    required
                  />
                </div>

                <div className="flex flex-col gap-2">
                  <label htmlFor={iconInputId} className="text-sm text-foreground">
                    {t('browser.bookmarkIconOptional')}
                  </label>
                  <Input
                    id={iconInputId}
                    value={iconUrl}
                    onChange={(e) => setIconUrl(e.target.value)}
                    placeholder={t('browser.bookmarkIconPlaceholder')}
                    className="w-full"
                  />
                </div>
              </Modal.Body>

              <Modal.Footer className="px-6 py-4 border-t border-border flex justify-end gap-2">
                <Button variant="secondary" size="sm" isDisabled={isSaving} onPress={onClose}>
                  {t('common.cancel')}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  type="submit"
                  isDisabled={isSaving || !url.trim()}
                >
                  {t('common.save')}
                </Button>
              </Modal.Footer>
            </form>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
};
