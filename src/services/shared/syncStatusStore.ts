import { create } from 'zustand';

interface SyncStatusState {
  lastSyncAt: number | null;
  syncFailed: boolean;
  refreshNonce: number;
  autoSyncNonce: number;
  setSynced: (at: number) => void;
  setSyncFailed: (failed: boolean) => void;
  requestRefresh: () => void;
  requestAutoSync: () => void;
}

export const useSyncStatusStore = create<SyncStatusState>()((set) => ({
  lastSyncAt: null,
  syncFailed: false,
  refreshNonce: 0,
  autoSyncNonce: 0,
  requestRefresh: () => set((state) => ({ refreshNonce: state.refreshNonce + 1 })),
  requestAutoSync: () => set((state) => ({ autoSyncNonce: state.autoSyncNonce + 1 })),
  setSynced: (at) => set({ lastSyncAt: at, syncFailed: false }),
  setSyncFailed: (failed) => set({ syncFailed: failed }),
}));
