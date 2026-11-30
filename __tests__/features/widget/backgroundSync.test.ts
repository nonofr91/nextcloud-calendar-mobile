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

import { runBackgroundWidgetSync, registerWidgetBackgroundSync } from '@/features/widget/sync/backgroundSync';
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


describe('registerWidgetBackgroundSync', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('registers with the requested minimum interval in minutes', async () => {
    (TaskManager.isTaskRegisteredAsync as jest.Mock).mockResolvedValue(false);
    await registerWidgetBackgroundSync(60);
    expect(BackgroundTask.registerTaskAsync).toHaveBeenCalledWith(
      'widget-agenda-refresh',
      { minimumInterval: 60 },
    );
  });

  it('defaults to 15 minutes', async () => {
    (TaskManager.isTaskRegisteredAsync as jest.Mock).mockResolvedValue(false);
    await registerWidgetBackgroundSync();
    expect(BackgroundTask.registerTaskAsync).toHaveBeenCalledWith(
      'widget-agenda-refresh',
      { minimumInterval: 15 },
    );
  });

  it('skips registration when the task is already live (no schedule reset)', async () => {
    (TaskManager.isTaskRegisteredAsync as jest.Mock).mockResolvedValue(true);
    await registerWidgetBackgroundSync(30);
    expect(BackgroundTask.registerTaskAsync).not.toHaveBeenCalled();
  });
});
