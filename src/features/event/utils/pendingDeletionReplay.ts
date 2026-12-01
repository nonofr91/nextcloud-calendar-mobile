import { deletePendingDeletion, listPendingDeletions, type PendingDeletionRecord } from '@/database/pendingDeletions';
import {
  hasPendingDeletion,
  markPending,
  markPendingDeletion,
  releasePending,
  releasePendingDeletion,
} from '@/database/pendingWrites';
import type { Account } from '@/types';

import { commitEventDeletion } from './deletionCommit';

export interface PendingDeletionReplayResult {
  replayed: number;
  remaining: number;
  skipped: number;
}

let replayTail: Promise<void> = Promise.resolve();

async function clearReplayedDeletion(row: PendingDeletionRecord): Promise<void> {
  try {
    await deletePendingDeletion(row.id);
  } catch (error) {
    console.warn('[pendingDeletionReplay] journal cleanup failed:', String(error));
  } finally {
    releasePendingDeletion(row.id);
    releasePending(row.eventKeys);
  }
}

async function replayRows(accounts: Account[]): Promise<PendingDeletionReplayResult> {
  const now = Date.now();
  const allRows = await listPendingDeletions();
  // Toutes les lignes réhydratent leur garde-fou immédiatement, même si leur
  // fenêtre d'undo n'est pas encore expirée : après un kill, l'utilisateur ne
  // peut plus annuler et une synchro ne doit jamais ressusciter la row locale.
  // Seules les lignes échues sont commitées dans cette passe.
  for (const row of allRows) {
    if (hasPendingDeletion(row.id)) continue;
    markPending(row.eventKeys);
    markPendingDeletion(row.id, row);
  }
  const rows = allRows.filter((row) => row.replayAfter <= now);

  let replayed = 0;
  let remaining = 0;
  let skipped = 0;

  for (const row of rows) {
    const account = accounts.find((candidate) => candidate.id === row.accountId);
    if (!account) {
      await clearReplayedDeletion(row);
      skipped += 1;
      continue;
    }

    try {
      await commitEventDeletion(account, row);
    } catch (error) {
      remaining += 1;
      console.warn('[pendingDeletionReplay] replay failed:', String(error));
      continue;
    }
    await clearReplayedDeletion(row);
    replayed += 1;
  }

  return { replayed, remaining, skipped };
}

export function replayPendingDeletions(accounts: Account[]): Promise<PendingDeletionReplayResult> {
  const run = replayTail.then(() => replayRows(accounts));
  replayTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export type PendingDeletionAccountsProvider = () => Account[];

const RETRY_DELAYS_MS = [15000, 30000, 60000, 120000, 300000] as const;

let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryAttempt = 0;

function retryDelay(): number {
  return RETRY_DELAYS_MS[Math.min(retryAttempt, RETRY_DELAYS_MS.length - 1)];
}

function advanceRetryAttempt(): void {
  retryAttempt = Math.min(retryAttempt + 1, RETRY_DELAYS_MS.length - 1);
}

// Retry en mémoire seulement : la durabilité reste portée par la row SQLite.
// Si l'app est tuée avant le timer, replayAfter est déjà passé et le replay au
// démarrage reprend immédiatement le relais.
export function schedulePendingDeletionReplay(accountsForReplay: PendingDeletionAccountsProvider): void {
  if (retryTimer !== undefined) return;
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    void replayPendingDeletions(accountsForReplay()).then((result) => {
      if (result.remaining === 0) {
        retryAttempt = 0;
        return;
      }
      advanceRetryAttempt();
      schedulePendingDeletionReplay(accountsForReplay);
    }, (error) => {
      console.warn('[pendingDeletionReplay] scheduled replay failed:', String(error));
      advanceRetryAttempt();
      schedulePendingDeletionReplay(accountsForReplay);
    });
  }, retryDelay());
}
