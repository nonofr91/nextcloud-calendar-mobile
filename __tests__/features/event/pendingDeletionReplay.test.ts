import { replayPendingDeletions, schedulePendingDeletionReplay } from '@/features/event/utils/pendingDeletionReplay';
import { deleteEvent, fetchEventIcs, updateEvent } from '@/services/nextcloud/caldav';
import { listPendingDeletions, deletePendingDeletion } from '@/database/pendingDeletions';
import { matchesPendingDeletion, pendingKeys, releasePending, releasePendingDeletion } from '@/database/pendingWrites';
import type { Account } from '@/types';

jest.mock('@/services/nextcloud/caldav', () => ({
  deleteEvent: jest.fn(async () => undefined),
  fetchEventIcs: jest.fn(),
  updateEvent: jest.fn(async () => undefined),
}));

jest.mock('@/database/pendingDeletions', () => ({
  listPendingDeletions: jest.fn(),
  deletePendingDeletion: jest.fn(async () => undefined),
}));

const account: Account = {
  id: 'acc-1',
  displayName: 'Work',
  baseUrl: 'https://cloud.example.com',
  username: 'john',
  appPassword: 'xxxx',
  davUserId: 'john',
};

const key = 'acc-1|cal-1|evt-1';
const row = {
  id: 'deletion-1',
  accountId: 'acc-1',
  calendarId: 'cal-1',
  href: '/remote.php/dav/calendars/john/perso/evt-1.ics',
  baseUid: 'evt-1',
  scope: 'all' as const,
  occurrenceStart: undefined,
  eventKeys: [key],
  replayAfter: 1,
  isRecurring: false,
  createdAt: 1,
};

const mockedList = listPendingDeletions as jest.MockedFunction<typeof listPendingDeletions>;
const mockedDeleteRow = deletePendingDeletion as jest.MockedFunction<typeof deletePendingDeletion>;
const mockedDeleteEvent = deleteEvent as jest.MockedFunction<typeof deleteEvent>;
const mockedFetchIcs = fetchEventIcs as jest.MockedFunction<typeof fetchEventIcs>;
const mockedUpdateEvent = updateEvent as jest.MockedFunction<typeof updateEvent>;

function cleanupPending(): void {
  while (pendingKeys().size > 0) releasePending([...pendingKeys()]);
  releasePendingDeletion('deletion-1');
}

beforeEach(() => {
  jest.clearAllMocks();
  cleanupPending();
  mockedList.mockResolvedValue([]);
  mockedDeleteEvent.mockResolvedValue(undefined);
  mockedUpdateEvent.mockResolvedValue(undefined);
});

afterEach(cleanupPending);

