import { deletePendingDeletion, listPendingDeletions, type PendingDeletionRecord } from '@/database/pendingDeletions';
import {
  hasPendingDeletion,
  isPendingDeletionLive,
  markPending,
  markPendingDeletion,
  releasePending,
  releasePendingDeletion,
} from '@/database/pendingWrites';
import type { Account } from '@/types';

import { commitEventDeletion, PendingDeletionSupersededError } from './deletionCommit';

export interface PendingDeletionReplayResult {
  replayed: number;
  remaining: number;
  skipped: number;
  nextReplayAt?: number;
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

function hydrateRows(rows: PendingDeletionRecord[]): void {
  // Toutes les lignes réhydratent leur garde-fou immédiatement, même si leur
  // fenêtre d'undo n'est pas encore expirée : après un kill, l'utilisateur ne
  // peut plus annuler et une synchro ne doit jamais ressusciter la row locale.
  for (const row of rows) {
    if (hasPendingDeletion(row.id)) continue;
    markPending(row.eventKeys);
    markPendingDeletion(row.id, row);
  }
}

export async function hydratePendingDeletionGuards(): Promise<void> {
  hydrateRows(await listPendingDeletions());
}

async function replayRows(accounts: Account[]): Promise<PendingDeletionReplayResult> {
  const now = Date.now();
  const allRows = await listPendingDeletions();
  hydrateRows(allRows);
  // Une row live appartient au toast/undo ou au commit qui l'a créée. Tant que
  // cette ownership n'est pas transférée, le replay ne doit pas la lire — sinon
  // un undo timely mais bloqué derrière un writer peut être contourné.
  const replayableRows = allRows.filter((row) => !isPendingDeletionLive(row.id));
  const rows = replayableRows.filter((row) => row.replayAfter <= now);
  const futureReplayTimes = replayableRows
    .filter((row) => row.replayAfter > now)
    .map((row) => row.replayAfter);
  const nextReplayAt = futureReplayTimes.length > 0 ? Math.min(...futureReplayTimes) : undefined;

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
      await commitEventDeletion(account, { ...row, pendingDeletionId: row.id });
    } catch (error) {
      if (error instanceof PendingDeletionSupersededError) {
        skipped += 1;
        continue;
      }
      remaining += 1;
      console.warn('[pendingDeletionReplay] replay failed:', String(error));
      continue;
    }
    await clearReplayedDeletion(row);
    replayed += 1;
  }

  const result = { replayed, remaining, skipped };
  return nextReplayAt === undefined ? result : { ...result, nextReplayAt };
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
let retryTimerAt = 0;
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
export function schedulePendingDeletionReplay(
  accountsForReplay: PendingDeletionAccountsProvider,
  delayMs = retryDelay(),
): void {
  const runAt = Date.now() + delayMs;
  if (retryTimer !== undefined && retryTimerAt <= runAt) return;
  if (retryTimer !== undefined) clearTimeout(retryTimer);
  retryTimerAt = runAt;
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    retryTimerAt = 0;
    void replayPendingDeletions(accountsForReplay()).then((result) => {
      const nextDeadlineDelay = result.nextReplayAt === undefined
        ? undefined
        : Math.max(result.nextReplayAt - Date.now(), 0);
      if (result.remaining === 0) {
        retryAttempt = 0;
        if (nextDeadlineDelay !== undefined) schedulePendingDeletionReplay(accountsForReplay, nextDeadlineDelay);
        return;
      }
      advanceRetryAttempt();
      const failureDelay = retryDelay();
      schedulePendingDeletionReplay(
        accountsForReplay,
        nextDeadlineDelay === undefined ? failureDelay : Math.min(nextDeadlineDelay, failureDelay),
      );
    }, (error) => {
      console.warn('[pendingDeletionReplay] scheduled replay failed:', String(error));
      advanceRetryAttempt();
      schedulePendingDeletionReplay(accountsForReplay);
    });
  }, delayMs);
}
