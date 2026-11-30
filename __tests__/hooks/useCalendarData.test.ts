import { renderHook, act } from '@testing-library/react-native';
import { useCalendarData } from '@/features/calendar/hooks/useCalendarData';
import { syncVisibleRange } from '@/database/sync';
import { useIsOnline } from '@/services/shared/network';
import { useAccountStore } from '@/stores/accountStore';
import { useCalendarStore } from '@/stores/calendarStore';
import { useSyncStatusStore } from '@/services/shared/syncStatusStore';

const mockAccount = { id: 'acc-1' };
const mockCalendars = [{ id: 'cal-1', accountId: 'acc-1' }];

jest.mock('@/database/sync', () => ({
  syncVisibleRange: jest.fn(),
}));
jest.mock('@/database/useEvents', () => ({
  useEventsForRange: jest.fn(() => []),
}));
jest.mock('@/hooks/useCalendars', () => ({
  useCalendars: jest.fn(() => ({ data: mockCalendars, isFetching: false })),
}));
jest.mock('@/hooks/useAccounts', () => ({
  useActiveAccount: jest.fn(() => mockAccount),
}));
jest.mock('@/services/shared/network', () => ({
  useIsOnline: jest.fn(() => true),
}));
jest.mock('@/utils/normalizeEvent', () => ({
  normalizeEvents: jest.fn((events) => events),
}));

const mockSync = syncVisibleRange as jest.Mock;
const mockOnline = useIsOnline as jest.Mock;

async function flush() {
  await act(async () => {});
}

