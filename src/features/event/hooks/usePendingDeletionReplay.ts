import { useEffect } from 'react';

import { useAccounts } from '@/hooks/useAccounts';
import { useIsOnline } from '@/services/shared/network';
import { replayPendingDeletions } from '@/features/event/utils/pendingDeletionReplay';

export function usePendingDeletionReplay(): void {
  const accounts = useAccounts();
  const online = useIsOnline();

  useEffect(() => {
    if (!online || accounts.length === 0) return;
    void replayPendingDeletions(accounts).catch((error) => {
      console.warn('[usePendingDeletionReplay] replay failed:', String(error));
    });
  }, [accounts, online]);
}
