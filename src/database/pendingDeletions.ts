import { Model, Q } from '@nozbe/watermelondb';
import type { CalendarMeta, RecurrenceEditScope } from '@/types';

import { getDatabaseInstance } from './DatabaseProvider';
import Calendar from './models/Calendar';
import PendingDeletion from './models/PendingDeletion';
import { markPendingDeletionSuperseded, releasePending, releasePendingDeletion } from './pendingWrites';
import { safeWrite } from './utils/safeTransaction';

export interface PendingDeletionDraft {
  accountId: string;
  calendarId: string;
  href: string;
  baseUid: string;
  scope: RecurrenceEditScope;
  occurrenceStart?: number;
  cutoffDate?: string;
  isRecurring: boolean;
}

export interface PendingDeletionRecord extends PendingDeletionDraft {
  id: string;
  eventKeys: string[];
  replayAfter: number;
  createdAt: number;
}

const deletions = () => getDatabaseInstance().get<PendingDeletion>('pending_deletions');

export function preparePendingDeletion(
  draft: PendingDeletionDraft,
  eventKeys: readonly string[],
): PendingDeletion {
  return deletions().prepareCreate((row) => {
    row.accountId = draft.accountId;
    row.calendarId = draft.calendarId;
    row.href = draft.href;
    row.baseUid = draft.baseUid;
    row.scope = draft.scope;
    row.occurrenceStart = draft.occurrenceStart;
    row.cutoffDate = draft.cutoffDate;
    row.eventKeys = JSON.stringify(eventKeys);
    row.replayAfter = Date.now() + 5000;
    row.isRecurring = draft.isRecurring;
    row.createdAt = Date.now();
  });
}

function parseEventKeys(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string') : [];
  } catch {
    return [];
  }
}

function mapRow(row: PendingDeletion): PendingDeletionRecord {
  return {
    id: row.id,
    accountId: row.accountId,
    calendarId: row.calendarId,
    href: row.href,
    baseUid: row.baseUid,
    scope: row.scope as RecurrenceEditScope,
    occurrenceStart: row.occurrenceStart,
    cutoffDate: row.cutoffDate,
    eventKeys: parseEventKeys(row.eventKeys),
    replayAfter: row.replayAfter,
    isRecurring: row.isRecurring,
    createdAt: row.createdAt,
  };
}

export async function listPendingDeletions(): Promise<PendingDeletionRecord[]> {
  const rows = await deletions().query().fetch();
  return rows.map(mapRow);
}

export async function findPendingDeletion(id: string): Promise<PendingDeletion | undefined> {
  try {
    return await deletions().find(id);
  } catch {
    return undefined;
  }
}

export async function deletePendingDeletion(id: string): Promise<void> {
  const db = getDatabaseInstance();
  await safeWrite(db, async () => {
    const row = await findPendingDeletion(id);
    if (row) await row.destroyPermanently();
  }, 10000, 'deletePendingDeletion');
}

export async function deletePendingDeletionsForResource(
  accountId: string,
  calendarId: string,
  href: string,
): Promise<number> {
  const rows = await deletions()
    .query(
      Q.where('account_id', accountId),
      Q.where('calendar_id', calendarId),
      Q.where('href', href),
    )
    .fetch();
  if (rows.length === 0) return 0;
  const db = getDatabaseInstance();
  await safeWrite(db, async () => {
    for (const row of rows) await row.destroyPermanently();
  }, 10000, 'deletePendingDeletionsForResource');
  for (const row of rows) {
    markPendingDeletionSuperseded(row.id);
    releasePendingDeletion(row.id);
    releasePending(parseEventKeys(row.eventKeys));
  }
  return rows.length;
}

export interface PendingDeletionCancellation {
  calendar?: CalendarMeta;
}

// Annulation undo : la suppression ne doit plus être rejouée, mais les rows
// locales peuvent être restées tombstoned si la restauration précédente a
// échoué. Invalider le token dans le même batch que la purge garantit que la
// prochaine synchro repart en full et récupère la copie serveur inchangée.
export async function cancelPendingDeletionAndInvalidateSync(
  id: string,
): Promise<PendingDeletionCancellation | undefined> {
  const row = await findPendingDeletion(id);
  if (!row) return undefined;
  const db = getDatabaseInstance();
  const calendarRow = (
    await db.get<Calendar>('calendars')
      .query(Q.where('account_id', row.accountId), Q.where('remote_id', row.calendarId))
      .fetch()
  )[0];
  await safeWrite(db, async () => {
    const ops: Model[] = [row.prepareDestroyPermanently()];
    if (calendarRow) {
      ops.push(calendarRow.prepareUpdate((record) => {
        record.syncToken = undefined;
      }));
    }
    await db.batch(...ops);
  }, 10000, 'cancelPendingDeletionAndInvalidateSync');
  return {
    calendar: calendarRow ? {
      id: calendarRow.remoteId,
      accountId: calendarRow.accountId,
      displayName: calendarRow.displayName,
      color: calendarRow.color,
      ctag: calendarRow.ctag,
      url: calendarRow.url,
      slug: calendarRow.slug,
      isSubscribed: calendarRow.isSubscribed,
      isReadOnly: calendarRow.isReadOnly,
      sourceUrl: calendarRow.sourceUrl,
      supportsEvents: calendarRow.supportsEvents,
      order: calendarRow.calendarOrder,
      isShared: calendarRow.isShared,
    } : undefined,
  };
}
