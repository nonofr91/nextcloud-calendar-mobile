import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { useAccountStore } from '@/stores/accountStore';
import { useCalendarStore } from '@/stores/calendarStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { EVENT_OBSERVED_COLUMNS } from '@/database/observedColumns';

import { observeAgendaEventsQuery, observeMonthWidgetEventsQuery } from '../core/readEvents';
import { AGENDA_DAYS } from '../core/buildTimeline';
import { liveActivity } from '../surfaces/liveActivity';
import { registerWidgetBackgroundSync, unregisterWidgetBackgroundSync } from '../sync/backgroundSync';
import { syncWidget } from '../sync/syncWidget';

const REFRESH_MS = 60_000;

export function useWidgetSync(): void {
  const activeAccountId = useAccountStore((s) => s.activeAccountId);
  const calendarApp = useAccountStore((s) => s.capabilities.calendarApp);
  const hiddenCalendarIds = useCalendarStore((s) => s.hiddenCalendarIds);
  const notifDisabledCalendarIds = useCalendarStore((s) => s.notifDisabledCalendarIds);
  const widgetDisabledCalendarIds = useCalendarStore((s) => s.widgetDisabledCalendarIds);
  const showCompletedTasks = useCalendarStore((s) => s.showCompletedTasks);
  const timeFormat = useSettingsStore((s) => s.timeFormat);
  const language = useSettingsStore((s) => s.language);
  const weekStartsOn = useSettingsStore((s) => s.weekStartsOn);
  const backgroundSyncIntervalMinutes = useSettingsStore((s) => s.backgroundSyncIntervalMinutes);
  const prevAccountRef = useRef<string | null | undefined>(undefined);
  const prevIntervalRef = useRef(backgroundSyncIntervalMinutes);

  useEffect(() => {
    if (activeAccountId) void syncWidget();
  }, [
    hiddenCalendarIds,
    notifDisabledCalendarIds,
    widgetDisabledCalendarIds,
    showCompletedTasks,
    activeAccountId,
    calendarApp,
    timeFormat,
    language,
    weekStartsOn,
  ]);

  useEffect(() => {
    const prevAccount = prevAccountRef.current;
    prevAccountRef.current = activeAccountId;
    const accountChanged = prevAccount !== undefined && prevAccount !== activeAccountId;

    if (!activeAccountId) {
      if (accountChanged) void liveActivity.clear().catch(() => undefined);
      void unregisterWidgetBackgroundSync();
      return;
    }

    void (async () => {
      try {
        if (accountChanged) await liveActivity.clear();
        await liveActivity.requestPermission?.();
        await syncWidget();
      } catch {
      }
    })();

    const sub = observeAgendaEventsQuery(activeAccountId, AGENDA_DAYS)
      .observeWithColumns(EVENT_OBSERVED_COLUMNS)
      .subscribe(() => {
        void syncWidget();
      });

    const monthSub = observeMonthWidgetEventsQuery(activeAccountId)
      .observeWithColumns(EVENT_OBSERVED_COLUMNS)
      .subscribe(() => {
        void syncWidget();
      });

    const tick = setInterval(() => {
      void syncWidget();
    }, REFRESH_MS);

    const onAppState = (status: AppStateStatus) => {
      if (status === 'active') void syncWidget();
    };
    const appSub = AppState.addEventListener('change', onAppState);

    return () => {
      sub.unsubscribe();
      monthSub.unsubscribe();
      clearInterval(tick);
      appSub.remove();
    };
  }, [activeAccountId]);

  // Task registration lives in its own effect: rerunning the account effect
  // above on every interval change would re-prompt the notification
  // permission (Android 13+ re-asks users who only declined once).
  // Re-registering a live periodic task resets its schedule, so only pay that
  // cost when the user actually changed the interval — the register call
  // itself skips when a task is already live.
  useEffect(() => {
    if (!activeAccountId) return;
    const intervalChanged = prevIntervalRef.current !== backgroundSyncIntervalMinutes;
    prevIntervalRef.current = backgroundSyncIntervalMinutes;
    void (async () => {
      if (intervalChanged) await unregisterWidgetBackgroundSync();
      await registerWidgetBackgroundSync(backgroundSyncIntervalMinutes);
      // Rapid successive changes start overlapping sequences whose register
      // calls can complete out of order — and registration skips when a task
      // is already live, so a stale interval can win and stick. Re-reading
      // the store makes the last finisher converge on the current value.
      const current = useSettingsStore.getState().backgroundSyncIntervalMinutes;
      if (current !== backgroundSyncIntervalMinutes) {
        await unregisterWidgetBackgroundSync();
        await registerWidgetBackgroundSync(current);
      }
    })();
  }, [activeAccountId, backgroundSyncIntervalMinutes]);
}