describe('useCalendarData sync visibility', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockSync.mockReset();
    mockSync.mockResolvedValue({ failedCount: 0 });
    mockOnline.mockReturnValue(true);
    useAccountStore.setState({ activeAccountId: 'acc-1' });
    useCalendarStore.setState({ hiddenCalendarIds: [] });
    useSyncStatusStore.setState({ lastSyncAt: null, syncFailed: false, refreshNonce: 0 });
  });
  afterEach(() => { jest.useRealTimers(); });

  it('syncs the window on mount and reports no failure', async () => {
    const { result } = renderHook(() => useCalendarData(new Date('2026-09-15')));
    await flush();

    expect(mockSync).toHaveBeenCalledWith(mockAccount, mockCalendars, expect.any(Date), expect.any(Date), true, false);
    expect(result.current.syncFailed).toBe(false);
    expect(useSyncStatusStore.getState().lastSyncAt).not.toBeNull();
  });

  it('flags a total failure and retries after the first backoff delay', async () => {
    mockSync.mockReset();
    mockSync
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValue({ failedCount: 0 });

    const { result } = renderHook(() => useCalendarData(new Date('2026-09-15')));
    await flush();
    expect(result.current.syncFailed).toBe(true);

    const callsBefore = mockSync.mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(15000); });
    await flush();

    expect(mockSync.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(result.current.syncFailed).toBe(false);
  });

  it('flags a partial failure and clears it when the retry succeeds', async () => {
    mockSync.mockReset();
    mockSync
      .mockResolvedValueOnce({ failedCount: 1 })
      .mockResolvedValue({ failedCount: 0 });

    const { result } = renderHook(() => useCalendarData(new Date('2026-09-15')));
    await flush();
    expect(result.current.syncFailed).toBe(true);

    await act(async () => { jest.advanceTimersByTime(15000); });
    await flush();
    expect(result.current.syncFailed).toBe(false);
  });

  it('stops retrying after the backoff schedule is exhausted', async () => {
    mockSync.mockReset();
    mockSync.mockRejectedValue(new Error('down'));

    renderHook(() => useCalendarData(new Date('2026-09-15')));
    await flush();
    for (const delay of [15000, 30000, 60000]) {
      await act(async () => { jest.advanceTimersByTime(delay); });
      await flush();
    }
    const callsAfterSchedule = mockSync.mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(300000); });
    await flush();
    expect(mockSync.mock.calls.length).toBe(callsAfterSchedule);
  });

  it('re-syncs when connectivity comes back', async () => {
    const { rerender } = renderHook(() => useCalendarData(new Date('2026-09-15')));
    await flush();
    const callsBefore = mockSync.mock.calls.length;

    mockOnline.mockReturnValue(false);
    rerender({});
    await flush();
    expect(mockSync.mock.calls.length).toBe(callsBefore);

    mockOnline.mockReturnValue(true);
    rerender({});
    await flush();
    expect(mockSync.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  it('retrySync triggers an immediate refetch and resets the backoff', async () => {
    mockSync.mockReset();
    mockSync.mockRejectedValue(new Error('still failing'));

    const { result } = renderHook(() => useCalendarData(new Date('2026-09-15')));
    await flush();
    const callsBefore = mockSync.mock.calls.length;

    act(() => { result.current.retrySync(); });
    await flush();
    expect(mockSync.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  it('stops retrying when partial failures persist across the whole backoff schedule', async () => {
    mockSync.mockReset();
    mockSync.mockResolvedValue({ failedCount: 1 });

    renderHook(() => useCalendarData(new Date('2026-09-15')));
    await flush();
    for (const delay of [15000, 30000, 60000]) {
      await act(async () => { jest.advanceTimersByTime(delay); });
      await flush();
    }
    const callsAfterSchedule = mockSync.mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(300000); });
    await flush();
    expect(mockSync.mock.calls.length).toBe(callsAfterSchedule);
    expect(callsAfterSchedule).toBe(4);
  });

  it('manual retry forces a fetch bypassing the delta throttle', async () => {
    const { result } = renderHook(() => useCalendarData(new Date('2026-09-15')));
    await flush();
    act(() => { result.current.retrySync(); });
    await flush();
    const forced = mockSync.mock.calls.some((args) => args[5] === true);
    expect(forced).toBe(true);
  });

  it('userRefreshing stays false for automatic syncs and true only around user refreshes', async () => {
    const { result } = renderHook(() => useCalendarData(new Date('2026-09-15')));
    await flush();
    expect(result.current.userRefreshing).toBe(false);
    expect(result.current.showSmallLoader).toBe(false);
    act(() => { result.current.retrySync(); });
    expect(result.current.userRefreshing).toBe(true);
    await flush();
    expect(result.current.userRefreshing).toBe(false);
  });

  it('drawer refresh request marks user refresh and forces the fetch', async () => {
    const { result } = renderHook(() => useCalendarData(new Date('2026-09-15')));
    await flush();
    const callsBefore = mockSync.mock.calls.length;
    act(() => { useSyncStatusStore.getState().requestRefresh(); });
    expect(result.current.userRefreshing).toBe(true);
    await flush();
    expect(result.current.userRefreshing).toBe(false);
    expect(mockSync.mock.calls.length).toBeGreaterThan(callsBefore);
    const forced = mockSync.mock.calls.some((args) => args[5] === true);
    expect(forced).toBe(true);
  });

  it('shows the full overlay only during the first unsettled sync of an empty calendar', async () => {
    let resolveFirst!: (v: { failedCount: number }) => void;
    mockSync.mockImplementationOnce(() => new Promise((res) => { resolveFirst = res; }));
    const { result } = renderHook(() => useCalendarData(new Date('2026-09-15')));
    await flush();
    expect(result.current.allEvents.length).toBe(0);
    expect(result.current.syncing).toBe(true);
    expect(result.current.showFullOverlay).toBe(true);
    await act(async () => { resolveFirst({ failedCount: 0 }); });
    expect(result.current.showFullOverlay).toBe(false);
  });

  it('never reopens the full overlay on auto-syncs after the first sync settled empty', async () => {
    const { result } = renderHook(() => useCalendarData(new Date('2026-09-15')));
    await flush();
    expect(result.current.allEvents.length).toBe(0);
    expect(result.current.showFullOverlay).toBe(false);

    let resolveSecond!: (v: { failedCount: number }) => void;
    mockSync.mockImplementationOnce(() => new Promise((res) => { resolveSecond = res; }));
    act(() => { useSyncStatusStore.getState().requestAutoSync(); });
    await flush();
    expect(result.current.syncing).toBe(true);
    expect(result.current.showFullOverlay).toBe(false);
    await act(async () => { resolveSecond({ failedCount: 0 }); });
  });
});
