import { Pressable } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from 'expo-router';
import { useSyncStatusStore } from '@/services/shared/syncStatusStore';
import { Stack, Typography } from '@/ui/components';

export function SyncErrorBanner({ onRetry }: { onRetry: () => void }) {
  const syncFailed = useSyncStatusStore((s) => s.syncFailed);
  const { colors, spacing } = useTheme();
  const { t } = useTranslation();
  if (!syncFailed) return null;
  return (
    <Pressable onPress={onRetry} accessibilityRole="button" accessibilityLabel={t('calendar.syncError')} testID="sync-error-banner">
      <Stack direction="horizontal" vAlign="center" hAlign="center" padding={[spacing.md, spacing.xs]} backgroundColor={colors.danger}>
        <Typography variant="caption" color="light" weight="600" nowrap style={{ fontSize: 12 }}>
          {t('calendar.syncError')}
        </Typography>
      </Stack>
    </Pressable>
  );
}
