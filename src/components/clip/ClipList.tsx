import React from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { Clip } from '@/types/clip';
import { ClipItem } from '@/components/clip/ClipItem';

interface ClipListProps {
  clips: Clip[];
  editingClipId?: string | null;
  onStartEdit: (clip: Clip) => void;
  onDeleteClip: (clip: Clip) => void;
}

export const ClipList: React.FC<ClipListProps> = ({
  clips,
  editingClipId,
  onStartEdit,
  onDeleteClip,
}) => {
  const { t } = useTranslation();

  if (clips.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/60 bg-background/40 px-4 py-8 text-center text-foreground-muted">
        <span
          aria-hidden="true"
          className="mb-2.5 flex size-9 items-center justify-center rounded-xl bg-background text-foreground-muted/80"
        >
          <Icon icon="lucide:scissors" className="size-4" />
        </span>
        <p className="text-xs font-medium text-foreground/80">{t('clipList.noClips')}</p>
        <p className="mt-1 text-[11px] opacity-75">{t('clipList.noClipsHint')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-2 pb-1">
      {clips.map((clip) => (
        <ClipItem
          key={clip.id}
          clip={clip}
          isEditing={clip.id === editingClipId}
          onStartEdit={onStartEdit}
          onDelete={onDeleteClip}
        />
      ))}
    </div>
  );
};
