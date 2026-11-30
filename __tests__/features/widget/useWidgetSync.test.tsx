import { renderHook } from '@testing-library/react-native';

import { useWidgetSync } from '@/features/widget/hooks/useWidgetSync';
import { useAccountStore } from '@/stores/accountStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { liveActivity } from '@/features/widget/surfaces/liveActivity';
import { reconcileWidgetBackgroundSync } from '@/features/widget/sync/backgroundSync';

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
  reconcileWidgetBackgroundSync: jest.fn(async () => {}),
  unregisterWidgetBackgroundSync: jest.fn(async () => {}),
}));

const mockRequestPermission = liveActivity.requestPermission as jest.Mock;
const mockReconcile = reconcileWidgetBackgroundSync as jest.Mock;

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

  it('reconciles the background task on mount and on every interval change', async () => {
    const { rerender } = renderHook(() => useWidgetSync());
    await flush();
    expect(mockReconcile).toHaveBeenCalledTimes(1);

    useSettingsStore.setState({ backgroundSyncIntervalMinutes: 60 });
    rerender({});
    await flush();
    expect(mockReconcile).toHaveBeenCalledTimes(2);
    // Convergence itself is proven against a stateful fake scheduler in
    // backgroundSync.test.ts — here we only assert the hook delegates.
  });
});
