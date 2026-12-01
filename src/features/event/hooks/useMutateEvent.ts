import { useCallback, useRef, useState } from 'react';
import * as Crypto from 'expo-crypto';
import dayjs from 'dayjs';

import { putEvent, updateEvent, deleteEvent, moveEvent, fetchEventIcs, buildEventHref } from '@/services/nextcloud/caldav';
import { createTalkRoom, deleteTalkRoom } from '@/services/nextcloud/talk';
import { describeMutationError } from '@/services/shared/errors';
import { buildIcs, buildAllDayIcs, buildExceptionIcs, cloneEventIcs, injectExdate, truncateRruleUntil, shiftIcsDates, upsertOverride, withIcsSequence } from '@/utils/ics';
import { parseIcsObjects, extractDtstartTzid, extractSequence, extractDtstartDtend, extractExtraVeventLines, dropLocationBoundLines } from '@/utils/caldav-parse';
import { allDayAlarmMinutes } from '@/features/notifications/alerts';
import { useSettingsStore } from '@/stores/settingsStore';
import { useToast } from '@/ui/toast/ToastProvider';
import { getAccounts } from '@/hooks/useAccounts';
import i18n from '@/utils/i18n';
import {
  eventExists,
  insertEvents,
  patchByUid,
  removeWhere,
  removeWhereWithDeletionJournal,
  restoreSeries,
  snapshotByBase,
  seriesBaseUid,
  shiftSeriesDates,
} from '@/database/eventWrites';
import { cancelPendingDeletionAndInvalidateSync, deletePendingDeletion } from '@/database/pendingDeletions';
import { hasPendingDeletion, releasePending, releasePendingDeletion, releasePendingDeletionOwnership } from '@/database/pendingWrites';
import { enqueueForResource } from '@/services/shared/writeQueue';
import { eventKey, syncCalendarDelta } from '@/database/sync';
import { occurrenceSlot } from '@/features/event/occurrenceTarget';
import { commitEventDeletion, PendingDeletionSupersededError, putEventSupersedingDeletion } from '@/features/event/utils/deletionCommit';
import { schedulePendingDeletionReplay } from '@/features/event/utils/pendingDeletionReplay';
import { resolveTimezone } from '@/features/event/utils/timezone';
import type { Account, CalendarMeta, CalendarEvent, CreateEventInput, RecurrenceEditScope } from '@/types';

const TALK_URL_PATTERN = /\/call\//;

export function seriesDeltas(
  occurrence: { dtstart: Date; dtend: Date },
  nextStart: Date,
  nextEnd: Date,
): { deltaStart: number; deltaEnd: number } {
  return {
    deltaStart: nextStart.getTime() - occurrence.dtstart.getTime(),
    deltaEnd: nextEnd.getTime() - occurrence.dtend.getTime(),
  };
}

export function shiftedMasterInput(
  input: CreateEventInput,
  masterBounds: { dtstart: Date; dtend: Date },
  deltaStart: number,
  deltaEnd: number,
): CreateEventInput {
  return {
    ...input,
    dtstart: new Date(masterBounds.dtstart.getTime() + deltaStart),
    dtend: new Date(masterBounds.dtend.getTime() + deltaEnd),
  };
}

export function useAction<V, R = void>(run: (value: V) => Promise<R>): {
  mutate: (value: V) => void;
  mutateAsync: (value: V) => Promise<R>;
  isPending: boolean;
} {
  const [isPending, setIsPending] = useState(false);
  const mutateAsync = useCallback(
    async (value: V) => {
      setIsPending(true);
      try {
        return await run(value);
      } finally {
        setIsPending(false);
      }
    },
    [run],
  );
  const mutate = useCallback((value: V) => { void mutateAsync(value); }, [mutateAsync]);
  return { mutate, mutateAsync, isPending };
}

function resolveCalendar(calendars: CalendarMeta[], calendarId: string): CalendarMeta | undefined {
  return calendars.find((c) => c.id === calendarId) ?? calendars[0];
}

