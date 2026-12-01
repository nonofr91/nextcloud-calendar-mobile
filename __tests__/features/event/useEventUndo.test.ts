import { renderHook, act } from '@testing-library/react-native';
import { useDeleteEvent, useCreateEvent, useUpdateEvent } from '@/features/event/hooks/useMutateEvent';
import { deleteEvent, putEvent, buildEventHref, updateEvent, fetchEventIcs } from '@/services/nextcloud/caldav';
import { deleteTalkRoom, createTalkRoom } from '@/services/nextcloud/talk';
import { insertEvents, removeWhere, eventExists } from '@/database/eventWrites';
import { cancelPendingDeletionAndInvalidateSync, deletePendingDeletion, deletePendingDeletionsForResource } from '@/database/pendingDeletions';
import { syncCalendarDelta } from '@/database/sync';
import { consumePendingDeletionSuperseded, hasPendingDeletion, releasePending, releasePendingDeletion, releasePendingDeletionOwnership } from '@/database/pendingWrites';
import { schedulePendingDeletionReplay } from '@/features/event/utils/pendingDeletionReplay';
import type { Account, CalendarMeta, CalendarEvent } from '@/types';

jest.mock('@/services/nextcloud/caldav', () => ({
  putEvent: jest.fn(),
  updateEvent: jest.fn(),
  deleteEvent: jest.fn(),
  moveEvent: jest.fn(),
  fetchEventIcs: jest.fn(),
  buildEventHref: jest.fn((_cal: CalendarMeta, uid: string) => `/remote.php/dav/calendars/x/perso/${uid}.ics`),
}));

jest.mock('@/services/nextcloud/talk', () => ({
  createTalkRoom: jest.fn(),
  deleteTalkRoom: jest.fn(),
}));

jest.mock('@/database/eventWrites', () => {
  const actual = jest.requireActual('@/database/eventWrites');
  const mockRemoveWhere = jest.fn();
  return {
    ...actual,
    insertEvents: jest.fn(async () => ['acc-1|cal-1|evt-1']),
    removeWhere: mockRemoveWhere,
    removeWhereWithDeletionJournal: jest.fn(async (accountId: string, predicate: (e: CalendarEvent) => boolean) => ({
      removed: await mockRemoveWhere(accountId, predicate),
      journalId: 'journal-1',
    })),
    patchByUid: jest.fn(),
    shiftSeriesDates: jest.fn(),
    snapshotByBase: jest.fn(),
    restoreSeries: jest.fn(),
    eventExists: jest.fn(async () => false),
  };
});

jest.mock('@/database/pendingDeletions', () => ({
  deletePendingDeletion: jest.fn(async () => undefined),
  deletePendingDeletionsForResource: jest.fn(async () => 0),
  cancelPendingDeletionAndInvalidateSync: jest.fn(async () => ({ calendar })),
}));

jest.mock('@/database/pendingWrites', () => ({
  releasePending: jest.fn(),
  releasePendingDeletion: jest.fn(),
  releasePendingDeletionOwnership: jest.fn(),
  hasPendingDeletion: jest.fn(() => true),
  consumePendingDeletionSuperseded: jest.fn(() => false),
}));

jest.mock('@/database/sync', () => {
  const actual = jest.requireActual('@/database/sync');
  return {
    ...actual,
    syncCalendarDelta: jest.fn(async () => undefined),
  };
});

jest.mock('@/services/shared/writeQueue', () => ({
  enqueueForResource: jest.fn(async (_key: string, task: () => Promise<void>) => task()),
}));

jest.mock('@/features/event/utils/pendingDeletionReplay', () => ({
  schedulePendingDeletionReplay: jest.fn(),
}));

interface CapturedToast {
  type?: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: (reason: string) => void;
}

const mockShowToast = jest.fn();
jest.mock('@/ui/toast/ToastProvider', () => ({
  useToast: () => ({ showToast: mockShowToast }),
}));

