import type { RecurrenceEditScope } from '@/types';

import { getDatabaseInstance } from './DatabaseProvider';
import PendingDeletion from './models/PendingDeletion';
import { safeWrite } from './utils/safeTransaction';

export interface PendingDeletionDraft {
  accountId: string;
  calendarId: string;
  href: string;
  baseUid: string;
  scope: RecurrenceEditScope;
  occurrenceStart?: number;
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
