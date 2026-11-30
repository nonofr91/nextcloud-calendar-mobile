const mockShareAsync = jest.fn(async (_uri: string, _opts: { mimeType?: string }) => {});
const mockIsAvailable = jest.fn(async () => true);
const mockWrite = jest.fn(async (_uri: string, _data: string) => {});
const mockMkdir = jest.fn(async (_uri: string, _opts: { intermediates?: boolean }) => {});
const mockFetchIcs = jest.fn(async () => 'BEGIN:VCALENDAR\nEND:VCALENDAR');

jest.mock('expo-sharing', () => ({
  isAvailableAsync: () => mockIsAvailable(),
  shareAsync: (uri: string, opts: object) => mockShareAsync(uri, opts),
}));

jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  makeDirectoryAsync: (uri: string, opts: object) => mockMkdir(uri, opts),
  writeAsStringAsync: (uri: string, data: string) => mockWrite(uri, data),
}));

jest.mock('@/services/nextcloud/caldav', () => ({
  fetchEventIcs: () => mockFetchIcs(),
}));

import { shareEventIcs } from '@/features/event/utils/shareEvent';

const account = { id: 'acc-1' } as never;
const event = { uid: 'u-1', href: '/remote.php/dav/calendars/x/perso/u-1.ics', summary: 'Dentiste' } as never;

describe('shareEventIcs', () => {
  beforeEach(() => jest.clearAllMocks());

  it('writes the exact server ICS to cache and shares it as text/calendar', async () => {
    await shareEventIcs(account, event);
    expect(mockFetchIcs).toHaveBeenCalledTimes(1);
    const [fileUri, content] = mockWrite.mock.calls[0];
    expect(fileUri).toMatch(/^file:\/\/\/cache\/shared-events\/.*\.ics$/);
    expect(fileUri).toContain('Dentiste');
    expect(content).toBe('BEGIN:VCALENDAR\nEND:VCALENDAR');
    const [sharedUri, opts] = mockShareAsync.mock.calls[0];
    expect(sharedUri).toBe(fileUri);
    expect(opts.mimeType).toBe('text/calendar');
  });

  it('refuses events without a server href — nothing is fetched nor shared', async () => {
    await expect(shareEventIcs(account, { uid: 'u-2', href: '', summary: 'X' } as never)).rejects.toThrow();
    expect(mockFetchIcs).not.toHaveBeenCalled();
    expect(mockShareAsync).not.toHaveBeenCalled();
  });

  it('sanitizes hostile summaries in the filename', async () => {
    await shareEventIcs(account, { uid: 'u-3', href: '/x.ics', summary: 'a/b\\c:d*e?f"g<h>i|j' } as never);
    const [fileUri] = mockWrite.mock.calls[0];
    const filename = (fileUri as string).split('/').pop()!;
    expect(filename).not.toMatch(/[\/\\:*?"<>|]/);
    expect(filename).toMatch(/^\d+-abcdefghij\.ics$/);
  });
});
