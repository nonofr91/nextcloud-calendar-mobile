const mockPushPins = jest.fn();
const mockGetActiveAccountId = jest.fn<Promise<string | null>, []>();
const mockLoadAccounts = jest.fn<Promise<{ id: string }[]>, []>();
const mockSyncCalendars = jest.fn(async () => []);
const mockSyncVisibleRange = jest.fn(async () => {});
const mockSyncWidget = jest.fn(async () => {});
const mockScheduleEventAlerts = jest.fn(async () => {});
const mockHydratePendingDeletionGuards = jest.fn(async () => {});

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

jest.mock('@/features/event/utils/pendingDeletionReplay', () => ({
  hydratePendingDeletionGuards: () => mockHydratePendingDeletionGuards(),
}));

jest.mock('expo-task-manager', () => ({
  defineTask: jest.fn(),
  isTaskRegisteredAsync: jest.fn(async () => false),
  getTaskOptionsAsync: jest.fn(async () => null),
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
    expect(mockHydratePendingDeletionGuards).toHaveBeenCalledTimes(1);
    expect(mockHydratePendingDeletionGuards.mock.invocationCallOrder[0])
      .toBeLessThan(mockSyncCalendars.mock.invocationCallOrder[0]);
    expect(mockSyncCalendars).toHaveBeenCalledTimes(1);
    expect(mockSyncWidget).toHaveBeenCalledTimes(1);
    expect(mockScheduleEventAlerts).toHaveBeenCalledTimes(1);
  });
});


describe('reconcileWidgetBackgroundSync — stateful fake scheduler', () => {
  // The native scheduler is modeled for real: register/unregister mutate its
  // state, getTaskOptionsAsync reads back whatever the live registration
  // carries (as Expo's persisted registry does), and each operation carries a
  // controllable async delay so tests can edit settings WHILE a job is in
  // flight — the only way to prove the serialization, not just the outcome.
  let taskLive: boolean;
  let liveInterval: number | null;
  let registerHistory: number[];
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
    registerHistory = [];
    opDelayMs = 0;
    concurrentOps = 0;
    maxConcurrentOps = 0;
    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 15 });
    useAccountStore.setState({ activeAccountId: 'acc-1' });
    (TaskManager.isTaskRegisteredAsync as jest.Mock).mockImplementation(async () => {
      await slow();
      return taskLive;
    });
    (TaskManager.getTaskOptionsAsync as jest.Mock).mockImplementation(async () => {
      await slow();
      return taskLive ? { minimumInterval: liveInterval } : null;
    });
    (BackgroundTask.registerTaskAsync as jest.Mock).mockImplementation(async (_n: string, opts: { minimumInterval: number }) => {
      await slow();
      taskLive = true;
      liveInterval = opts.minimumInterval;
      registerHistory.push(opts.minimumInterval);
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
  });

  it('never touches a live task whose interval already matches', async () => {
    // Migration steady state — and the round-4 🔴 regression: an unnecessary
    // unregister+register cycle on iOS can see the asynchronous cancellation
    // land after the replacement submission and kill it. A matching task must
    // not be re-registered, ever. This test fails with the round-3 design,
    // which re-registered once because its bookkeeping started empty.
    taskLive = true;
    liveInterval = 15;
    await drain(reconcileWidgetBackgroundSync());
    expect(BackgroundTask.registerTaskAsync).not.toHaveBeenCalled();
    expect(BackgroundTask.unregisterTaskAsync).not.toHaveBeenCalled();
    expect(liveInterval).toBe(15);
  });

  it('applies an interval change after a cold start with a live task', async () => {
    // Regression for the round-3 🔴: the native task survived from a previous
    // process at the OLD interval. The user edit MUST re-register — the drift
    // is detected from the native options, not from in-memory bookkeeping.
    taskLive = true;
    liveInterval = 15;
    await drain(reconcileWidgetBackgroundSync());
    expect(liveInterval).toBe(15);

    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 60 });
    await drain(reconcileWidgetBackgroundSync());
    expect(liveInterval).toBe(60);
  });

  it('heals drift when the live interval diverges from the target', async () => {
    // Reachable drift: process death after the settings write but before the
    // registration chain ran — settings say 30, the native task still carries 15.
    taskLive = true;
    liveInterval = 15;
    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 30 });
    await drain(reconcileWidgetBackgroundSync());
    expect(liveInterval).toBe(30);
  });

  it('heals a process death mid-repair on the next plain reconcile', async () => {
    // Death after the unregister but before the register: no live task at all.
    taskLive = false;
    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 30 });
    await drain(reconcileWidgetBackgroundSync());
    expect(taskLive).toBe(true);
    expect(liveInterval).toBe(30);
  });

  it('re-registers when the persisted native options are unreadable', async () => {
    // A live task whose options cannot be read back cannot be confirmed to
    // match — re-registration is the only safe repair.
    taskLive = true;
    liveInterval = 15;
    (TaskManager.getTaskOptionsAsync as jest.Mock).mockImplementation(async () => null);
    await drain(reconcileWidgetBackgroundSync());
    expect(BackgroundTask.registerTaskAsync).toHaveBeenCalledTimes(1);
    expect(liveInterval).toBe(15);
    // Steady state once options are readable again.
    (BackgroundTask.registerTaskAsync as jest.Mock).mockClear();
    (TaskManager.getTaskOptionsAsync as jest.Mock).mockImplementation(async () => ({ minimumInterval: 15 }));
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

  it('converges when the edit lands after the in-flight job captured its target', async () => {
    // Round-4 test-design finding: edits issued synchronously with the
    // reconcile calls all land BEFORE the first job reads its target — such a
    // test passes even without serialization. Here the edit is issued while
    // job 1 is inside a slow native operation, target already captured as 15:
    // job 1 applies a stale value and the queued job must repair it.
    opDelayMs = 30;
    const p1 = reconcileWidgetBackgroundSync();
    await jest.advanceTimersByTimeAsync(10);
    // Job 1 has read target=15 and is inside the slow isTaskRegistered call.
    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 60 });
    const p2 = reconcileWidgetBackgroundSync();
    await drain(Promise.all([p1, p2]).then(() => undefined));
    expect(maxConcurrentOps).toBe(1);
    // The stale interval was really applied by job 1, then repaired — without
    // convergence the final state would stick at 15.
    expect(registerHistory).toEqual([15, 60]);
    expect(liveInterval).toBe(60);
  });

  it('unregisters through the chain when the last account is removed', async () => {
    await drain(reconcileWidgetBackgroundSync());
    expect(taskLive).toBe(true);

    // Account removal and a queued registration race — the chain must order them.
    useAccountStore.setState({ activeAccountId: null });
    const removal = reconcileWidgetBackgroundSync();
    await drain(removal);
    expect(taskLive).toBe(false);
  });

  it('does not re-register while the account is gone', async () => {
    useAccountStore.setState({ activeAccountId: null });
    await drain(reconcileWidgetBackgroundSync());
    expect(taskLive).toBe(false);
    expect(BackgroundTask.registerTaskAsync).not.toHaveBeenCalled();
  });
});
