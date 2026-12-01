import dayjs from 'dayjs';

import { deleteEvent, fetchEventIcs, updateEvent } from '@/services/nextcloud/caldav';
import { enqueueForResource } from '@/services/shared/writeQueue';
import { injectExdate, truncateRruleUntil } from '@/utils/ics';
import type { Account, RecurrenceEditScope } from '@/types';

import { resolveTimezone } from './timezone';

export interface DeletionCommitInput {
  href: string;
  scope: RecurrenceEditScope;
  occurrenceStart?: number;
  isRecurring: boolean;
}

function isNotFoundError(error: unknown): boolean {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    return (error as { status?: unknown }).status === 404;
  }
  return error instanceof Error && /\b404\b/.test(error.message);
}

export async function commitEventDeletion(account: Account, input: DeletionCommitInput): Promise<void> {
  await enqueueForResource(`${account.id}|${input.href}`, async () => {
    if (!input.isRecurring || input.scope === 'all') {
      try {
        await deleteEvent(account, input.href);
      } catch (error) {
        if (!isNotFoundError(error)) throw error;
      }
      return;
    }

    let masterIcs: string;
    try {
      masterIcs = await fetchEventIcs(account, input.href);
    } catch (error) {
      if (isNotFoundError(error)) return;
      throw error;
    }

    if (input.occurrenceStart === undefined) {
      throw new Error('Missing occurrence start for scoped recurring deletion');
    }
    const occurrence = new Date(input.occurrenceStart);
    if (input.scope === 'this') {
      await updateEvent(account, input.href, injectExdate(masterIcs, occurrence, resolveTimezone(account)));
    } else if (input.scope === 'thisAndFollowing') {
      const oneDayBefore = dayjs(occurrence).subtract(1, 'day').endOf('day').toDate();
      await updateEvent(account, input.href, truncateRruleUntil(masterIcs, oneDayBefore));
    }
  });
}
