import { useEffect } from 'react';
import { AppState } from 'react-native';

import { useSyncStatusStore } from '@/services/shared/syncStatusStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useAccountStore } from '@/stores/accountStore';

/**
 * Periodic quiet re-sync while the app is in the foreground. Events created
 * elsewhere (web, another device) otherwise only appear on navigation or
 * manual refresh. The tick bumps `autoSyncNonce`, which re-runs the sync
 * effect without forcing and without the user-refresh spinner — per-calendar
 * throttle and delta tokens keep it cheap.
 */
export function useForegroundAutoSync(): void {
  const intervalMinutes = useSettingsStore((s) => s.foregroundSyncIntervalMinutes);
  const activeAccountId = useAccountStore((s) => s.activeAccountId);

  useEffect(() => {
    if (!intervalMinutes || !activeAccountId) return;
    const ms = intervalMinutes * 60 * 1000;
    const id = setInterval(() => {
      if (AppState.currentState === 'active') {
        useSyncStatusStore.getState().requestAutoSync();
      }
    }, ms);
    return () => clearInterval(id);
  }, [intervalMinutes, activeAccountId]);
}