const mockedInsert = insertEvents as jest.MockedFunction<typeof insertEvents>;
const mockedRemove = removeWhere as jest.MockedFunction<typeof removeWhere>;
const mockedExists = eventExists as jest.MockedFunction<typeof eventExists>;
const mockedDeleteEvent = deleteEvent as jest.MockedFunction<typeof deleteEvent>;
const mockedPutEvent = putEvent as jest.MockedFunction<typeof putEvent>;
const mockedRelease = releasePending as jest.MockedFunction<typeof releasePending>;
const mockedDeleteJournal = deletePendingDeletion as jest.MockedFunction<typeof deletePendingDeletion>;
const mockedDeleteResourceJournals = deletePendingDeletionsForResource as jest.MockedFunction<typeof deletePendingDeletionsForResource>;
const mockedReleaseDeletion = releasePendingDeletion as jest.MockedFunction<typeof releasePendingDeletion>;
const mockedReleaseOwnership = releasePendingDeletionOwnership as jest.MockedFunction<typeof releasePendingDeletionOwnership>;
const mockedHasDeletion = hasPendingDeletion as jest.MockedFunction<typeof hasPendingDeletion>;
const mockedConsumeSuperseded = consumePendingDeletionSuperseded as jest.MockedFunction<typeof consumePendingDeletionSuperseded>;
const mockedCancelAndInvalidate = cancelPendingDeletionAndInvalidateSync as jest.MockedFunction<typeof cancelPendingDeletionAndInvalidateSync>;
const mockedRecoverySync = syncCalendarDelta as jest.MockedFunction<typeof syncCalendarDelta>;
const mockedScheduleReplay = schedulePendingDeletionReplay as jest.MockedFunction<typeof schedulePendingDeletionReplay>;

const account: Account = {
  id: 'acc-1',
  displayName: 'Work',
  baseUrl: 'https://cloud.example.com',
  username: 'john',
  appPassword: 'xxxx',
  davUserId: 'john',
};

const calendar: CalendarMeta = {
  id: 'cal-1',
  accountId: 'acc-1',
  url: '/remote.php/dav/calendars/x/perso/',
  displayName: 'Personal',
  color: '#109be6',
  ctag: 'ctag-1',
  slug: 'perso',
};

const event: CalendarEvent = {
  uid: 'evt-1',
  href: '/remote.php/dav/calendars/x/perso/evt-1.ics',
  calendarId: 'cal-1',
  accountId: 'acc-1',
  summary: 'Dentist',
  dtstart: new Date('2026-03-10T14:00:00Z'),
  dtend: new Date('2026-03-10T15:00:00Z'),
  allDay: false,
  color: '#109be6',
  attendees: [],
  isRecurring: false,
};

function lastToast(): CapturedToast {
  const calls = mockShowToast.mock.calls;
  return calls[calls.length - 1][0] as CapturedToast;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedRemove.mockImplementation(async (_accountId, predicate) => {
    void predicate;
    return [event];
  });
  mockedHasDeletion.mockReturnValue(true);
  mockedConsumeSuperseded.mockReturnValue(false);
});