function resolveAlarms(input: CreateEventInput): number[] | undefined {
  if (input.alarms !== undefined) return input.alarms;
  const { timedAlerts, allDayAlerts } = useSettingsStore.getState();
  const defaults = input.allDay ? allDayAlerts.map(allDayAlarmMinutes) : timedAlerts;
  return defaults.length ? defaults : undefined;
}

function buildIcsForInput(
  uid: string,
  input: CreateEventInput,
  location: string,
  description: string,
  timezone: string,
  sequence = 0,
  extraLines: string[] = [],
): string {
  const alarms = resolveAlarms(input);
  const extras = input.rrule
    ? extraLines.filter((line) => !/^RRULE:/i.test(line))
    : extraLines;
  return input.allDay
    ? buildAllDayIcs({
        uid, summary: input.summary, description, location, geo: input.geo,
        dtstart: input.dtstart, dtend: input.dtend,
        organizerEmail: input.organizerEmail, organizerName: input.organizerName,
        attendees: input.attendees, rrule: input.rrule, alarms,
        sequence, status: input.status, transp: input.transp, extraLines: extras,
      })
    : buildIcs({
        uid, summary: input.summary, description, location, geo: input.geo,
        dtstart: input.dtstart, dtend: input.dtend,
        organizerEmail: input.organizerEmail, organizerName: input.organizerName,
        attendees: input.attendees, timezone, rrule: input.rrule, alarms,
        sequence, status: input.status, transp: input.transp, extraLines: extras,
      });
}

function withServerOrganizer(input: CreateEventInput, event: CalendarEvent): CreateEventInput {
  return event.organizerEmail
    ? { ...input, organizerEmail: event.organizerEmail }
    : input;
}

async function resolveLocationAndDescription(
  account: Account,
  input: CreateEventInput,
): Promise<{ location: string; description: string; talkRoomToken?: string }> {
  let location = input.location ?? '';
  let description = input.description ?? '';
  let talkRoomToken: string | undefined;
  if (input.withTalkRoom) {
    const room = await createTalkRoom(account, input.summary, input.talkRoomType ?? 'private');
    location = room.url;
    description = description ? `${description}\n\nTalk: ${room.url}` : `Talk: ${room.url}`;
    talkRoomToken = room.token;
  }
  return { location, description, talkRoomToken };
}

function inputDates(input: CreateEventInput): { dtstart: Date; dtend: Date } {
  if (input.allDay) {
    return {
      dtstart: dayjs(input.dtstart).startOf('day').toDate(),
      dtend: dayjs(input.dtend).startOf('day').toDate(),
    };
  }
  return { dtstart: input.dtstart, dtend: input.dtend };
}

function eventFromInput(
  uid: string,
  input: CreateEventInput,
  calendar: CalendarMeta,
  account: Account,
  resolved?: { location: string; description: string },
): CalendarEvent {
  const location = resolved?.location ?? input.location ?? '';
  const description = resolved?.description ?? input.description ?? '';
  const { dtstart, dtend } = inputDates(input);
  return {
    uid,
    href: buildEventHref(calendar, uid),
    calendarId: calendar.id,
    accountId: account.id,
    summary: input.summary,
    description: description || undefined,
    location: location || undefined,
    dtstart,
    dtend,
    allDay: input.allDay,
    color: calendar.color,
    attendees: input.attendees,
    organizerEmail: input.organizerEmail,
    talkUrl: TALK_URL_PATTERN.test(location) ? location : undefined,
    geo: input.geo,
    isRecurring: !!input.rrule,
    rrule: undefined,
    alarms: resolveAlarms(input),
    transp: input.transp,
    status: input.status,
  };
}

