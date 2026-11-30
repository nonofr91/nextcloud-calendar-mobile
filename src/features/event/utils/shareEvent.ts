import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

import { fetchEventIcs } from '@/services/nextcloud/caldav';
import type { Account, CalendarEvent } from '@/types';

function sanitizeFilename(name: string): string {
  const cleaned = name.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 60) : 'event';
}

/**
 * Shares the exact server copy of the event as an .ics file through the
 * system share sheet. The server copy is preferred over a local rebuild:
 * it carries recurrence exceptions, attachments metadata and any field the
 * app does not model — the recipient gets the event as it really is.
 */
export async function shareEventIcs(account: Account, event: CalendarEvent): Promise<void> {
  if (!event.href) throw new Error('share-event-no-href');
  if (!(await Sharing.isAvailableAsync())) throw new Error('sharing-unavailable');

  const ics = await fetchEventIcs(account, event.href);

  const root = FileSystem.cacheDirectory;
  if (!root) throw new Error('no-cache-directory');
  const dir = `${root}shared-events/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  const fileUri = `${dir}${sanitizeFilename(event.summary ?? 'event')}.ics`;
  await FileSystem.writeAsStringAsync(fileUri, ics);

  await Sharing.shareAsync(fileUri, {
    mimeType: 'text/calendar',
    dialogTitle: event.summary ?? undefined,
    UTI: 'com.apple.ical.ics',
  });
}
