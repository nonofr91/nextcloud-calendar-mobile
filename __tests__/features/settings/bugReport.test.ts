import { buildDiagnostics, buildBugReportUrl, buildIssueBody, formatOsVersion } from '@/features/settings/utils/bugReport';

const baseInput = {
  accountCount: 2,
  capabilities: { talkEnabled: true, calendarApp: 'available' as const },
  lastSyncAt: Date.UTC(2026, 10, 30, 12, 0, 0),
  language: 'fr',
  foregroundSyncIntervalMinutes: 30,
  backgroundSyncIntervalMinutes: 15,
};

describe('buildDiagnostics', () => {
  it('includes sync state, intervals, account count and capabilities', () => {
    const out = buildDiagnostics(baseInput, new Date(Date.UTC(2026, 10, 30, 13, 0, 0)));
    expect(out).toContain('Accounts: 2');
    expect(out).toContain('Talk enabled: true');
    expect(out).toContain('Calendar app: available');
    expect(out).toContain('Last sync: 2026-11-30T12:00:00.000Z');
    expect(out).toContain('Foreground sync interval: 30 min');
    expect(out).toContain('Background sync interval: 15 min');
    expect(out).toContain('Language: fr');
    expect(out).toContain('Report generated: 2026-11-30T13:00:00.000Z');
  });

  it('shows never when no sync has completed', () => {
    const out = buildDiagnostics({ ...baseInput, lastSyncAt: null });
    expect(out).toContain('Last sync: never');
  });

  it('never contains server URLs or usernames', () => {
    // The input type deliberately has no field for them — this guards against
    // future regressions where raw account objects might leak in.
    const out = buildDiagnostics(baseInput);
    expect(out).not.toMatch(/https?:\/\/[^\s]*nextcloud/i);
    expect(out).not.toContain('@');
  });
});

describe('buildIssueBody', () => {
  it('embeds diagnostics in a fenced block within the template sections', () => {
    const body = buildIssueBody('line1\nline2');
    expect(body).toContain('**Describe the bug**');
    expect(body).toContain('**Diagnostics**');
    expect(body).toContain('```\nline1\nline2\n```');
  });
});

describe('buildBugReportUrl', () => {
  it('produces a parseable URL with the body encoded as query param', () => {
    const url = buildBugReportUrl('https://github.com/x/y/issues/new', 'a=b&c<d>');
    expect(url.startsWith('https://github.com/x/y/issues/new?body=')).toBe(true);
    const body = decodeURIComponent(url.split('?body=')[1]);
    expect(body).toContain('a=b&c<d>');
  });
});

describe('formatOsVersion', () => {
  it('reports the user-facing release with API level on Android', () => {
    expect(formatOsVersion('android', 35, '15')).toBe('android 15 (API 35)');
  });

  it('falls back to unknown when the release is unavailable', () => {
    expect(formatOsVersion('android', 35, undefined)).toBe('android unknown (API 35)');
  });

  it('uses the plain version string on iOS', () => {
    expect(formatOsVersion('ios', '18.2')).toBe('ios 18.2');
  });
});
