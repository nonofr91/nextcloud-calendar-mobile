import { renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { useForegroundAutoSync } from '@/features/calendar/hooks/useForegroundAutoSync';
import { useSettingsStore } from '@/stores/settingsStore';
import { useAccountStore } from '@/stores/accountStore';
import { useSyncStatusStore } from '@/services/shared/syncStatusStore';

describe('useForegroundAutoSync', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    // RN jest preset leaves currentState undefined — production always has it.
    (AppState as unknown as { currentState: string }).currentState = 'active';
    useSettingsStore.setState({ foregroundSyncIntervalMinutes: 30 });
    useAccountStore.setState({ activeAccountId: 'acc-1' });
    useSyncStatusStore.setState({ autoSyncNonce: 0 });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('requests a quiet auto-sync after the configured interval when app is active', () => {
    renderHook(() => useForegroundAutoSync());
    expect(useSyncStatusStore.getState().autoSyncNonce).toBe(0);
    jest.advanceTimersByTime(30 * 60 * 1000);
    expect(useSyncStatusStore.getState().autoSyncNonce).toBe(1);
    jest.advanceTimersByTime(30 * 60 * 1000);
    expect(useSyncStatusStore.getState().autoSyncNonce).toBe(2);
  });

  it('does not tick when the interval is disabled (0)', () => {
    useSettingsStore.setState({ foregroundSyncIntervalMinutes: 0 });
    renderHook(() => useForegroundAutoSync());
    jest.advanceTimersByTime(3 * 60 * 60 * 1000);
    expect(useSyncStatusStore.getState().autoSyncNonce).toBe(0);
  });

  it('does not tick without an active account', () => {
    useAccountStore.setState({ activeAccountId: null });
    renderHook(() => useForegroundAutoSync());
    jest.advanceTimersByTime(60 * 60 * 1000);
    expect(useSyncStatusStore.getState().autoSyncNonce).toBe(0);
  });

  it('skips ticks while the app is in the background', () => {
    (AppState as unknown as { currentState: string }).currentState = 'background';
    renderHook(() => useForegroundAutoSync());
    jest.advanceTimersByTime(30 * 60 * 1000);
    expect(useSyncStatusStore.getState().autoSyncNonce).toBe(0);
  });

  it('restarts the interval when the setting changes', () => {
    const { rerender } = renderHook(() => useForegroundAutoSync());
    jest.advanceTimersByTime(15 * 60 * 1000);
    useSettingsStore.setState({ foregroundSyncIntervalMinutes: 15 });
    rerender({});
    jest.advanceTimersByTime(15 * 60 * 1000);
    expect(useSyncStatusStore.getState().autoSyncNonce).toBe(1);
  });
});
