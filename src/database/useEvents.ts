import { Q } from '@nozbe/watermelondb';
import { useEffect, useRef, useState } from 'react';

import type { CalendarEvent } from '@/types';

import { useDatabase } from './DatabaseProvider';
import { mapEventToShared } from './mappers/event';
import { EVENT_OBSERVED_COLUMNS } from './observedColumns';
import Event from './models/Event';

// Identité sémantique d'une row à travers les recréations watermelon : quand la
// synchro supprime puis réinsère un événement, l'id watermelon change mais la
// clé métier reste — uid est par occurrence dans cette app, donc unique par row.
function keyOf(r: Event): string {
  return `${r.accountId}|${r.calendarId}|${r.uid}`;
}

// Snapshot des valeurs à chaque émission acceptée — JAMAIS de référence vers la
// row elle-même : watermelon mute les instances en place, comparer des objets
// retenus serait triviallement égal et étoufferait toutes les mises à jour
// (c'est exactement la mécanique de getRecordState dans subscribeToQueryWithColumns).
// Tous les champs du modèle sont des @field bruts (attendees/alarms/attachments
// restent des chaînes sérialisées) — copier la référence de la primitive suffit.
// Coût : 28 copies de primitives par row, sans sérialisation — versus 22-29 ms
// de JSON.stringify par émission sous congestion pour l'ancien fingerprint.
function snapOf(r: Event): readonly unknown[] {
  return [
    r.accountId, r.calendarId, r.uid, r.href, r.summary,
    r.description ?? null, r.location ?? null, r.start, r.end, !!r.allDay,
    r.color, r.attendees ?? null, r.organizerEmail ?? null, r.talkUrl ?? null,
    r.geo ?? null, !!r.isRecurring, r.rrule ?? null, r.recurrenceId ?? null,
    r.alarmMinutes ?? null, r.alarms ?? null, !!r.isTask, r.transp ?? null,
    r.status ?? null, r.eventColor ?? null, r.taskStatus ?? null,
    r.taskCompletedAt ?? null, r.taskPercent ?? null, r.attachments ?? null,
  ];
}

function snapshotsEqual(a: readonly unknown[], b: readonly unknown[]): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

interface PrevEmission {
  count: number;
  byKey: Map<string, readonly unknown[]>;
  collision: boolean;
}

function buildPrev(rows: Event[]): PrevEmission {
  const byKey = new Map<string, readonly unknown[]>();
  let collision = false;
  for (const row of rows) {
    const k = keyOf(row);
    // Clés dupliquées (données corrompues ou import en double) : la map
    // écraserait un snapshot et la dédup pourrait sauter un vrai changement
    // ([A,B] vs [B,B] indistinguables). On renonce alors à dédupliquer —
    // comportement dégradé identique à l'absence de dédup, jamais incorrect.
    if (byKey.has(k)) collision = true;
    byKey.set(k, snapOf(row));
  }
  return { count: rows.length, byKey, collision };
}

// Dédup des émissions à contenu identique : observeWithColumns émet sur tout
// changement de membership — y compris une suppression+réinsertion de rows au
// contenu identique (rewrite de synchro), qui ne doit pas invalider l'UI.
// Indexé par clé métier : insensible à l'ordre des rows et aux ids watermelon.
function emissionsEqual(prev: PrevEmission | null, rows: Event[]): boolean {
  if (!prev || prev.collision || prev.count !== rows.length) return false;
  // Collision côté entrant aussi ([A,B] → [A,A] : deux rows distinctes peuvent
  // matcher le même snapshot et masquer la disparition de B) — les clés vues
  // doivent couvrir exactement les rows, sinon on renonce à dédupliquer.
  const seen = new Set<string>();
  for (const row of rows) {
    const k = keyOf(row);
    if (seen.has(k)) return false;
    seen.add(k);
    const snap = prev.byKey.get(k);
    if (!snap || !snapshotsEqual(snap, snapOf(row))) return false;
  }
  return true;
}

export function useEventsForRange(accountId: string, start: Date, end: Date) {
  const database = useDatabase();
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const prevRef = useRef<PrevEmission | null>(null);

  useEffect(() => {
    prevRef.current = null;
    const query = database.get<Event>('events').query(
      Q.where('account_id', accountId),
      Q.where('start', Q.lt(end.getTime())),
      Q.where('end', Q.gte(start.getTime())),
    );
    const t0 = performance.now();
    if (__DEV__) console.log(`[eventsLogged] subscribe start=${start.toISOString().slice(0, 10)} end=${end.toISOString().slice(0, 10)}`);
    const subscription = query.observeWithColumns(EVENT_OBSERVED_COLUMNS).subscribe((rows) => {
      const t1 = performance.now();
      if (emissionsEqual(prevRef.current, rows)) {
        if (__DEV__) console.log(`[eventsLogged] emit rows=${rows.length} dedup=skip sinceSubscribe=${(t1 - t0).toFixed(0)}ms`);
        return;
      }
      const next = rows
        .map(mapEventToShared)
        .sort((a, b) => a.dtstart.getTime() - b.dtstart.getTime());
      prevRef.current = buildPrev(rows);
      const t2 = performance.now();
      if (__DEV__) console.log(`[eventsLogged] emit rows=${rows.length} map=${(t2 - t1).toFixed(1)}ms sinceSubscribe=${(t1 - t0).toFixed(0)}ms`);
      setEvents(next);
    });
    return () => subscription.unsubscribe();
  }, [accountId, start, end, database]);

  return events;
}
