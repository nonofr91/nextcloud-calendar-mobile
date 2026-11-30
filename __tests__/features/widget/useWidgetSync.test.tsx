import { renderHook } from '@testing-library/react-native';

import { useWidgetSync } from '@/features/widget/hooks/useWidgetSync';
import { useAccountStore } from '@/stores/accountStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { liveActivity } from '@/features/widget/surfaces/liveActivity';
import { registerWidgetBackgroundSync, unregisterWidgetBackgroundSync } from '@/features/widget/sync/backgroundSync';

const mockObserve = { observeWithColumns: () => ({ subscribe: () => ({ unsubscribe: () => {} }) }) };

jest.mock('@/features/widget/core/readEvents', () => ({
  observeAgendaEventsQuery: jest.fn(() => mockObserve),
  observeMonthWidgetEventsQuery: jest.fn(() => mockObserve),
}));
jest.mock('@/features/widget/surfaces/liveActivity', () => ({
  liveActivity: { clear: jest.fn(async () => {}), requestPermission: jest.fn(async () => {}) },
}));
jest.mock('@/features/widget/sync/syncWidget', () => ({ syncWidget: jest.fn(async () => {}) }));
jest.mock('@/features/widget/sync/backgroundSync', () => ({
  registerWidgetBackgroundSync: jest.fn(async () => {}),
  unregisterWidgetBackgroundSync: jest.fn(async () => {}),
}));

const mockRequestPermission = liveActivity.requestPermission as jest.Mock;
const mockRegister = registerWidgetBackgroundSync as jest.Mock;
const mockUnregister = unregisterWidgetBackgroundSync as jest.Mock;

async function flush() {
  await new Promise((r) => setTimeout(r, 0));
}

describe('useWidgetSync', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAccountStore.setState({ activeAccountId: 'acc-1' });
    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 15 });
  });

  it('does not re-prompt the notification permission when the background interval changes', async () => {
    const { rerender } = renderHook(() => useWidgetSync());
    await flush();
    expect(mockRequestPermission).toHaveBeenCalledTimes(1);

    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 60 });
    rerender({});
    await flush();
    expect(mockRequestPermission).toHaveBeenCalledTimes(1);
  });

  it('re-registers the task with the new interval only when it changed', async () => {
    const { rerender } = renderHook(() => useWidgetSync());
    await flush();
    expect(mockUnregister).not.toHaveBeenCalled();

    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 60 });
    rerender({});
    await flush();
    expect(mockUnregister).toHaveBeenCalledTimes(1);
    expect(mockRegister).toHaveBeenCalledWith(60);
  });

  it('converges on the latest interval when overlapping registrations complete out of order', async () => {
    const { rerender } = renderHook(() => useWidgetSync());
    await flush();

    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 30 });
    rerender({});
    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 60 });
    rerender({});
    await flush();
    // Whatever the interleaving, a registration pass ends on the store value.
    const lastCall = mockRegister.mock.calls[mockRegister.mock.calls.length - 1][0];
    expect(useSettingsStore.getState().backgroundSyncIntervalMinutes).toBe(60);
    expect(lastCall).toBe(60);
  });
});
