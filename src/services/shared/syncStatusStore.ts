import { create } from 'zustand';

interface SyncStatusState {
  lastSyncAt: number | null;
  syncFailed: boolean;
  setSynced: (at: number) => void;
  setSyncFailed: (failed: boolean) => void;
}

export const useSyncStatusStore = create<SyncStatusState>()((set) => ({
  lastSyncAt: null,
  syncFailed: false,
  setSynced: (at) => set({ lastSyncAt: at, syncFailed: false }),
  setSyncFailed: (failed) => set({ syncFailed: failed }),
}));
