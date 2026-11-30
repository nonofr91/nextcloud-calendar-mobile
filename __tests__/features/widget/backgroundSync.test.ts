const mockPushPins = jest.fn();
const mockGetActiveAccountId = jest.fn<Promise<string | null>, []>();
const mockLoadAccounts = jest.fn<Promise<{ id: string }[]>, []>();
const mockSyncCalendars = jest.fn(async () => []);
const mockSyncVisibleRange = jest.fn(async () => {});
const mockSyncWidget = jest.fn(async () => {});
const mockScheduleEventAlerts = jest.fn(async () => {});

jest.mock('@/services/shared/certPins', () => ({
  pushPinsToNative: () => mockPushPins(),
}));

jest.mock('@/services/nextcloud/auth', () => ({
  getActiveAccountId: () => mockGetActiveAccountId(),
  loadAccounts: () => mockLoadAccounts(),
}));

jest.mock('@/database/sync', () => ({
  syncCalendars: () => mockSyncCalendars(),
  syncVisibleRange: () => mockSyncVisibleRange(),
}));

jest.mock('@/features/notifications/scheduleAlerts', () => ({
  scheduleEventAlerts: () => mockScheduleEventAlerts(),
}));

jest.mock('@/features/widget/sync/syncWidget', () => ({
  syncWidget: () => mockSyncWidget(),
}));

jest.mock('expo-task-manager', () => ({
  defineTask: jest.fn(),
  isTaskRegisteredAsync: jest.fn(async () => false),
}));

jest.mock('expo-background-task', () => ({
  BackgroundTaskResult: { Success: 1, Failed: 2 },
  BackgroundTaskStatus: { Restricted: 2 },
  getStatusAsync: jest.fn(async () => 1),
  registerTaskAsync: jest.fn(async () => {}),
  unregisterTaskAsync: jest.fn(async () => {}),
}));

import { runBackgroundWidgetSync, reconcileWidgetBackgroundSync } from '@/features/widget/sync/backgroundSync';
import { useSettingsStore } from '@/stores/settingsStore';
import { useAccountStore } from '@/stores/accountStore';
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';

describe('runBackgroundWidgetSync', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetActiveAccountId.mockResolvedValue('acc-1');
    mockLoadAccounts.mockResolvedValue([{ id: 'acc-1' }]);
  });

  it('pushes stored cert pins to the native TLS module before fetching', async () => {
    await runBackgroundWidgetSync();
    expect(mockPushPins).toHaveBeenCalledTimes(1);
  });

  it('still pushes pins when no account is configured', async () => {
    mockGetActiveAccountId.mockResolvedValue(null);
    await runBackgroundWidgetSync();
    expect(mockPushPins).toHaveBeenCalledTimes(1);
    expect(mockSyncCalendars).not.toHaveBeenCalled();
  });

  it('runs the visible-range sync and widget refresh when account exists', async () => {
    await runBackgroundWidgetSync();
    expect(mockSyncCalendars).toHaveBeenCalledTimes(1);
    expect(mockSyncWidget).toHaveBeenCalledTimes(1);
    expect(mockScheduleEventAlerts).toHaveBeenCalledTimes(1);
  });
});


