import React from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from 'expo-router';
import { CalendarClock, CalendarDays, CalendarRange } from 'lucide-react-native';

import { Sheet, Item, Typography, Stack } from '@/ui/components';
import type { RecurrenceEditScope } from '@/types';

interface RecurrenceScopeSheetProps {
  visible: boolean;
  /** Titre contextualisé — ex. « Modifier l'événement » ou « Supprimer l'événement ». */
  title: string;
  onSelect: (scope: RecurrenceEditScope) => void;
  onClose: () => void;
}

export function RecurrenceScopeSheet({ visible, title, onSelect, onClose }: RecurrenceScopeSheetProps) {
  const { t } = useTranslation();
  const { colors, spacing } = useTheme();

  const pick = (scope: RecurrenceEditScope) => {
    onClose();
    onSelect(scope);
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <Stack gap={spacing.sm} style={{ paddingHorizontal: spacing.xl }}>
        <Typography variant="body2" color="secondary">
          {t('event.recurrenceScopeMessage')}
        </Typography>
        <Item
          testID="scope-this"
          title={t('event.scopeThisOnly')}
          leading={<CalendarClock size={20} color={colors.primary} />}
          onPress={() => pick('this')}
        />
        <Item
          testID="scope-this-and-following"
          title={t('event.scopeThisAndFollowingBtn')}
          leading={<CalendarRange size={20} color={colors.primary} />}
          onPress={() => pick('thisAndFollowing')}
        />
        <Item
          testID="scope-all"
          title={t('event.scopeAllEvents')}
          leading={<CalendarDays size={20} color={colors.primary} />}
          onPress={() => pick('all')}
        />
      </Stack>
    </Sheet>
  );
}
