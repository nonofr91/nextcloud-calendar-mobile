import { useTranslation } from 'react-i18next';

import { useSettingsStore } from '@/stores/settingsStore';
import { useSyncStatusStore } from '@/services/shared/syncStatusStore';
import { syncStatusLabel } from '@/features/calendar/utils/syncStatusLabel';
import { SettingsPage } from '@/features/settings/components/SettingsPage';
import { useTheme } from 'expo-router';

import { Button, Chip, Stack, Typography } from '@/ui/components';
import type { BackgroundSyncInterval, ForegroundSyncInterval } from '@/stores/settingsStore';

const FOREGROUND_OPTIONS: readonly ForegroundSyncInterval[] = [0, 15, 30, 60];
const BACKGROUND_OPTIONS: readonly BackgroundSyncInterval[] = [15, 30, 60];

export default function SyncSettingsScreen() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const cardOuter = { marginHorizontal: spacing.lg, marginBottom: spacing.md };
  const foreground = useSettingsStore((s) => s.foregroundSyncIntervalMinutes);
  const setForeground = useSettingsStore((s) => s.setForegroundSyncIntervalMinutes);
  const background = useSettingsStore((s) => s.backgroundSyncIntervalMinutes);
  const setBackground = useSettingsStore((s) => s.setBackgroundSyncIntervalMinutes);
  const lastSyncAt = useSyncStatusStore((s) => s.lastSyncAt);
  const syncFailed = useSyncStatusStore((s) => s.syncFailed);
  const requestRefresh = useSyncStatusStore((s) => s.requestRefresh);

  const intervalLabel = (minutes: number) =>
    minutes === 0
      ? t('settings.sync.intervalNever')
      : minutes >= 60
        ? t('settings.sync.intervalHours', { count: minutes / 60 })
        : t('settings.sync.intervalMinutes', { count: minutes });

  const statusLabel = syncStatusLabel(lastSyncAt, t) ?? t('settings.sync.neverSynced');

  return (
    <SettingsPage title={t('settings.sync.title')}>
      <Stack card gap={spacing.md} padding={spacing.lg} hAlign="stretch" style={cardOuter}>
        <Typography variant="body1">{t('settings.sync.statusTitle')}</Typography>
        <Typography
          variant="body2"
          color={syncFailed ? 'danger' : 'secondary'}
          testID="sync-settings-status"
        >
          {syncFailed ? t('calendar.syncError') : statusLabel}
        </Typography>
        <Button
          variant="primary"
          title={t('settings.sync.syncNow')}
          testID="sync-settings-sync-now"
          onPress={requestRefresh}
        />
      </Stack>

      <Stack card gap={spacing.md} padding={spacing.lg} hAlign="stretch" style={cardOuter}>
        <Typography variant="body1">{t('settings.sync.autoRefreshTitle')}</Typography>
        <Typography variant="caption" color="secondary">
          {t('settings.sync.autoRefreshDescription')}
        </Typography>
        {/* 4 options never fit one row in every language (« Jamais », « 30 Min. »…)
            — deterministic 2×2 grid instead of truncation. */}
        {[FOREGROUND_OPTIONS.slice(0, 2), FOREGROUND_OPTIONS.slice(2)].map((row, i) => (
          <Stack key={i} direction="horizontal" gap={spacing.sm}>
            {row.map((minutes) => (
              <Chip
                key={minutes}
                testID={`sync-settings-foreground-${minutes}`}
                fullWidth
                active={foreground === minutes}
                onPress={() => setForeground(minutes)}
              >
                {intervalLabel(minutes)}
              </Chip>
            ))}
          </Stack>
        ))}
      </Stack>

      <Stack card gap={spacing.md} padding={spacing.lg} hAlign="stretch" style={cardOuter}>
        <Typography variant="body1">{t('settings.sync.backgroundTitle')}</Typography>
        <Typography variant="caption" color="secondary">
          {t('settings.sync.backgroundDescription')}
        </Typography>
        <Stack direction="horizontal" gap={spacing.sm}>
          {BACKGROUND_OPTIONS.map((minutes) => (
            <Chip
              key={minutes}
              testID={`sync-settings-background-${minutes}`}
              fullWidth
              active={background === minutes}
              onPress={() => setBackground(minutes)}
            >
              {intervalLabel(minutes)}
            </Chip>
          ))}
        </Stack>
      </Stack>
    </SettingsPage>
  );
}
