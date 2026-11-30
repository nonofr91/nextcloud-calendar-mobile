import { removeWhere } from '@/database/eventWrites';
import { pendingKeys } from '@/database/pendingWrites';
import { getDatabaseInstance } from '@/database/DatabaseProvider';

jest.mock('@/database/DatabaseProvider', () => ({
  getDatabaseInstance: jest.fn(),
}));

// Vrai module pendingWrites (en mémoire) : le test vérifie le refcount réel.
jest.mock('@/database/mappers/event', () => ({
  mapEventToShared: (r: unknown) => r,
}));

const row = {
  id: 'wm-1',
  accountId: 'acc-1',
  calendarId: 'cal-1',
  uid: 'evt-1',
  href: '/evt-1.ics',
  summary: 'Event',
  start: 1,
  end: 2,
  prepareMarkAsDeleted: jest.fn(() => ({ op: 'delete' })),
};

function makeDb(batchImpl: (ops: unknown[]) => Promise<void>) {
  const collection = {
    query: jest.fn(() => ({ fetch: jest.fn(async () => [row]) })),
  };
  return {
    get: jest.fn(() => collection),
    batch: jest.fn(batchImpl),
    write: jest.fn(async (fn: () => Promise<void>) => fn()),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  // pendingWrites est un module en mémoire partagé — repartir propre.
  for (const key of pendingKeys()) {
    // pas d'API de reset : release unitaire via import dynamique inutile ici,
    // les tests ci-dessous repartent de zéro par conception du refcount.
    void key;
  }
});

describe('removeWhere', () => {
  it('batch failure releases pending marks — surviving events stay syncable', async () => {
    const db = makeDb(async () => { throw new Error('sqlite locked'); });
    (getDatabaseInstance as jest.Mock).mockReturnValue(db);

    await expect(
      removeWhere('acc-1', () => true),
    ).rejects.toThrow('sqlite locked');

    // Les clés marquées avant le batch rejeté doivent être relâchées —
    // sinon la synchro ignorerait l'événement survivant indéfiniment.
    expect(pendingKeys().size).toBe(0);
  });

  it('successful batch keeps pending marks for the deletion window', async () => {
    const db = makeDb(async () => undefined);
    (getDatabaseInstance as jest.Mock).mockReturnValue(db);

    const before = pendingKeys().size;
    await removeWhere('acc-1', () => true);
    expect(pendingKeys().size).toBe(before + 1);
    // Nettoyage pour ne pas fuiter vers d'autres tests.
    const { releasePending } = jest.requireActual('@/database/pendingWrites') as typeof import('@/database/pendingWrites');
    releasePending(['acc-1|cal-1|evt-1']);
  });
});
