import dayjs from 'dayjs';

export function syncStatusLabel(
  lastSyncAt: number | null,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string | null {
  if (!lastSyncAt) return null;
  const elapsed = Date.now() - lastSyncAt;
  if (elapsed < 60_000) return t('calendar.lastSyncedJustNow');
  if (elapsed < 3_600_000) return t('calendar.lastSyncedMinutes', { count: Math.floor(elapsed / 60_000) });
  return t('calendar.lastSyncedAt', { time: dayjs(lastSyncAt).format('HH:mm') });
}