function expandOccurrences(
  baseUid: string,
  input: CreateEventInput,
  calendar: CalendarMeta,
  account: Account,
  resolved?: { location: string; description: string },
): CalendarEvent[] {
  const timezone = resolveTimezone(account);
  const location = resolved?.location ?? input.location ?? '';
  const description = resolved?.description ?? input.description ?? '';
  const ics = buildIcsForInput(baseUid, input, location, description, timezone, 0, input.extraLines);
  const rangeStart = dayjs(input.dtstart).subtract(1, 'month').toDate();
  const rangeEnd = dayjs(input.dtstart).add(3, 'month').toDate();
  return parseIcsObjects(
    [{ ics, href: buildEventHref(calendar, baseUid) }],
    { calendarId: calendar.id, accountId: account.id, color: calendar.color },
    rangeStart,
    rangeEnd,
  );
}

export function useCreateEvent(account: Account, calendars: CalendarMeta[]) {
  const { showToast } = useToast();
  return useAction<CreateEventInput, boolean>(
    useCallback(async (input: CreateEventInput) => {
      const calendar = resolveCalendar(calendars, input.calendarId);
      if (!calendar) return false;

      const uid = input.uid ?? Crypto.randomUUID();
      // Un import réutilise l'UID d'un événement existant : l'écriture écrase
      // alors la ressource serveur au lieu d'en créer une nouvelle. Pas d'undo
      // par suppression dans ce cas — l'événement d'origine serait perdu.
      const isOverwrite =
        input.uid !== undefined && (await eventExists(account.id, calendar.id, uid));
      const optimistic = input.rrule
        ? expandOccurrences(uid, input, calendar, account)
        : [eventFromInput(uid, input, calendar, account)];

      let marked: string[] = [];
      try {
        marked = await insertEvents(optimistic);
        const resolved = await resolveLocationAndDescription(account, input);
        const timezone = resolveTimezone(account);
        const ics = buildIcsForInput(uid, input, resolved.location, resolved.description, timezone, 0, input.extraLines);
        await putEventSupersedingDeletion(account, calendar, uid, ics);

        const real = input.rrule
          ? expandOccurrences(uid, input, calendar, account, resolved)
          : [eventFromInput(uid, input, calendar, account, resolved)];
        await insertEvents(real, { trackPending: false });

        // Annuler la création = suppression de l'événement fraîchement créé.
        // Réinsertion locale si la suppression serveur échoue.
        // Le retrait local est limité au calendrier cible : le même UID peut
        // exister dans un autre calendrier (import), ces lignes ne sont pas
        // concernées par la suppression serveur.
        showToast({
          type: 'success',
          message: i18n.t('event.created'),
          ...(isOverwrite
            ? {}
            : {
                actionLabel: i18n.t('common.undo'),
                onAction: () => {
                  void (async () => {
                    const undoRemoved = await removeWhere(
                      account.id,
                      (e) => seriesBaseUid(e.uid) === uid && e.calendarId === calendar.id,
                    );
                    const undoMarked = undoRemoved.map((e) => eventKey(e.accountId, e.calendarId, e.uid));
                    try {
                      await deleteEvent(account, buildEventHref(calendar, uid));
                      // La room Talk créée par cette mutation est orpheline une
                      // fois l'événement supprimé (#41). Échec partiel signalé à
                      // part — l'événement, lui, est bien supprimé.
                      if (resolved.talkRoomToken) {
                        try {
                          await deleteTalkRoom(account, resolved.talkRoomToken);
                        } catch (talkError) {
                          showToast({
                            type: 'error',
                            message: `${i18n.t('event.errorTalkRoomCleanup')} — ${describeMutationError(talkError)}`,
                          });
                        }
                      }
                    } catch (error) {
                      await insertEvents(undoRemoved, { trackPending: false });
                      showToast({
                        type: 'error',
                        message: `${i18n.t('event.errorDeleteFailed')} — ${describeMutationError(error)}`,
                      });
                    } finally {
                      releasePending(undoMarked);
                    }
                  })();
                },
              }),
        });
        return true;
      } catch (error) {
        await removeWhere(account.id, (e) => seriesBaseUid(e.uid) === uid, { trackPending: false });
        showToast({
          type: 'error',
          message: `${i18n.t('event.errorCreateFailed')} — ${describeMutationError(error)}`,
        });
        return false;
      } finally {
        releasePending(marked);
      }
    }, [account, calendars, showToast]),
  );
}

