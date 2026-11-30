import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InteractionManager } from 'react-native';
import dayjs from 'dayjs';

import { syncVisibleRange } from '@/database/sync';
import { useEventsForRange } from '@/database/useEvents';
import { useAccountStore } from '@/stores/accountStore';
import { useCalendarStore } from '@/stores/calendarStore';
import { useActiveAccount } from '@/hooks/useAccounts';
import { useCalendars } from '@/hooks/useCalendars';
import { useIsOnline } from '@/services/shared/network';
import { useSyncStatusStore } from '@/services/shared/syncStatusStore';
import { normalizeEvents } from '@/utils/normalizeEvent';
import { monthRange } from '../utils/range';
import { AGENDA_QUERY_RADIUS_DAYS } from '../utils/agendaSections';
import type { CalendarEvent } from '@/types';

const RETRY_DELAYS_MS = [15000, 30000, 60000];
const AGENDA_RECENTER_MARGIN_DAYS = 30;

export function useCalendarData(date: Date, agendaEnabled = false) {
  const activeAccountId = useAccountStore((s) => s.activeAccountId);
  const hiddenCalendarIds = useCalendarStore((s) => s.hiddenCalendarIds);
  const showCompletedTasks = useCalendarStore((s) => s.showCompletedTasks);
  const activeAccount = useActiveAccount(activeAccountId);

  const { data: calendars = [], isFetching: calsFetching } = useCalendars(activeAccount);

  const year = dayjs(date).year();
  const month = dayjs(date).month();
  const { start, end } = useMemo(() => monthRange(date), [year, month]);

  const dbEvents = useEventsForRange(activeAccountId ?? '', start, end);
  const agendaMonth = dayjs(date).startOf('month').valueOf();
  const agendaRangeRef = useRef<{ start: Date; end: Date } | null>(null);
  const agendaRange = useMemo(() => {
    const center = dayjs(agendaMonth);
    const current = agendaRangeRef.current;
    if (current) {
      const daysSinceStart = center.diff(dayjs(current.start), 'day');
      const daysUntilEnd = dayjs(current.end).diff(center.endOf('month'), 'day');
      if (
        daysSinceStart >= AGENDA_RECENTER_MARGIN_DAYS
        && daysUntilEnd >= AGENDA_RECENTER_MARGIN_DAYS
      ) {
        return current;
      }
    }
    const next = {
      start: center.subtract(AGENDA_QUERY_RADIUS_DAYS, 'day').startOf('day').toDate(),
      end: center.add(AGENDA_QUERY_RADIUS_DAYS, 'day').endOf('day').toDate(),
    };
    agendaRangeRef.current = next;
    return next;
  }, [agendaMonth]);
  const agendaDbEvents = useEventsForRange(
    agendaEnabled ? activeAccountId ?? '' : '', agendaRange.start, agendaRange.end,
  );

  const [syncing, setSyncing] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const attemptsRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const online = useIsOnline();
  const syncFailed = useSyncStatusStore((s) => s.syncFailed);
  const setSynced = useSyncStatusStore((s) => s.setSynced);
  const setSyncFailed = useSyncStatusStore((s) => s.setSyncFailed);
  const refreshNonce = useSyncStatusStore((s) => s.refreshNonce);
  const autoSyncNonce = useSyncStatusStore((s) => s.autoSyncNonce);
  const forceNextSyncRef = useRef(false);
  const [userRefreshing, setUserRefreshing] = useState(false);
  const userRefreshRef = useRef(false);

  const markUserRefresh = useCallback(() => {
    forceNextSyncRef.current = true;
    userRefreshRef.current = true;
    setUserRefreshing(true);
  }, []);

  const windowKey = `${activeAccount?.id ?? ''}|${start.getTime()}|${end.getTime()}`;
  const windowKeyRef = useRef(windowKey);
  if (windowKeyRef.current !== windowKey) {
    windowKeyRef.current = windowKey;
    attemptsRef.current = 0;
  }

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const scheduleRetry = useCallback(() => {
    const delay = RETRY_DELAYS_MS[attemptsRef.current];
    if (delay === undefined) return;
    attemptsRef.current += 1;
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = setTimeout(() => setRetryNonce((n) => n + 1), delay);
  }, []);

  const retrySync = useCallback(() => {
    attemptsRef.current = 0;
    clearRetryTimer();
    markUserRefresh();
    setRetryNonce((n) => n + 1);
  }, [clearRetryTimer, markUserRefresh]);

  const prevRefreshNonceRef = useRef(refreshNonce);
  useEffect(() => {
    if (prevRefreshNonceRef.current !== refreshNonce) {
      prevRefreshNonceRef.current = refreshNonce;
      markUserRefresh();
    }
  }, [refreshNonce, markUserRefresh]);

  const prevAccountRef = useRef(activeAccount?.id);
  useEffect(() => {
    if (prevAccountRef.current !== activeAccount?.id) {
      prevAccountRef.current = activeAccount?.id;
      useSyncStatusStore.setState({ lastSyncAt: null, syncFailed: false });
    }
  }, [activeAccount?.id]);

  const prevOnlineRef = useRef(online);
  useEffect(() => {
    const was = prevOnlineRef.current;
    prevOnlineRef.current = online;
    if (online && !was) setRetryNonce((n) => n + 1);
  }, [online]);

  useEffect(() => {
    const cancelUserRefresh = () => {
      if (userRefreshRef.current) {
        userRefreshRef.current = false;
        setUserRefreshing(false);
      }
    };
    if (!activeAccount || calendars.length === 0) {
      cancelUserRefresh();
      return;
    }
    if (calendars.some((c) => c.accountId !== activeAccount.id)) {
      if (__DEV__) {
        console.warn('[useCalendarData] stale calendars for account, skipping sync', activeAccount.id);
      }
      cancelUserRefresh();
      return;
    }
    let active = true;
    let started = false;
    const clearUserRefresh = () => {
      if (userRefreshRef.current) {
        userRefreshRef.current = false;
        setUserRefreshing(false);
      }
    };
    const runSync = async () => {
      if (!active) return;
      started = true;
      setSyncing(true);
      try {
        const force = forceNextSyncRef.current;
        forceNextSyncRef.current = false;
        const res = await syncVisibleRange(activeAccount, calendars, start, end, true, force);
        if (active) {
          if (res.failedCount > 0) {
            setSyncFailed(true);
            scheduleRetry();
          } else {
            attemptsRef.current = 0;
            setSynced(Date.now());
          }
        }
      } catch (error) {
        console.warn('[useCalendarData] syncVisibleRange failed:', String(error));
        if (active) {
          setSyncFailed(true);
          scheduleRetry();
        }
      } finally {
        if (active) {
          syncSettledRef.current = true;
          setSyncing(false);
          clearUserRefresh();
        }
      }
    };
    // Différer la synchro tant qu'une interaction (scroll, geste) est en cours :
    // pendant le scroll le thread JS est saturé et chaque écriture est 30× plus lente.
    const task = InteractionManager.runAfterInteractions(() => {
      void runSync();
    });
    return () => {
      active = false;
      task.cancel();
      if (!started) clearUserRefresh();
      setSyncing(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeAccount?.id, activeAccount?.appPassword, calendars, start.getTime(), end.getTime(), retryNonce, refreshNonce, autoSyncNonce]);

  const prepare = useMemo(() => {
    const nonEditableCalendarIds = new Set(
      calendars.filter((c) => c.isReadOnly || c.isSubscribed).map((c) => c.id),
    );
    return (events: CalendarEvent[]) => normalizeEvents(
      events.filter(
        (e) =>
          !hiddenCalendarIds.includes(e.calendarId) &&
          (showCompletedTasks || !e.isTask || !e.taskCompleted),
      ),
    ).map((e) =>
      nonEditableCalendarIds.has(e.calendarId) ? { ...e, readOnly: true } : e,
    );
  }, [hiddenCalendarIds, showCompletedTasks, calendars]);
  const allEvents = useMemo(() => prepare(dbEvents), [prepare, dbEvents]);
  const agendaEvents = useMemo(() => prepare(agendaDbEvents), [prepare, agendaDbEvents]);

  const hadEventsRef = useRef(false);
  const syncSettledRef = useRef(false);
  useEffect(() => {
    if (allEvents.length > 0) hadEventsRef.current = true;
  }, [allEvents]);
  useEffect(() => {
    hadEventsRef.current = false;
    syncSettledRef.current = false;
  }, [activeAccountId]);

  // The full overlay is a first-load affordance only. For genuinely empty
  // calendars hadEventsRef never flips, so without the settled guard every
  // later sync — window change, retry, 30-min auto-sync — would flash a
  // full-screen spinner with zero user action.
  const showFullOverlay = !syncSettledRef.current && !hadEventsRef.current && syncing && allEvents.length === 0;
  // Tant que la première synchro de la fenêtre n'a pas répondu, les libellés
  // « Aucun événement » sont des mensonges en attente : on les masque et on
  // montre des skeletons à la place (batch F — clignotement).
  const eventsUncertain = syncing && (agendaEnabled ? agendaEvents.length === 0 : allEvents.length === 0);
  const showSmallLoader = (syncing || calsFetching) && !showFullOverlay && !userRefreshing;

  return { activeAccount, calendars, allEvents, agendaEvents, showFullOverlay, showSmallLoader, syncing, eventsUncertain, userRefreshing, syncFailed, retrySync };
}