describe('replayPendingDeletions', () => {
  it('replays a non-recurring delete, clears its journal row and releases the guards', async () => {
    mockedList.mockResolvedValue([row]);

    const result = await replayPendingDeletions([account]);

    expect(result).toEqual({ replayed: 1, remaining: 0, skipped: 0 });
    expect(mockedDeleteEvent).toHaveBeenCalledWith(account, row.href);
    expect(mockedDeleteRow).toHaveBeenCalledWith(row.id);
    expect(pendingKeys().has(key)).toBe(false);
    expect(matchesPendingDeletion({
      key,
      accountId: row.accountId,
      calendarId: row.calendarId,
      uid: row.baseUid,
      href: row.href,
      occurrenceStart: 1,
    })).toBe(false);
  });

  it('keeps the journal and guards when the server commit fails, then a later retry succeeds', async () => {
    mockedList.mockResolvedValue([row]);
    mockedDeleteEvent.mockRejectedValueOnce(new Error('network down'));

    const failed = await replayPendingDeletions([account]);

    expect(failed).toEqual({ replayed: 0, remaining: 1, skipped: 0 });
    expect(mockedDeleteRow).not.toHaveBeenCalled();
    expect(pendingKeys().has(key)).toBe(true);
    expect(matchesPendingDeletion({
      key,
      accountId: row.accountId,
      calendarId: row.calendarId,
      uid: row.baseUid,
      href: row.href,
      occurrenceStart: 1,
    })).toBe(true);

    const retried = await replayPendingDeletions([account]);
    expect(retried).toEqual({ replayed: 1, remaining: 0, skipped: 0 });
    expect(mockedDeleteRow).toHaveBeenCalledWith(row.id);
    expect(pendingKeys().has(key)).toBe(false);
  });

  it('replays a scoped recurring deletion as a fresh read-modify-write with EXDATE', async () => {
    const occurrenceStart = Date.parse('2026-03-10T13:00:00Z');
    mockedList.mockResolvedValue([{
      ...row,
      baseUid: 'serie-1',
      href: '/remote.php/dav/calendars/john/perso/serie-1.ics',
      scope: 'this',
      occurrenceStart,
      eventKeys: ['acc-1|cal-1|serie-1_occ_20260310'],
      isRecurring: true,
    }]);
    mockedFetchIcs.mockResolvedValue('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:serie-1\r\nDTSTART;TZID=UTC:20260310T130000\r\nRRULE:FREQ=DAILY\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n');

    const result = await replayPendingDeletions([account]);

    expect(result.replayed).toBe(1);
    expect(mockedFetchIcs).toHaveBeenCalledWith(account, '/remote.php/dav/calendars/john/perso/serie-1.ics');
    expect(mockedUpdateEvent).toHaveBeenCalledTimes(1);
    expect(mockedUpdateEvent.mock.calls[0][2]).toContain('EXDATE');
    expect(mockedDeleteEvent).not.toHaveBeenCalled();
  });

  it('treats a missing recurring master as already committed instead of failing forever', async () => {
    mockedList.mockResolvedValue([{
      ...row,
      scope: 'this',
      occurrenceStart: Date.parse('2026-03-10T13:00:00Z'),
      isRecurring: true,
    }]);
    mockedFetchIcs.mockRejectedValue(new Error('fetchEventIcs HTTP 404'));

    const result = await replayPendingDeletions([account]);

    expect(result).toEqual({ replayed: 1, remaining: 0, skipped: 0 });
    expect(mockedUpdateEvent).not.toHaveBeenCalled();
    expect(mockedDeleteRow).toHaveBeenCalledWith(row.id);
  });

  it('hydrates the sync guard immediately but defers the server commit until replayAfter', async () => {
    const replayAfter = Date.now() + 60000;
    mockedList.mockResolvedValue([{ ...row, replayAfter }]);

    const result = await replayPendingDeletions([account]);

    expect(result).toEqual({ replayed: 0, remaining: 0, skipped: 0, nextReplayAt: replayAfter });
    expect(mockedDeleteEvent).not.toHaveBeenCalled();
    expect(pendingKeys().has(key)).toBe(true);
    expect(matchesPendingDeletion({
      key,
      accountId: row.accountId,
      calendarId: row.calendarId,
      uid: row.baseUid,
      href: row.href,
      occurrenceStart: 1,
    })).toBe(true);
  });

  it('treats a 404 DELETE as already committed and clears the journal', async () => {
    mockedList.mockResolvedValue([row]);
    mockedDeleteEvent.mockRejectedValueOnce(new Error('deleteEvent HTTP 404'));

    const result = await replayPendingDeletions([account]);

    expect(result).toEqual({ replayed: 1, remaining: 0, skipped: 0 });
    expect(mockedDeleteRow).toHaveBeenCalledWith(row.id);
    expect(pendingKeys().has(key)).toBe(false);
  });

  it('schedules retries with backoff until a live deletion commit succeeds', async () => {
    jest.useFakeTimers();
    try {
      mockedList.mockResolvedValue([row]);
      mockedDeleteEvent
        .mockRejectedValueOnce(new Error('server 500'))
        .mockRejectedValueOnce(new Error('server 500'))
        .mockResolvedValue(undefined);

      schedulePendingDeletionReplay(() => [account]);
      expect(mockedDeleteEvent).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(15000);
      expect(mockedDeleteEvent).toHaveBeenCalledTimes(1);
      expect(mockedDeleteRow).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(29999);
      expect(mockedDeleteEvent).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockedDeleteEvent).toHaveBeenCalledTimes(2);
      expect(mockedDeleteRow).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(60000);
      expect(mockedDeleteEvent).toHaveBeenCalledTimes(3);
      expect(mockedDeleteRow).toHaveBeenCalledWith(row.id);
    } finally {
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  });
});