export function useDuplicateEvent(account: Account, calendars: CalendarMeta[]) {
  const { showToast } = useToast();
  const uidRef = useRef<string | undefined>(undefined);
  const action = useAction<{ event: CalendarEvent }>(
    useCallback(async ({ event }) => {
      const calendar = resolveCalendar(calendars, event.calendarId);
      if (!calendar) return;

      const newUid = Crypto.randomUUID();
      let cloneIcs: string;
      try {
        cloneIcs = cloneEventIcs(await fetchEventIcs(account, event.href), newUid);
      } catch (error) {
        showToast({
          type: 'error',
          message: `${i18n.t('event.errorDuplicateFailed')} — ${describeMutationError(error)}`,
        });
        return;
      }

      const optimistic = parseIcsObjects(
        [{ ics: cloneIcs, href: buildEventHref(calendar, newUid) }],
        { calendarId: calendar.id, accountId: account.id, color: calendar.color },
        dayjs(event.dtstart).subtract(1, 'month').toDate(),
        dayjs(event.dtstart).add(3, 'month').toDate(),
      );
      const marked = await insertEvents(optimistic);

      try {
        await putEvent(account, calendar, newUid, cloneIcs);
      } catch (error) {
        await removeWhere(account.id, (e) => seriesBaseUid(e.uid) === newUid, { trackPending: false });
        showToast({
          type: 'error',
          message: `${i18n.t('event.errorDuplicateFailed')} — ${describeMutationError(error)}`,
        });
        return;
      } finally {
        releasePending(marked);
      }
      uidRef.current = optimistic[0]?.uid ?? newUid;
    }, [account, calendars, showToast]),
  );
  return { ...action, getDuplicatedUid: () => uidRef.current };
}

