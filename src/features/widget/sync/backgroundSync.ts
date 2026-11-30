import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';

import { syncCalendars, syncVisibleRange } from '@/database/sync';
import { scheduleEventAlerts } from '@/features/notifications/scheduleAlerts';
import { getActiveAccountId, loadAccounts } from '@/services/nextcloud/auth';
import { pushPinsToNative } from '@/services/shared/certPins';

import {useSettingsStore} from '@/stores/settingsStore';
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

// All registration work funnels through a single serialized chain. Overlapping
// async sequences can otherwise complete out of order — and a register call
// skips when a task is already live, so a stale interval could win and stick
// (post-merge review on #55). Each queued job reads the store target at
// execution time, so the final job always converges on the latest choice.
let registrationChain: Promise<void> = Promise.resolve();
let lastAppliedMinutes: number | null = null;

async function applyRegistration(): Promise<void> {
  try {
    const status = await BackgroundTask.getStatusAsync();
    if (status === BackgroundTask.BackgroundTaskStatus.Restricted) return;
    const target = useSettingsStore.getState().backgroundSyncIntervalMinutes ?? DEFAULT_INTERVAL_MINUTES;
    const registered = await TaskManager.isTaskRegisteredAsync(WIDGET_BACKGROUND_TASK);
    if (registered && (lastAppliedMinutes === null || lastAppliedMinutes === target)) {
      // Already correct — or, after a process restart, a live task whose
      // interval we cannot query: trust it rather than reset its schedule on
      // every app open. The only way it could be stale is a process death
      // mid-repair, which the next user change heals.
      return;
    }
    if (registered) {
      await BackgroundTask.unregisterTaskAsync(WIDGET_BACKGROUND_TASK);
    }
    await BackgroundTask.registerTaskAsync(WIDGET_BACKGROUND_TASK, {
      minimumInterval: target,
    });
    lastAppliedMinutes = target;
  } catch (error) {
    if (__DEV__) console.warn('[widget] background sync registration failed', error);
  }
}

export function reconcileWidgetBackgroundSync(): Promise<void> {
  registrationChain = registrationChain.then(applyRegistration);
  return registrationChain;
}

/** Test-only: module state is process-global, specs must not leak it. */
export function resetWidgetBackgroundSyncRegistrationState(): void {
  lastAppliedMinutes = null;
}

export async function unregisterWidgetBackgroundSync(): Promise<void> {
  try {
    if (await TaskManager.isTaskRegisteredAsync(WIDGET_BACKGROUND_TASK)) {
      await BackgroundTask.unregisterTaskAsync(WIDGET_BACKGROUND_TASK);
    }
  } catch {
  }
}
