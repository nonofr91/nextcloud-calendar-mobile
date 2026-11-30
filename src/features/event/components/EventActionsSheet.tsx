import React from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from 'expo-router';
import { Copy, Share2 } from 'lucide-react-native';

import { Sheet, Item, Stack } from '@/ui/components';

interface EventActionsSheetProps {
  visible: boolean;
  onClose: () => void;
  onDuplicate: () => void;
  onShare: () => void;
  shareDisabled?: boolean;
  /** L'événement appartient à une série — le fichier partagé contient toute la série. */
  recurring?: boolean;
  /** Subscription externe : partager y enverrait les identifiants Nextcloud au tiers
   * et exporterait tout le flux ; dupliquer une tâche corrompt l'original (VTODO vs VEVENT). */
  shareHidden?: boolean;
  duplicateHidden?: boolean;
}

export function EventActionsSheet({ visible, onClose, onDuplicate, onShare, shareDisabled, recurring, shareHidden, duplicateHidden }: EventActionsSheetProps) {
  const { t } = useTranslation();
  const { colors, spacing } = useTheme();

  return (
    <Sheet visible={visible} onClose={onClose} title={t('event.moreActions')}>
      <Stack gap={spacing.sm} style={{ paddingHorizontal: spacing.xl }}>
        {!duplicateHidden && (
          <Item
            testID="event-action-duplicate"
            title={t('event.duplicateEvent')}
            leading={<Copy size={20} color={colors.primary} />}
            onPress={() => {
              onClose();
              onDuplicate();
            }}
          />
        )}
        {!shareHidden && (
          <Item
            testID="event-action-share"
            title={t('event.shareEvent')}
            description={t(recurring ? 'event.shareEventSeriesDescription' : 'event.shareEventDescription')}
            leading={<Share2 size={20} color={colors.primary} />}
            disabled={shareDisabled}
            onPress={() => {
              onClose();
              onShare();
            }}
          />
        )}
      </Stack>
    </Sheet>
  );
}
