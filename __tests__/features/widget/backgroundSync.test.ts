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

import { runBackgroundWidgetSync, reconcileWidgetBackgroundSync, resetWidgetBackgroundSyncRegistrationState } from '@/features/widget/sync/backgroundSync';
import { useSettingsStore } from '@/stores/settingsStore';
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
  // The native task state is modeled for real: register/unregister mutate it,
  // so these tests prove what the scheduler ends up with, not just call shapes.
  let taskLive: boolean;
  let liveInterval: number | null;

  beforeEach(() => {
    jest.clearAllMocks();
    resetWidgetBackgroundSyncRegistrationState();
    taskLive = false;
    liveInterval = null;
    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 15 });
    (TaskManager.isTaskRegisteredAsync as jest.Mock).mockImplementation(async () => taskLive);
    (BackgroundTask.registerTaskAsync as jest.Mock).mockImplementation(async (_name: string, opts: { minimumInterval: number }) => {
      taskLive = true;
      liveInterval = opts.minimumInterval;
    });
    (BackgroundTask.unregisterTaskAsync as jest.Mock).mockImplementation(async () => {
      taskLive = false;
      liveInterval = null;
    });
  });

  it('registers at the store interval when no task is live', async () => {
    await reconcileWidgetBackgroundSync();
    expect(taskLive).toBe(true);
    expect(liveInterval).toBe(15);
  });

  it('does not reset the schedule of a live task on a cold start', async () => {
    // Simulate a task surviving from a previous process: the module has no
    // memory of it (lastAppliedMinutes reset) yet it is registered natively.
    taskLive = true;
    liveInterval = 15;
    await reconcileWidgetBackgroundSync();
    expect(BackgroundTask.unregisterTaskAsync).not.toHaveBeenCalled();
    expect(BackgroundTask.registerTaskAsync).not.toHaveBeenCalled();
    expect(liveInterval).toBe(15);
  });

  it('re-registers when the interval changed within this process', async () => {
    await reconcileWidgetBackgroundSync();
    expect(liveInterval).toBe(15);

    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 60 });
    await reconcileWidgetBackgroundSync();
    expect(liveInterval).toBe(60);
  });

  it('does not re-register when nothing changed', async () => {
    await reconcileWidgetBackgroundSync();
    (BackgroundTask.registerTaskAsync as jest.Mock).mockClear();
    await reconcileWidgetBackgroundSync();
    expect(BackgroundTask.registerTaskAsync).not.toHaveBeenCalled();
    expect(BackgroundTask.unregisterTaskAsync).not.toHaveBeenCalled();
  });

  it('converges on the final store value across rapid successive changes', async () => {
    await reconcileWidgetBackgroundSync();
    expect(liveInterval).toBe(15);

    // User taps through several intervals quickly — every change enqueues a
    // job, and jobs execute strictly one after another.
    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 30 });
    const p1 = reconcileWidgetBackgroundSync();
    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 60 });
    const p2 = reconcileWidgetBackgroundSync();
    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 30 });
    const p3 = reconcileWidgetBackgroundSync();
    await Promise.all([p1, p2, p3]);

    expect(liveInterval).toBe(30);
    expect(taskLive).toBe(true);
  });
});
