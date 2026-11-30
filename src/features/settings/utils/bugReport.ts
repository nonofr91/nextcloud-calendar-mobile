import { Platform } from 'react-native';
import Constants from 'expo-constants';

import type { ServerCapabilities } from '@/types';

export interface DiagnosticsInput {
  accountCount: number;
  capabilities: ServerCapabilities;
  lastSyncAt: number | null;
  language: string;
  foregroundSyncIntervalMinutes: number;
  backgroundSyncIntervalMinutes: number;
}

/**
 * Platform.Version is the API level on Android (35), not the user-facing
 * release (15) — diagnostics must report what users recognize.
 */
export function formatOsVersion(os: string, version: string | number, androidRelease?: string): string {
  if (os === 'android') return `android ${androidRelease ?? 'unknown'} (API ${version})`;
  return `${os} ${version}`;
}

/**
 * Diagnostic block attached to bug reports. Deliberately privacy-safe: counts
 * and versions only — no server URL, no username, no calendar content.
 */
export function buildDiagnostics(input: DiagnosticsInput, now: Date = new Date()): string {
  const appVersion = Constants.expoConfig?.version ?? 'unknown';
  const device = Constants.deviceName ?? 'unknown';
  const os = formatOsVersion(Platform.OS, Platform.Version, (Platform.constants as { Release?: string }).Release);
  const lastSync = input.lastSyncAt
    ? new Date(input.lastSyncAt).toISOString()
    : 'never';
  return [
    `App version: ${appVersion}`,
    `Device: ${device}`,
    `OS: ${os}`,
    `Language: ${input.language}`,
    `Accounts: ${input.accountCount}`,
    `Calendar app: ${input.capabilities.calendarApp}`,
    `Talk enabled: ${input.capabilities.talkEnabled}`,
    `Last sync: ${lastSync}`,
    `Foreground sync interval: ${input.foregroundSyncIntervalMinutes} min`,
    `Background sync interval: ${input.backgroundSyncIntervalMinutes} min`,
    `Report generated: ${now.toISOString()}`,
  ].join('\n');
}

const ISSUE_SECTIONS = `**Describe the bug**


**To Reproduce**
1.

**Expected behavior**


**Screenshots**


**Nextcloud server version**


**Additional context**


**Diagnostics**
`;

export function buildIssueBody(diagnostics: string): string {
  return `${ISSUE_SECTIONS}\`\`\`\n${diagnostics}\n\`\`\`\n`;
}

export function buildBugReportUrl(baseIssuesUrl: string, diagnostics: string): string {
  return `${baseIssuesUrl}?body=${encodeURIComponent(buildIssueBody(diagnostics))}`;
}