describe('useDeleteEvent — undo différé', () => {
  it('supprime localement et affiche le toast sans toucher le serveur', async () => {
    const { result } = renderHook(() => useDeleteEvent(account));

    await act(async () => {
      await result.current.mutateAsync({ event });
    });

    expect(mockedRemove).toHaveBeenCalled();
    expect(mockedDeleteEvent).not.toHaveBeenCalled();
    const toast = lastToast();
    expect(toast.type).toBe('success');
    expect(toast.actionLabel).toBeTruthy();
    expect(toast.onDismiss).toBeTruthy();
  });

  it('undo réinsère localement sans aucun appel serveur', async () => {
    const { result } = renderHook(() => useDeleteEvent(account));

    await act(async () => {
      await result.current.mutateAsync({ event });
    });
    const toast = lastToast();

    await act(async () => {
      toast.onDismiss?.('action');
      await toast.onAction?.();
    });

    expect(mockedInsert).toHaveBeenCalledWith([event], { trackPending: false, clearDeletionJournalId: 'journal-1' });
    expect(mockedDeleteJournal).not.toHaveBeenCalled();
    expect(mockedDeleteEvent).not.toHaveBeenCalled();
    expect(mockedRelease).toHaveBeenCalled();
  });

  it('undo après supersession par réimport → no-op, ne réécrase pas la nouvelle copie', async () => {
    const { result } = renderHook(() => useDeleteEvent(account));
    await act(async () => {
      await result.current.mutateAsync({ event });
    });
    const toast = lastToast();
    mockedHasDeletion.mockReturnValue(false);

    await act(async () => {
      toast.onDismiss?.('action');
      await toast.onAction?.();
    });

    expect(mockedInsert).not.toHaveBeenCalled();
    expect(mockedDeleteEvent).not.toHaveBeenCalled();
  });

  it('commit superseded par réimport dans la writeQueue → no-op sans double release', async () => {
    const { result } = renderHook(() => useDeleteEvent(account));
    await act(async () => {
      await result.current.mutateAsync({ event });
    });
    const toast = lastToast();
    mockedConsumeSuperseded.mockReturnValue(true);

    await act(async () => {
      toast.onDismiss?.('timeout');
      await Promise.resolve();
    });

    expect(mockedDeleteEvent).not.toHaveBeenCalled();
    expect(mockedRelease).not.toHaveBeenCalled();
    expect(mockedScheduleReplay).not.toHaveBeenCalled();
  });

  it('undo dont la restauration échoue → annulation durable + recovery sync, jamais replay delete', async () => {
    const { result } = renderHook(() => useDeleteEvent(account));
    await act(async () => {
      await result.current.mutateAsync({ event });
    });
    const toast = lastToast();
    mockedInsert.mockRejectedValueOnce(new Error('sqlite full'));

    await act(async () => {
      toast.onDismiss?.('action');
      await toast.onAction?.();
      await Promise.resolve();
    });

    expect(mockedCancelAndInvalidate).toHaveBeenCalledWith('journal-1');
    expect(mockedRecoverySync).toHaveBeenCalledWith(account, calendar, {
      forceFull: true,
      includeTimestamps: [event.dtstart.getTime(), event.dtend.getTime()],
    });
    expect(mockedScheduleReplay).not.toHaveBeenCalled();
    expect(lastToast().type).toBe('error');
  });

  it('fin de fenêtre (timeout) → commit serveur de la suppression', async () => {
    const { result } = renderHook(() => useDeleteEvent(account));

    await act(async () => {
      await result.current.mutateAsync({ event });
    });
    const toast = lastToast();

    await act(async () => {
      toast.onDismiss?.('timeout');
      // flush des promesses du commit
      await Promise.resolve();
    });

    expect(mockedDeleteEvent).toHaveBeenCalledWith(account, event.href);
    expect(mockedDeleteJournal).toHaveBeenCalledWith('journal-1');
    expect(mockedRelease).toHaveBeenCalled();
  });

  it('échec du commit → journal conservé, pas de réinsertion, retry planifié + toast erreur', async () => {
    mockedDeleteEvent.mockRejectedValueOnce(new Error('network down'));
    const { result } = renderHook(() => useDeleteEvent(account));

    await act(async () => {
      await result.current.mutateAsync({ event });
    });
    const toast = lastToast();
    mockShowToast.mockClear();

    await act(async () => {
      toast.onDismiss?.('timeout');
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockedDeleteEvent).toHaveBeenCalled();
    expect(mockedInsert).not.toHaveBeenCalled();
    expect(mockedDeleteJournal).not.toHaveBeenCalled();
    expect(mockedReleaseDeletion).not.toHaveBeenCalled();
    expect(mockedRelease).not.toHaveBeenCalled();
    expect(mockedReleaseOwnership).toHaveBeenCalledWith('journal-1');
    expect(mockedScheduleReplay).toHaveBeenCalledTimes(1);
    expect(typeof mockedScheduleReplay.mock.calls[0][0]).toBe('function');
    const errorToast = lastToast();
    expect(errorToast.type).toBe('error');
  });

  it('flush (app en arrière-plan) commit aussi la suppression', async () => {
    const { result } = renderHook(() => useDeleteEvent(account));

    await act(async () => {
      await result.current.mutateAsync({ event });
    });
    const toast = lastToast();

    await act(async () => {
      toast.onDismiss?.('flush');
      await Promise.resolve();
    });

    expect(mockedDeleteEvent).toHaveBeenCalledWith(account, event.href);
  });

  it('toast affiché pendant que l\'écriture locale est encore en file (perf — découplage feedback/durabilité)', async () => {
    // Écriture locale bloquée : simule la congestion de la file watermelon.
    // Le toast doit être visible AVANT que removeWhere ne resolve — avec
    // l'ancien ordre (await removeWhere puis toast) ce test échoue.
    let resolveRemoval: (rows: CalendarEvent[]) => void = () => undefined;
    mockedRemove.mockImplementation(
      () => new Promise<CalendarEvent[]>((resolve) => { resolveRemoval = resolve; }),
    );
    const { result } = renderHook(() => useDeleteEvent(account));

    let settled = false;
    await act(async () => {
      void result.current.mutateAsync({ event }).then(() => { settled = true; });
      await Promise.resolve();
    });

    expect(mockedRemove).toHaveBeenCalled();
    // Le toast est déjà visible alors que l'écriture n'a pas abouti.
    expect(mockShowToast).toHaveBeenCalled();
    const toast = lastToast();
    expect(toast.type).toBe('success');
    // mutateAsync ne resolve qu'après le setup du toast — l'écriture reste en vol.
    expect(settled).toBe(true);

    // Undo tapé pendant que la suppression est encore en file : la réinsertion
    // doit attendre la fin de l'écriture (ordering FIFO), sans crash.
    await act(async () => {
      toast.onDismiss?.('action');
      const undoing = toast.onAction?.();
      resolveRemoval([event]);
      await undoing;
    });

    expect(mockedInsert).toHaveBeenCalledWith([event], { trackPending: false, clearDeletionJournalId: 'journal-1' });
    expect(mockedDeleteEvent).not.toHaveBeenCalled();
    expect(mockedRelease).toHaveBeenCalled();
  });

  it('échec de l\'écriture locale → commit serveur JAMAIS déclenché au dismiss (régression review)', async () => {
    // Le toast erreur remplace le toast d'undo — le dismiss 'replaced' ne doit
    // pas commit la suppression serveur : rien n'a été supprimé localement,
    // l'événement doit survivre côté serveur.
    mockedRemove.mockRejectedValueOnce(new Error('sqlite locked'));
    const { result } = renderHook(() => useDeleteEvent(account));

    await act(async () => {
      await result.current.mutateAsync({ event });
      await Promise.resolve();
    });
    expect(lastToast().type).toBe('error');

    // Le toast erreur a remplacé le toast succès → onDismiss('replaced') a déjà
    // été déclenché par le provider. On simule la fin de fenêtre pour couvrir
    // aussi 'timeout' : dans tous les cas aucun appel serveur.
    const successToast = mockShowToast.mock.calls[0][0] as CapturedToast;
    await act(async () => {
      successToast.onDismiss?.('timeout');
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockedDeleteEvent).not.toHaveBeenCalled();
  });

  it('double suppression en vol → la seconde est un no-op (garde anti-course, régression review)', async () => {
    // Première écriture bloquée en file : la row reste visible et re-ouvrable.
    let resolveRemoval: (rows: CalendarEvent[]) => void = () => undefined;
    mockedRemove.mockImplementation(
      () => new Promise<CalendarEvent[]>((resolve) => { resolveRemoval = resolve; }),
    );
    const { result } = renderHook(() => useDeleteEvent(account));

    await act(async () => {
      void result.current.mutateAsync({ event });
      await Promise.resolve();
    });
    expect(mockedRemove).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledTimes(1);

    // Seconde suppression pendant que la première est en vol : no-op —
    // sinon le remplacement du toast committerait la première suppression
    // serveur et l'undo du second toast ne réinsèrerait rien.
    let secondResult: boolean | undefined;
    await act(async () => {
      secondResult = await result.current.mutateAsync({ event });
      await Promise.resolve();
    });
    expect(secondResult).toBe(false);
    expect(mockedRemove).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledTimes(1);

    // Undo de la première suppression : la garde est libérée.
    const toast = lastToast();
    await act(async () => {
      toast.onDismiss?.('action');
      const undoing = toast.onAction?.();
      resolveRemoval([event]);
      await undoing;
    });
    expect(mockedDeleteEvent).not.toHaveBeenCalled();

    // Après résolution, une nouvelle suppression est de nouveau possible.
    mockedRemove.mockImplementation(async () => [event]);
    let thirdResult: boolean | undefined;
    await act(async () => {
      thirdResult = await result.current.mutateAsync({ event });
    });
    expect(thirdResult).toBe(true);
    expect(mockedRemove).toHaveBeenCalledTimes(2);
  });

  it('suppressions concurrentes d\'occurrences DISTINCTES autorisées (matrice de garde)', async () => {
    // Le design supporte deux suppressions scope 'this' sur des occurrences
    // différentes de la même série — les commits relisent le master frais
    // via enqueueForResource. La garde ne doit bloquer que le même occurrence.
    // Uids réalistes du parseur de récurrence : base_occ_<slot> — chaque
    // occurrence a son propre uid, la clé de garde dépend du slot temporel.
    const occA = { ...event, isRecurring: true, uid: 'serie-1_occ_20260310', dtstart: new Date('2026-03-10T14:00:00Z') };
    const occB = { ...event, isRecurring: true, uid: 'serie-1_occ_20260311', dtstart: new Date('2026-03-11T14:00:00Z') };
    // Mock conscient du prédicat : vérifie que chaque suppression cible la
    // bonne row — sinon le test passerait même si les deux requêtes
    // supprimaient la même occurrence.
    const targetedUids: string[] = [];
    mockedRemove.mockImplementation(async (_accountId, predicate) => {
      const victims = [occA, occB].filter((e) => predicate(e));
      for (const v of victims) targetedUids.push(v.uid);
      return new Promise<CalendarEvent[]>(() => {});
    });
    const { result } = renderHook(() => useDeleteEvent(account));

    let resA: boolean | undefined;
    let resB: boolean | undefined;
    await act(async () => {
      resA = await result.current.mutateAsync({ event: occA, scope: 'this' });
    });
    await act(async () => {
      resB = await result.current.mutateAsync({ event: occB, scope: 'this' });
    });
    expect(resA).toBe(true);
    // Occurrence différente : autorisée malgré la première en vol.
    expect(resB).toBe(true);
    expect(mockedRemove).toHaveBeenCalledTimes(2);
    // scope 'this' cible l'uid exact de l'occurrence — chacune la sienne.
    expect(targetedUids).toEqual(['serie-1_occ_20260310', 'serie-1_occ_20260311']);
  });

  it('même occurrence deux fois → la seconde est bloquée (matrice de garde)', async () => {
    const master = { ...event, isRecurring: true, uid: 'serie-2' };
    mockedRemove.mockImplementation(
      () => new Promise<CalendarEvent[]>(() => {}),
    );
    const { result } = renderHook(() => useDeleteEvent(account));

    await act(async () => {
      await result.current.mutateAsync({ event: master, scope: 'this' });
    });
    let second: boolean | undefined;
    await act(async () => {
      second = await result.current.mutateAsync({ event: master, scope: 'this' });
    });
    expect(second).toBe(false);
    expect(mockedRemove).toHaveBeenCalledTimes(1);
  });

  it('occurrence en vol puis suppression série → bloquée (matrice de garde)', async () => {
    const master = { ...event, isRecurring: true, uid: 'serie-3' };
    mockedRemove.mockImplementation(
      () => new Promise<CalendarEvent[]>(() => {}),
    );
    const { result } = renderHook(() => useDeleteEvent(account));

    await act(async () => {
      await result.current.mutateAsync({ event: master, scope: 'this' });
    });
    let seriesDelete: boolean | undefined;
    await act(async () => {
      seriesDelete = await result.current.mutateAsync({ event: master, scope: 'all' });
    });
    expect(seriesDelete).toBe(false);
    expect(mockedRemove).toHaveBeenCalledTimes(1);
  });

  it('séries à ids superposés : suppression de « team-review » ne bloque pas « team »', async () => {
    // Régression round 4 — le startsWith naïf partageait un préfixe texte.
    const teamReview = { ...event, uid: 'team-review', summary: 'Team review' };
    const team = { ...event, uid: 'team', summary: 'Team' };
    const victims: string[] = [];
    mockedRemove.mockImplementation(async (_accountId, predicate) => {
      for (const e of [teamReview, team]) if (predicate(e)) victims.push(e.uid);
      return new Promise<CalendarEvent[]>(() => {});
    });
    const { result } = renderHook(() => useDeleteEvent(account));

    await act(async () => {
      await result.current.mutateAsync({ event: teamReview, scope: 'all' });
    });
    let resTeam: boolean | undefined;
    await act(async () => {
      resTeam = await result.current.mutateAsync({ event: team, scope: 'all' });
    });
    expect(resTeam).toBe(true);
    expect(victims).toContain('team');
  });

  it('échec de l\'écriture locale → toast erreur affiché, undo no-op sans crash', async () => {
    mockedRemove.mockRejectedValueOnce(new Error('sqlite locked'));
    const { result } = renderHook(() => useDeleteEvent(account));

    await act(async () => {
      await result.current.mutateAsync({ event });
      await Promise.resolve();
    });

    // Le toast succès a été affiché immédiatement, puis l'échec de l'écriture
    // locale affiche un toast erreur (la row n'a jamais été supprimée).
    expect(lastToast().type).toBe('error');

    // Undo sur une suppression qui n'a jamais eu lieu : réinsertion vide,
    // aucun crash, aucun release de clés.
    const successToast = mockShowToast.mock.calls[0][0] as CapturedToast;
    mockShowToast.mockClear();
    await act(async () => {
      successToast.onDismiss?.('action');
      await successToast.onAction?.();
    });
    expect(mockedInsert).toHaveBeenCalledWith([], { trackPending: false, clearDeletionJournalId: undefined });
    expect(mockedRelease).toHaveBeenCalledWith([]);
  });
});

describe('useCreateEvent — undo de création', () => {
  it('succès → toast avec undo qui supprime l\'événement créé', async () => {
    mockedPutEvent.mockResolvedValue(undefined);
    const { result } = renderHook(() => useCreateEvent(account, [calendar]));

    let ok = false;
    await act(async () => {
      ok = await result.current.mutateAsync({
        calendarId: 'cal-1',
        summary: 'Lunch',
        dtstart: new Date('2026-03-10T12:00:00Z'),
        dtend: new Date('2026-03-10T13:00:00Z'),
        allDay: false,
        attendees: [],
        withTalkRoom: false,
        organizerEmail: 'john@example.com',
        organizerName: 'John',
      });
    });

    expect(ok).toBe(true);
    expect(mockedPutEvent).toHaveBeenCalled();
    const toast = lastToast();
    expect(toast.type).toBe('success');
    expect(toast.actionLabel).toBeTruthy();

    mockedRemove.mockResolvedValueOnce([event]);
    await act(async () => {
      await toast.onAction?.();
    });

    expect(mockedRemove).toHaveBeenCalled();
    expect(mockedDeleteEvent).toHaveBeenCalled();
  });

  it('échec serveur → toast erreur, pas de crash', async () => {
    mockedPutEvent.mockRejectedValueOnce(new Error('HTTP 500'));
    const { result } = renderHook(() => useCreateEvent(account, [calendar]));

    let ok = true;
    await act(async () => {
      ok = await result.current.mutateAsync({
        calendarId: 'cal-1',
        summary: 'Lunch',
        dtstart: new Date('2026-03-10T12:00:00Z'),
        dtend: new Date('2026-03-10T13:00:00Z'),
        allDay: false,
        attendees: [],
        withTalkRoom: false,
        organizerEmail: 'john@example.com',
        organizerName: 'John',
      });
    });

    expect(ok).toBe(false);
    expect(lastToast().type).toBe('error');
  });

  it('création classique → eventExists non consulté, undo proposé', async () => {
    mockedPutEvent.mockResolvedValue(undefined);
    const { result } = renderHook(() => useCreateEvent(account, [calendar]));

    await act(async () => {
      await result.current.mutateAsync({
        calendarId: 'cal-1',
        summary: 'Lunch',
        dtstart: new Date('2026-03-10T12:00:00Z'),
        dtend: new Date('2026-03-10T13:00:00Z'),
        allDay: false,
        attendees: [],
        withTalkRoom: false,
        organizerEmail: 'john@example.com',
        organizerName: 'John',
      });
    });

    expect(mockedExists).not.toHaveBeenCalled();
    expect(lastToast().actionLabel).toBeTruthy();
  });

  it('réimport par UID existant (overwrite) → pas d\'undo proposé', async () => {
    mockedExists.mockResolvedValueOnce(true);
    mockedPutEvent.mockResolvedValue(undefined);
    const { result } = renderHook(() => useCreateEvent(account, [calendar]));

    let ok = false;
    await act(async () => {
      ok = await result.current.mutateAsync({
        calendarId: 'cal-1',
        summary: 'Imported',
        dtstart: new Date('2026-03-10T12:00:00Z'),
        dtend: new Date('2026-03-10T13:00:00Z'),
        allDay: false,
        attendees: [],
        withTalkRoom: false,
        organizerEmail: 'john@example.com',
        organizerName: 'John',
        uid: 'evt-1',
      });
    });

    expect(ok).toBe(true);
    expect(mockedExists).toHaveBeenCalledWith('acc-1', 'cal-1', 'evt-1');
    expect(mockedDeleteResourceJournals).toHaveBeenCalledWith(
      'acc-1',
      'cal-1',
      '/remote.php/dav/calendars/x/perso/evt-1.ics',
    );
    const toast = lastToast();
    expect(toast.type).toBe('success');
    expect(toast.actionLabel).toBeUndefined();
    expect(toast.onAction).toBeUndefined();
  });

  it('réimport dans un calendrier sans doublon → undo proposé', async () => {
    mockedExists.mockResolvedValueOnce(false);
    mockedPutEvent.mockResolvedValue(undefined);
    const { result } = renderHook(() => useCreateEvent(account, [calendar]));

    await act(async () => {
      await result.current.mutateAsync({
        calendarId: 'cal-1',
        summary: 'Imported copy',
        dtstart: new Date('2026-03-10T12:00:00Z'),
        dtend: new Date('2026-03-10T13:00:00Z'),
        allDay: false,
        attendees: [],
        withTalkRoom: false,
        organizerEmail: 'john@example.com',
        organizerName: 'John',
        uid: 'evt-copy',
      });
    });

    expect(lastToast().actionLabel).toBeTruthy();
  });

  it('undo de création → retrait local limité au calendrier cible', async () => {
    mockedPutEvent.mockResolvedValue(undefined);
    const { result } = renderHook(() => useCreateEvent(account, [calendar]));

    // UID explicite : scénario de copie importée dans un second calendrier
    // (le même UID existe déjà dans un autre calendrier du compte).
    await act(async () => {
      await result.current.mutateAsync({
        calendarId: 'cal-1',
        summary: 'Lunch',
        dtstart: new Date('2026-03-10T12:00:00Z'),
        dtend: new Date('2026-03-10T13:00:00Z'),
        allDay: false,
        attendees: [],
        withTalkRoom: false,
        organizerEmail: 'john@example.com',
        organizerName: 'John',
        uid: 'copied-uid',
      });
    });

    const toast = lastToast();
    let capturedPredicate: ((e: CalendarEvent) => boolean) | undefined;
    mockedRemove.mockImplementationOnce(async (_accountId, predicate) => {
      capturedPredicate = predicate;
      return [event];
    });

    await act(async () => {
      await toast.onAction?.();
    });

    expect(capturedPredicate).toBeDefined();
    const inTargetCalendar = {
      ...event,
      uid: 'copied-uid',
      calendarId: 'cal-1',
    };
    const sameUidOtherCalendar = {
      ...event,
      uid: 'copied-uid',
      calendarId: 'cal-2',
    };
    const occurrenceInTarget = {
      ...event,
      uid: 'copied-uid_occ_20260310',
      calendarId: 'cal-1',
    };
    expect(capturedPredicate!(inTargetCalendar)).toBe(true);
    expect(capturedPredicate!(occurrenceInTarget)).toBe(true);
    expect(capturedPredicate!(sameUidOtherCalendar)).toBe(false);
  });
});


const mockedDeleteTalkRoom = deleteTalkRoom as jest.MockedFunction<typeof deleteTalkRoom>;
const mockedCreateTalkRoom = createTalkRoom as jest.MockedFunction<typeof createTalkRoom>;
const mockedUpdateEvent = updateEvent as jest.MockedFunction<typeof updateEvent>;
const mockedFetchIcs = fetchEventIcs as jest.MockedFunction<typeof fetchEventIcs>;

const createInput = {
  calendarId: 'cal-1',
  summary: 'Lunch',
  dtstart: new Date('2026-03-10T12:00:00Z'),
  dtend: new Date('2026-03-10T13:00:00Z'),
  allDay: false,
  attendees: [],
  withTalkRoom: false,
  organizerEmail: 'john@example.com',
  organizerName: 'John',
};

describe('useCreateEvent — undo avec room Talk (#41)', () => {
  it('undo supprime aussi la room Talk créée par la mutation', async () => {
    mockedPutEvent.mockResolvedValue(undefined);
    mockedCreateTalkRoom.mockResolvedValue({ token: 'tok-abc', url: 'https://cloud.example.com/call/tok-abc' });
    const { result } = renderHook(() => useCreateEvent(account, [calendar]));

    await act(async () => {
      await result.current.mutateAsync({ ...createInput, withTalkRoom: true });
    });
    const toast = lastToast();

    mockedRemove.mockResolvedValueOnce([event]);
    await act(async () => {
      await toast.onAction?.();
    });

    expect(mockedDeleteEvent).toHaveBeenCalled();
    expect(mockedDeleteTalkRoom).toHaveBeenCalledWith(account, 'tok-abc');
  });

  it('échec du nettoyage Talk → toast erreur distinct, événement quand même supprimé', async () => {
    mockedPutEvent.mockResolvedValue(undefined);
    mockedCreateTalkRoom.mockResolvedValue({ token: 'tok-abc', url: 'https://cloud.example.com/call/tok-abc' });
    mockedDeleteTalkRoom.mockRejectedValueOnce(new Error('HTTP 500'));
    const { result } = renderHook(() => useCreateEvent(account, [calendar]));

    await act(async () => {
      await result.current.mutateAsync({ ...createInput, withTalkRoom: true });
    });
    const toast = lastToast();

    mockedRemove.mockResolvedValueOnce([event]);
    mockShowToast.mockClear();
    await act(async () => {
      await toast.onAction?.();
    });

    expect(mockedDeleteEvent).toHaveBeenCalled();
    const errToast = lastToast();
    expect(errToast.type).toBe('error');
    expect(errToast.message).toContain('Talk');
    // pas de réinsertion locale — la suppression calendrier a réussi
    expect(mockedInsert).not.toHaveBeenCalledWith([event], { trackPending: false });
  });

  it('pas de room dans la mutation → deleteTalkRoom jamais appelé', async () => {
    mockedPutEvent.mockResolvedValue(undefined);
    const { result } = renderHook(() => useCreateEvent(account, [calendar]));

    await act(async () => {
      await result.current.mutateAsync({ ...createInput });
    });
    const toast = lastToast();

    mockedRemove.mockResolvedValueOnce([event]);
    await act(async () => {
      await toast.onAction?.();
    });

    expect(mockedDeleteEvent).toHaveBeenCalled();
    expect(mockedDeleteTalkRoom).not.toHaveBeenCalled();
  });
});

describe('useUpdateEvent — undo de déplacement de série verbatim (#42)', () => {
  const originalMaster = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:series-1',
    'DTSTART;TZID=America/New_York:20261101T023000',
    'DTEND;TZID=America/New_York:20261101T033000',
    'RRULE:FREQ=WEEKLY',
    'SEQUENCE:3',
    'SUMMARY:Weekly',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  // état du serveur après le déplacement : heure ambiguë 1:30, sequence 4
  const shiftedMaster = originalMaster
    .replace('20261101T023000', '20261101T013000')
    .replace('20261101T033000', '20261101T023000')
    .replace('SEQUENCE:3', 'SEQUENCE:4');

  const seriesOccurrence: CalendarEvent = {
    ...event,
    uid: 'series-1_occ_20261108',
    href: '/remote.php/dav/calendars/x/perso/series-1.ics',
    isRecurring: true,
    dtstart: new Date('2026-11-08T07:30:00Z'),
    dtend: new Date('2026-11-08T08:30:00Z'),
  };

  it('restoreMasterIcs → écriture verbatim du master original, séquence courante + 1', async () => {
    mockedFetchIcs.mockResolvedValue(shiftedMaster);
    mockedUpdateEvent.mockResolvedValue(undefined);
    const { result } = renderHook(() => useUpdateEvent(account, [calendar]));

    await act(async () => {
      await result.current.mutateAsync({
        event: seriesOccurrence,
        input: {
          ...createInput,
          dtstart: new Date('2026-11-08T06:30:00Z'),
          dtend: new Date('2026-11-08T07:30:00Z'),
        },
        scope: 'all',
        datesOnly: true,
        restoreMasterIcs: originalMaster,
      });
    });

    expect(mockedUpdateEvent).toHaveBeenCalled();
    const written = mockedUpdateEvent.mock.calls[0][2] as string;
    // contenu verbatim du master original — pas un recalcul depuis le master déplacé
    expect(written).toContain('DTSTART;TZID=America/New_York:20261101T023000');
    expect(written).toContain('DTEND;TZID=America/New_York:20261101T033000');
    // séquence = celle du serveur actuel (4) + 1
    expect(written).toContain('SEQUENCE:5');
    expect(written).not.toContain('20261101T013000');
  });

  it('sans restoreMasterIcs → recalcul compensatoire classique', async () => {
    mockedFetchIcs.mockResolvedValue(shiftedMaster);
    mockedUpdateEvent.mockResolvedValue(undefined);
    const { result } = renderHook(() => useUpdateEvent(account, [calendar]));

    await act(async () => {
      await result.current.mutateAsync({
        event: seriesOccurrence,
        input: {
          ...createInput,
          dtstart: new Date('2026-11-08T06:30:00Z'),
          dtend: new Date('2026-11-08T07:30:00Z'),
        },
        scope: 'all',
        datesOnly: true,
      });
    });

    expect(mockedUpdateEvent).toHaveBeenCalled();
    const written = mockedUpdateEvent.mock.calls[0][2] as string;
    expect(written).toContain('SEQUENCE:5');
    // le recalcul décale le master lu — ne restaure pas verbatim 2:30 nécessairement
    expect(written).not.toBe(originalMaster);
  });
});