export function useUpdateEvent(account: Account, calendars: CalendarMeta[]) {
  const { showToast } = useToast();
  return useAction<{ event: CalendarEvent; input: CreateEventInput; scope?: RecurrenceEditScope; datesOnly?: boolean; restoreMasterIcs?: string }, boolean>(
    useCallback(async ({ event, input, scope = 'all', datesOnly = false, restoreMasterIcs }) => {
      const base = seriesBaseUid(event.uid);
      const snapshot = await snapshotByBase(account.id, base);

      const { dtstart, dtend } = inputDates(input);
      const { deltaStart, deltaEnd } = seriesDeltas(event, dtstart, dtend);
      const shiftsWholeSeries = event.isRecurring && scope === 'all';
      const calendarChanged = !event.isRecurring && input.calendarId !== event.calendarId;
      const targetCal = calendarChanged ? calendars.find((c) => c.id === input.calendarId) : undefined;

      const nextLocation = input.location ?? event.location;
      const locationChanged = (nextLocation ?? '') !== (event.location ?? '');
      const dropStaleGeo = locationChanged || input.geo != null;
      const filterPreserved = (lines: string[]) =>
        dropStaleGeo ? dropLocationBoundLines(lines) : lines;

      const nonTemporalPatch = {
        summary: input.summary,
        allDay: input.allDay,
        description: input.description ?? event.description,
        location: nextLocation,
        geo: input.geo ?? (locationChanged ? undefined : event.geo),
        attendees: input.attendees,
        alarms: resolveAlarms(input),
        transp: input.transp ?? event.transp,
        status: input.status ?? event.status,
      };

      let marked: string[] = [];
      try {
        if (shiftsWholeSeries) {
          marked = await shiftSeriesDates(account.id, base, deltaStart, deltaEnd, datesOnly ? {} : nonTemporalPatch);
        } else {
          marked = await patchByUid(account.id, event.uid, {
            ...(datesOnly ? {} : nonTemporalPatch),
            dtstart,
            dtend,
            ...(targetCal && {
              calendarId: targetCal.id,
              color: targetCal.color,
              href: buildEventHref(targetCal, event.uid),
            }),
          });
        }

        // Même file que les suppressions différées : une édition d'occurrence
        // et un commit de suppression sur la même série relisent chacun l'état
        // produit par l'autre au lieu de s'écraser mutuellement.
        await enqueueForResource(`${account.id}|${event.href}`, async () => {
          const { location, description } = await resolveLocationAndDescription(account, input);
          let timezone = resolveTimezone(account);
          const scheduled = withServerOrganizer(input, event);

          if (!event.isRecurring || scope === 'all') {
            if (datesOnly) {
              const masterIcs = await fetchEventIcs(account, event.href);
              const tz = extractDtstartTzid(masterIcs) ?? timezone;
              const sequence = extractSequence(masterIcs) + 1;
              if (event.isRecurring && restoreMasterIcs) {
                // Undo d'un déplacement de série : restauration verbatim du master
                // d'origine (l'heure locale y est exacte par construction), avec la
                // séquence courante + 1. Recalculer depuis le master reparsé est
                // faux dans l'heure répétée DST — l'heure locale ambiguë y est
                // résolue vers une copie arbitraire (#42).
                await updateEvent(account, event.href, withIcsSequence(restoreMasterIcs, sequence));
              } else {
                let newStart = input.dtstart;
                let newEnd = input.dtend;
                if (event.isRecurring) {
                  const bounds = extractDtstartDtend(masterIcs);
                  if (!bounds) throw new Error('Cannot read the series master to shift it');
                  newStart = new Date(bounds.dtstart.getTime() + deltaStart);
                  newEnd = new Date(bounds.dtend.getTime() + deltaEnd);
                }
                await updateEvent(account, event.href, shiftIcsDates(masterIcs, newStart, newEnd, tz, input.allDay, sequence));
              }
            } else {
              let uid = event.uid;
              let masterInput = scheduled;
              let sequence = 0;
              let preserved: string[] = [];
              if (event.isRecurring) {
                const masterIcs = await fetchEventIcs(account, event.href);
                timezone = extractDtstartTzid(masterIcs) ?? timezone;
                sequence = extractSequence(masterIcs) + 1;
                preserved = filterPreserved(extractExtraVeventLines(masterIcs));
                const bounds = extractDtstartDtend(masterIcs);
                if (!bounds) throw new Error('Cannot read the series master to shift it');
                uid = seriesBaseUid(event.uid);
                masterInput = shiftedMasterInput(scheduled, bounds, deltaStart, deltaEnd);
              } else {
                try {
                  const masterIcs = await fetchEventIcs(account, event.href);
                  sequence = extractSequence(masterIcs) + 1;
                  preserved = filterPreserved(extractExtraVeventLines(masterIcs));
                } catch (error) {
                  console.warn('[useUpdateEvent] failed to fetch master ics for sequence/extra lines:', error);
                }
              }
              await updateEvent(account, event.href, buildIcsForInput(uid, masterInput, location, description, timezone, sequence, preserved));
            }
            if (!event.isRecurring && input.calendarId !== event.calendarId) {
              const cal = calendars.find((c) => c.id === input.calendarId);
              if (!cal) throw new Error('Target calendar not found');
              await moveEvent(account, event.href, cal, event.uid);
            }
          } else if (scope === 'this') {
            const masterIcs = await fetchEventIcs(account, event.href);
            const exIcs = buildExceptionIcs({
              uid: seriesBaseUid(event.uid), summary: input.summary, description, location,
              geo: input.geo,
              dtstart: input.dtstart, dtend: input.dtend, allDay: input.allDay,
              organizerEmail: scheduled.organizerEmail, organizerName: input.organizerName,
              attendees: input.attendees, timezone, recurrenceId: occurrenceSlot(event),
              alarms: resolveAlarms(input),
              sequence: extractSequence(masterIcs) + 1,
              status: input.status, transp: input.transp,
              extraLines: filterPreserved(extractExtraVeventLines(masterIcs)),
            });
            // The override lives in the series resource (CalDAV refuses a second one with its UID).
            await updateEvent(account, event.href, upsertOverride(masterIcs, exIcs));
          } else if (scope === 'thisAndFollowing') {
            const masterIcs = await fetchEventIcs(account, event.href);
            const oneDayBefore = dayjs(occurrenceSlot(event)).subtract(1, 'day').endOf('day').toDate();
            await updateEvent(account, event.href, truncateRruleUntil(masterIcs, oneDayBefore));
            const cal = calendars.find((c) => c.id === event.calendarId) ?? calendars.find((c) => c.id === input.calendarId);
            if (!cal) throw new Error('Calendar not found for new series');
            const newUid = Crypto.randomUUID();
            await putEvent(account, cal, newUid, buildIcsForInput(newUid, scheduled, location, description, timezone, 0, filterPreserved(extractExtraVeventLines(masterIcs))));
          }
        });
        return true;
      } catch (error) {
        await restoreSeries(account.id, base, snapshot);
        showToast({
          type: 'error',
          message: `${i18n.t('event.errorUpdateFailed')} — ${describeMutationError(error)}`,
        });
        return false;
      } finally {
        releasePending(marked);
      }
    }, [account, calendars, showToast]),
  );
}

