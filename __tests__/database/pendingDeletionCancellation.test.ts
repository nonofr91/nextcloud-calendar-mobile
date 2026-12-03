import { cancelPendingDeletionAndInvalidateSync } from '@/database/pendingDeletions';
import { getDatabaseInstance } from '@/database/DatabaseProvider';

jest.mock('@/database/DatabaseProvider', () => ({
  getDatabaseInstance: jest.fn(),
}));

const journalRow = {
  id: 'journal-1',
  accountId: 'acc-1',
  calendarId: 'cal-1',
  href: '/evt.ics',
  baseUid: 'evt',
  scope: 'all',
  eventKeys: '[]',
  replayAfter: 0,
  isRecurring: false,
  createdAt: 0,
  prepareDestroyPermanently: jest.fn(() => ({ op: 'destroy-journal' })),
};

function makeCalendarRow() {
  const record = {
    remoteId: 'cal-1',
    accountId: 'acc-1',
    displayName: 'Cal',
    color: '#fff',
    ctag: 'ctag-1',
    url: '/cal/',
    slug: 'cal',
    isSubscribed: true,
    isReadOnly: false,
    sourceUrl: undefined,
    supportsEvents: true,
    calendarOrder: 3,
    isShared: false,
    syncToken: 'token-1',
  };
  return {
    ...record,
    prepareUpdate: jest.fn((build: (r: { syncToken?: string }) => void) => {
      const op = { op: 'update-calendar', record: { syncToken: 'token-1' as string | undefined } };
      build(op.record);
      return op;
    }),
  };
}

function makeDb(options: { journal?: typeof journalRow; calendar?: unknown[] }) {
  const deletionCollection = {
    find: jest.fn(async () => {
      if (!options.journal) throw new Error('not found');
      return options.journal;
    }),
    query: jest.fn(() => ({ fetch: jest.fn(async () => []) })),
  };
  const calendarCollection = {
    query: jest.fn(() => ({ fetch: jest.fn(async () => options.calendar ?? []) })),
  };
  return {
    get: jest.fn((table: string) =>
      table === 'pending_deletions' ? deletionCollection : calendarCollection),
    batch: jest.fn(async () => undefined),
    write: jest.fn(async (fn: () => Promise<unknown>) => fn()),
    deletionCollection,
    calendarCollection,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  journalRow.prepareDestroyPermanently.mockClear();
});

describe('cancelPendingDeletionAndInvalidateSync', () => {
  it('détruit le journal et invalide le syncToken dans UN batch atomique', async () => {
    const calendarRow = makeCalendarRow();
    const db = makeDb({ journal: journalRow, calendar: [calendarRow] });
    (getDatabaseInstance as jest.Mock).mockReturnValue(db);

    const result = await cancelPendingDeletionAndInvalidateSync('journal-1');

    expect(db.batch).toHaveBeenCalledTimes(1);
    const ops = db.batch.mock.calls[0] as Array<{ op: string; record?: { syncToken?: string } }>;
    expect(ops).toHaveLength(2);
    expect(ops[0]).toEqual({ op: 'destroy-journal' });
    expect(ops[1].op).toBe('update-calendar');
    expect(ops[1].record?.syncToken).toBeUndefined();

    expect(result?.calendar?.id).toBe('cal-1');
    expect(result?.calendar?.order).toBe(3);
  });

  it('journal absent → undefined, aucune écriture', async () => {
    const db = makeDb({ journal: undefined, calendar: [] });
    (getDatabaseInstance as jest.Mock).mockReturnValue(db);

    const result = await cancelPendingDeletionAndInvalidateSync('journal-x');

    expect(result).toBeUndefined();
    expect(db.batch).not.toHaveBeenCalled();
  });

  it('calendrier absent → purge du journal seule, pas de recovery possible', async () => {
    const db = makeDb({ journal: journalRow, calendar: [] });
    (getDatabaseInstance as jest.Mock).mockReturnValue(db);

    const result = await cancelPendingDeletionAndInvalidateSync('journal-1');

    const ops = db.batch.mock.calls[0] as Array<{ op: string }>;
    expect(ops).toHaveLength(1);
    expect(ops[0]).toEqual({ op: 'destroy-journal' });
    expect(result?.calendar).toBeUndefined();
  });
});
