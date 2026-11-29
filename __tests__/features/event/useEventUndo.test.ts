import { renderHook, act } from '@testing-library/react-native';
import { useDeleteEvent, useCreateEvent } from '@/features/event/hooks/useMutateEvent';
import { deleteEvent, putEvent, buildEventHref } from '@/services/nextcloud/caldav';
import { insertEvents, removeWhere, eventExists } from '@/database/eventWrites';
import { releasePending } from '@/database/pendingWrites';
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
}));

jest.mock('@/database/eventWrites', () => {
  const actual = jest.requireActual('@/database/eventWrites');
  return {
    ...actual,
    insertEvents: jest.fn(async () => ['acc-1|cal-1|evt-1']),
    removeWhere: jest.fn(),
    patchByUid: jest.fn(),
    shiftSeriesDates: jest.fn(),
    snapshotByBase: jest.fn(),
    restoreSeries: jest.fn(),
    eventExists: jest.fn(async () => false),
  };
});

jest.mock('@/database/pendingWrites', () => ({
  releasePending: jest.fn(),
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

    expect(mockedInsert).toHaveBeenCalledWith([event], { trackPending: false });
    expect(mockedDeleteEvent).not.toHaveBeenCalled();
    expect(mockedRelease).toHaveBeenCalled();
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
    expect(mockedRelease).toHaveBeenCalled();
  });

  it('échec du commit → réinsertion locale + toast erreur', async () => {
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
    expect(mockedInsert).toHaveBeenCalledWith([event], { trackPending: false });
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
