import { create } from 'zustand';

/** Offline app (Task 15): the Sync panel is open (from the top bar's chip or the account menu's "Sync"). */
export const useSyncPanel = create<{ open: boolean }>(() => ({ open: false }));

export const openSyncPanel = () => useSyncPanel.setState({ open: true });
export const closeSyncPanel = () => useSyncPanel.setState({ open: false });