// Suppressions en vol par série (accountId|baseUid) — le toast étant affiché
// avant l'atterrissage de l'écriture, la row reste visible et re-ouvrable
// pendant la fenêtre de congestion. Sans garde, une seconde suppression
// remplace le premier toast → le dismiss 'replaced' commit la première
// suppression serveur, et l'undo du second toast ne réinsère rien (la row a
// déjà été retirée par la première écriture) — perte de données sans recours.
const deletionsInFlight = new Set<string>();

export function useDeleteEvent(account: Account) {
  const { showToast } = useToast();
  return useAction<{ event: CalendarEvent; scope?: RecurrenceEditScope }, boolean>(
    useCallback(async ({ event, scope = 'all' }) => {
      const base = seriesBaseUid(event.uid);
      const occurrenceStart = occurrenceSlot(event).getTime();
      // Matrice de garde par scope — le design supporte les suppressions
      // concurrentes d'occurrences DISTINCTES d'une même série (les commits
      // relisent le master frais via enqueueForResource) : seules sont bloquées
      // les combinaisons qui s'écrasent mutuellement. Clés occurrence pour
      // scope 'this', clé série '|*' sinon. Conflit si : même clé exacte, une
      // suppression série en vol (toute demande), ou demande série avec une
      // suppression d'occurrence en vol.
      const seriesPrefix = `${account.id}|${base}`;
      const seriesWide = scope !== 'this';
      const guardKey = seriesWide
        ? `${seriesPrefix}|*`
        : `${seriesPrefix}|${occurrenceStart}`;
      let conflict = deletionsInFlight.has(guardKey);
      if (!conflict) {
        // Préfixe délimité : sans le séparateur, la série « team-review »
        // bloquerait « team » (startsWith naïf partageant un préfixe texte).
        const prefixed = `${seriesPrefix}|`;
        for (const k of deletionsInFlight) {
          if (!k.startsWith(prefixed)) continue;
          if (k.endsWith('|*') || seriesWide) { conflict = true; break; }
        }
      }
      if (conflict) {
        // Doublon en vol — le premier toast d'undo est encore visible et fait
        // office de feedback. Fenêtre bornée à l'atterrissage de l'écriture :
        // quelques secondes au pire sous congestion extrême.
        return false;
      }
      deletionsInFlight.add(guardKey);

      // Suppression locale immédiate — le commit serveur est différé à la fin
      // de la fenêtre d'undo (toast). Annuler = réinsertion locale pure, sans
      // aucun appel réseau puisque le serveur n'a pas encore été touché.
      // Les clés restent marquées pending pendant toute la fenêtre pour
      // empêcher la synchro de ressusciter l'événement (il existe encore
      // côté serveur tant que le commit n'a pas eu lieu).
      //
      // L'écriture n'est PAS awaitée avant le toast : sous congestion (scroll
      // actif, synchro en cours) la file des writers watermelon peut la retarder
      // de plusieurs secondes — le toast doit s'afficher tout de suite, la row
      // disparaît dès que l'écriture atterrit. La file watermelon étant FIFO,
      // undo/commit enchaînés sur `removal` s'exécutent forcément après la
      // suppression, dans l'ordre correct ; si l'écriture échoue rien n'a été
      // supprimé et insertEvents devient un no-op (dedup par clé).
      const journalDraft = {
        accountId: account.id,
        calendarId: event.calendarId,
        href: event.href,
        baseUid: base,
        scope,
        occurrenceStart: scope === 'all' ? undefined : occurrenceStart,
        cutoffDate: event.allDay && scope === 'thisAndFollowing'
          ? dayjs(occurrenceSlot(event)).format('YYYY-MM-DD')
          : undefined,
        isRecurring: !!event.isRecurring,
      };
      let removalFailed = false;
      const removal = (() => {
        let write: ReturnType<typeof removeWhereWithDeletionJournal>;
        if (!event.isRecurring || scope === 'all') {
          write = removeWhereWithDeletionJournal(account.id, (e) => seriesBaseUid(e.uid) === base, journalDraft);
        } else if (scope === 'thisAndFollowing') {
          write = removeWhereWithDeletionJournal(
            account.id,
            (e) => seriesBaseUid(e.uid) === base && new Date(e.dtstart).getTime() >= occurrenceStart,
            journalDraft,
          );
        } else {
          write = removeWhereWithDeletionJournal(account.id, (e) => e.uid === event.uid, journalDraft);
        }
        // La garde ne couvre que la fenêtre où la row est encore visible et
        // re-ouvrable — une fois l'écriture atterrie, l'événement disparaît de
        // l'UI et la course devient physiquement impossible. La fenêtre d'undo
        // restante n'a plus besoin de protection.
        const releaseGuard = () => { deletionsInFlight.delete(guardKey); };
        return write.then(
          (result) => { releaseGuard(); return result; },
          (error) => {
            releaseGuard();
            removalFailed = true;
            console.warn('[useDeleteEvent] local removal failed:', String(error));
            showToast({
              type: 'error',
              message: `${i18n.t('event.errorDeleteFailed')} — ${describeMutationError(error)}`,
            });
            return { removed: [] as CalendarEvent[], journalId: undefined };
          },
        );
      })();

      const scheduleReplay = () => schedulePendingDeletionReplay(() => {
        const fresh = getAccounts();
        return fresh.length > 0 ? fresh : [account];
      });

      const undo = async () => {
        const { removed, journalId } = await removal;
        // Un réimport réussi sur la même ressource supersedes l'intention de
        // suppression. Le vieux toast peut rester visible quelques secondes :
        // son undo ne doit alors pas réécraser la copie réimportée.
        if (journalId && !hasPendingDeletion(journalId)) return;
        try {
          await insertEvents(removed, { trackPending: false, clearDeletionJournalId: journalId });
        } catch (error) {
          // Undo est une annulation : elle ne doit jamais devenir une
          // suppression serveur différée. Le serveur n'a pas encore été
          // modifié ; purger le journal annule durablement l'intention. Si
          // cette purge échoue aussi, l'ownership live reste en place et
          // bloque tout replay dans ce processus.
          let cancellationPersisted = false;
          let recoveryCalendar: CalendarMeta | undefined;
          if (journalId) {
            try {
              const cancellation = await cancelPendingDeletionAndInvalidateSync(journalId);
              cancellationPersisted = cancellation !== undefined;
              recoveryCalendar = cancellation?.calendar;
            } catch (cleanupError) {
              console.warn('[useDeleteEvent] undo cancellation cleanup failed:', String(cleanupError));
            }
          }
          if (journalId && cancellationPersisted) {
            releasePendingDeletion(journalId);
            releasePending(removed.map((e) => eventKey(e.accountId, e.calendarId, e.uid)));
            if (recoveryCalendar) {
              const lostTimes = removed.flatMap((e) => [e.dtstart.getTime(), e.dtend.getTime()]);
              void syncCalendarDelta(account, recoveryCalendar, {
                forceFull: true,
                includeTimestamps: lostTimes,
              }).catch((syncError) => {
                console.warn('[useDeleteEvent] undo recovery sync failed:', String(syncError));
              });
            }
          }
          showToast({
            type: 'error',
            message: `${i18n.t('event.errorUndoFailed')} — ${describeMutationError(error)}`,
          });
          console.warn('[useDeleteEvent] undo restore failed:', String(error));
          return;
        }
        if (journalId) releasePendingDeletion(journalId);
        releasePending(removed.map((e) => eventKey(e.accountId, e.calendarId, e.uid)));
      };

      const commit = async () => {
        const { removed, journalId } = await removal;
        // Échec de l'écriture locale : rien n'a été supprimé ni capturé — le
        // commit est abandonné, sinon le toast erreur (qui remplace le toast
        // d'undo et déclenche ce dismiss 'replaced') supprimerait l'événement
        // côté serveur malgré le message d'échec, sans possibilité d'undo.
        if (removalFailed) return;
        const marked = removed.map((e) => eventKey(e.accountId, e.calendarId, e.uid));
        let keepPendingForRetry = false;
        let superseded = false;
        try {
          try {
            await commitEventDeletion(account, {
              href: event.href,
              scope,
              occurrenceStart: journalDraft.occurrenceStart,
              cutoffDate: journalDraft.cutoffDate,
              isRecurring: !!event.isRecurring,
              pendingDeletionId: journalId,
            });
          } catch (error) {
            if (error instanceof PendingDeletionSupersededError) {
              superseded = true;
              return;
            }
            // Après expiration de la fenêtre undo, la suppression est une
            // intention durable : ne jamais restaurer ni purger le journal sur
            // un simple échec réseau/serveur. La row reste éligible au replay
            // après restart ; le scheduler couvre le cas où l'app reste ouverte.
            if (journalId) {
              keepPendingForRetry = true;
              releasePendingDeletionOwnership(journalId);
              scheduleReplay();
              showToast({
                type: 'error',
                message: `${i18n.t('event.errorDeleteWillRetry')} — ${describeMutationError(error)}`,
              });
              return;
            }
            // Filet de sécurité pour une suppression locale sans journal
            // persistant : seul ce cas peut être restauré, car rien ne
            // garantirait sinon que l'intention survive à un redémarrage.
            await insertEvents(removed, { trackPending: false });
            showToast({
              type: 'error',
              message: `${i18n.t('event.errorDeleteFailed')} — ${describeMutationError(error)}`,
            });
            return;
          }

          if (journalId) {
            try {
              await deletePendingDeletion(journalId);
            } catch (error) {
              console.warn('[useDeleteEvent] deletion journal cleanup failed:', String(error));
            }
            releasePendingDeletion(journalId);
          }
        } finally {
          // Un commit live réussi ou restauré libère le refcount historique.
          // Un échec avec journal conservé doit au contraire le garder : le
          // replay réussi fera le release symétrique avec la purge du journal.
          if (!keepPendingForRetry && !superseded) releasePending(marked);
        }
      };

      showToast({
        type: 'success',
        message: i18n.t('event.deleted'),
        actionLabel: i18n.t('common.undo'),
        onAction: () => { void undo(); },
        onDismiss: (reason) => {
          // 'action' = undo — la réinsertion locale suffit, pas de commit.
          if (reason === 'action') return;
          void commit();
        },
      });
      return true;
    }, [account, showToast]),
  );
}
