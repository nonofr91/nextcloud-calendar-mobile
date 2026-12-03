import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';

import { syncCalendars, syncVisibleRange } from '@/database/sync';
import { hydratePendingDeletionGuards } from '@/features/event/utils/pendingDeletionReplay';
import { scheduleEventAlerts } from '@/features/notifications/scheduleAlerts';
import { getActiveAccountId, loadAccounts } from '@/services/nextcloud/auth';
import { pushPinsToNative } from '@/services/shared/certPins';

import {useSettingsStore} from '@/stores/settingsStore';
import { useAccountStore } from '@/stores/accountStore';
import i18n from '@/utils/i18n';

import { syncWidget } from './syncWidget';

export const WIDGET_BACKGROUND_TASK = 'widget-agenda-refresh';

const DEFAULT_INTERVAL_MINUTES = 15;

const WINDOW_DAYS = 7;

export async function runBackgroundWidgetSync(now: Date = new Date()): Promise<void> {
  pushPinsToNative();

  const accountId = await getActiveAccountId();
  if (!accountId) return;

  const account = (await loadAccounts()).find((a) => a.id === accountId);
  if (!account) return;

  await hydratePendingDeletionGuards();

  // Headless context: the global i18n still sits at the device default.
  i18n.changeLanguage(useSettingsStore.getState().language);

  const calendars = await syncCalendars(account);
  if (calendars.length > 0) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + WINDOW_DAYS);
    await syncVisibleRange(account, calendars, start, end, false);
  }

  await syncWidget(now);
  await scheduleEventAlerts(now);
}

TaskManager.defineTask(WIDGET_BACKGROUND_TASK, async () => {
  try {
    await runBackgroundWidgetSync();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch (error) {
    if (__DEV__) console.warn('[widget] background sync failed', error);
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

// All scheduler mutations funnel through a single serialized chain. Overlapping
// async sequences can otherwise complete out of order — and a register call
// skips when a task is already live, so a stale interval could win and stick
// (post-merge review on #55). Each queued job reads the store target at
// execution time, so the final job always converges on the latest choice.
//
// Expo persists the registration options atomically with the native
// registration (SharedPreferences on Android, the EXTaskService registry on
// iOS) — they survive process death mid-sequence, unlike any JS-side copy, so
// `getTaskOptionsAsync` is the source of truth for drift detection. A live
// task whose interval already matches is NEVER touched: an unnecessary
// unregister+register cycle is not just noise — on iOS the asynchronous
// cancellation can land after the replacement submission and kill it, leaving
// background sync stopped (review round 4 on #57).
let registrationChain: Promise<void> = Promise.resolve();

async function applyRegistration(): Promise<void> {
  try {
    const status = await BackgroundTask.getStatusAsync();
    if (status === BackgroundTask.BackgroundTaskStatus.Restricted) return;
    const target = useSettingsStore.getState().backgroundSyncIntervalMinutes ?? DEFAULT_INTERVAL_MINUTES;
    const hasAccount = useAccountStore.getState().activeAccountId != null;
    const registered = await TaskManager.isTaskRegisteredAsync(WIDGET_BACKGROUND_TASK);

    if (!hasAccount) {
      // Last account removed — the task must not fire without data to sync.
      if (registered) {
        await BackgroundTask.unregisterTaskAsync(WIDGET_BACKGROUND_TASK);
      }
      return;
    }

    if (registered) {
      const options = await TaskManager.getTaskOptionsAsync<{ minimumInterval?: number }>(
        WIDGET_BACKGROUND_TASK
      );
      if (Number(options?.minimumInterval) === target) return;
      await BackgroundTask.unregisterTaskAsync(WIDGET_BACKGROUND_TASK);
    }
    await BackgroundTask.registerTaskAsync(WIDGET_BACKGROUND_TASK, {
      minimumInterval: target,
    });
  } catch (error) {
    if (__DEV__) console.warn('[widget] background sync registration failed', error);
  }
}

export function reconcileWidgetBackgroundSync(): Promise<void> {
  registrationChain = registrationChain.then(applyRegistration);
  return registrationChain;
}

