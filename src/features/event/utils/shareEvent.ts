import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

import { fetchEventIcs } from '@/services/nextcloud/caldav';
import type { Account, CalendarEvent } from '@/types';

const SHARE_CACHE_TTL_MS = 60 * 60 * 1000;

async function pruneShareCache(dir: string): Promise<void> {
  try {
    const entries = await FileSystem.readDirectoryAsync(dir);
    const now = Date.now();
    await Promise.all(
      entries
        .filter((name) => now - Number(name.split('-')[0]) > SHARE_CACHE_TTL_MS || Number.isNaN(Number(name.split('-')[0])))
        .map((name) => FileSystem.deleteAsync(`${dir}${name}`, { idempotent: true }).catch(() => {}))
    );
  } catch {
    // best-effort cleanup only
  }
}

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
  // Share files are transient — the system copies them into the target app —
  // but identical titles would otherwise overwrite each other and the directory
  // would grow without bound.
  await pruneShareCache(dir);
  const fileUri = `${dir}${Date.now()}-${sanitizeFilename(event.summary ?? 'event')}.ics`;
  await FileSystem.writeAsStringAsync(fileUri, ics);

  await Sharing.shareAsync(fileUri, {
    mimeType: 'text/calendar',
    dialogTitle: event.summary ?? undefined,
    UTI: 'com.apple.ical.ics',
  });
}