describe('reconcileWidgetBackgroundSync — stateful fake scheduler', () => {
  // The native scheduler is modeled for real: register/unregister mutate its
  // state, and each operation carries a controllable async delay so tests can
  // edit settings WHILE a job is in flight — the only way to prove the
  // serialization, not just the outcome.
  let taskLive: boolean;
  let liveInterval: number | null;
  let opDelayMs: number;
  let concurrentOps: number;
  let maxConcurrentOps: number;

  const slow = async () => {
    concurrentOps += 1;
    maxConcurrentOps = Math.max(maxConcurrentOps, concurrentOps);
    await new Promise((r) => setTimeout(r, opDelayMs));
    concurrentOps -= 1;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    taskLive = false;
    liveInterval = null;
    opDelayMs = 0;
    concurrentOps = 0;
    maxConcurrentOps = 0;
    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 15, backgroundSyncAppliedMinutes: null });
    useAccountStore.setState({ activeAccountId: 'acc-1' });
    (TaskManager.isTaskRegisteredAsync as jest.Mock).mockImplementation(async () => {
      await slow();
      return taskLive;
    });
    (BackgroundTask.registerTaskAsync as jest.Mock).mockImplementation(async (_n: string, opts: { minimumInterval: number }) => {
      await slow();
      taskLive = true;
      liveInterval = opts.minimumInterval;
    });
    (BackgroundTask.unregisterTaskAsync as jest.Mock).mockImplementation(async () => {
      await slow();
      taskLive = false;
      liveInterval = null;
    });
  });

  afterEach(() => { jest.useRealTimers(); });

  async function drain(promise: Promise<void>) {
    // Chain jobs wait on fake-timer delays — advance until everything settles.
    for (let i = 0; i < 20; i++) {
      await jest.advanceTimersByTimeAsync(50);
    }
    await promise;
  }

  it('registers at the store interval when no task is live', async () => {
    await drain(reconcileWidgetBackgroundSync());
    expect(taskLive).toBe(true);
    expect(liveInterval).toBe(15);
    expect(useSettingsStore.getState().backgroundSyncAppliedMinutes).toBe(15);
  });

  it('applies an interval change even after a cold start with a live task', async () => {
    // Regression for the round-3 🔴: the native task survived from a previous
    // process at the OLD interval — persisted bookkeeping is consistent with
    // it, so the first reconcile skips. But the user edit MUST apply.
    taskLive = true;
    liveInterval = 15;
    useSettingsStore.setState({ backgroundSyncAppliedMinutes: 15 });

    await drain(reconcileWidgetBackgroundSync());
    expect(liveInterval).toBe(15);
    expect(BackgroundTask.registerTaskAsync).not.toHaveBeenCalled();

    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 60 });
    await drain(reconcileWidgetBackgroundSync());
    expect(liveInterval).toBe(60);
    expect(useSettingsStore.getState().backgroundSyncAppliedMinutes).toBe(60);
  });

  it('heals a process death mid-repair on the next plain reconcile', async () => {
    // Death after the unregister but before the register: no live task,
    // bookkeeping still claims the old interval. appliedMinutes is only ever
    // written after a successful registration, so a live task can never
    // diverge from it through the app's own operations — the reachable drift
    // is the missing task, and it self-heals.
    taskLive = false;
    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 30, backgroundSyncAppliedMinutes: 15 });
    await drain(reconcileWidgetBackgroundSync());
    expect(taskLive).toBe(true);
    expect(liveInterval).toBe(30);
    expect(useSettingsStore.getState().backgroundSyncAppliedMinutes).toBe(30);
  });

  it('re-registers once for installs upgrading from pre-bookkeeping versions', async () => {
    // Migration: a live task exists but no appliedMinutes was ever persisted.
    // One schedule reset on upgrade, then steady state.
    taskLive = true;
    liveInterval = 15;
    useSettingsStore.setState({ backgroundSyncAppliedMinutes: null });
    await drain(reconcileWidgetBackgroundSync());
    expect(liveInterval).toBe(15);
    expect(useSettingsStore.getState().backgroundSyncAppliedMinutes).toBe(15);
    (BackgroundTask.registerTaskAsync as jest.Mock).mockClear();
    await drain(reconcileWidgetBackgroundSync());
    expect(BackgroundTask.registerTaskAsync).not.toHaveBeenCalled();
  });

  it('serializes native operations — never two in flight at once', async () => {
    opDelayMs = 30;
    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 30 });
    const p1 = reconcileWidgetBackgroundSync();
    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 60 });
    const p2 = reconcileWidgetBackgroundSync();
    await drain(Promise.all([p1, p2]).then(() => undefined));
    expect(maxConcurrentOps).toBe(1);
    expect(liveInterval).toBe(60);
  });

  it('converges when the user edits while jobs are still in flight', async () => {
    opDelayMs = 30;
    const p1 = reconcileWidgetBackgroundSync();
    // Edit lands while the first job is still executing — before the round-2
    // serialized design this is exactly the interleaving that lost updates.
    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 60 });
    const p2 = reconcileWidgetBackgroundSync();
    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 30 });
    const p3 = reconcileWidgetBackgroundSync();
    await drain(Promise.all([p1, p2, p3]).then(() => undefined));
    expect(taskLive).toBe(true);
    expect(liveInterval).toBe(30);
  });

  it('unregisters through the chain when the last account is removed', async () => {
    await drain(reconcileWidgetBackgroundSync());
    expect(taskLive).toBe(true);

    // Account removal and a queued registration race — the chain must order them.
    useAccountStore.setState({ activeAccountId: null });
    const removal = reconcileWidgetBackgroundSync();
    await drain(removal);
    expect(taskLive).toBe(false);
    expect(useSettingsStore.getState().backgroundSyncAppliedMinutes).toBeNull();
  });

  it('does not re-register while the account is gone', async () => {
    useAccountStore.setState({ activeAccountId: null });
    await drain(reconcileWidgetBackgroundSync());
    expect(taskLive).toBe(false);
    expect(BackgroundTask.registerTaskAsync).not.toHaveBeenCalled();
  });
});
