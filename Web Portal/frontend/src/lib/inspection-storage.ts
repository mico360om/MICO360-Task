/**
 * Where inspection records live on this device (localStorage, one key per person and inspection) — the small part
 * of the inspection outbox that signing out needs. Speed pass (Dec 2026): kept apart from inspection-outbox.ts so
 * the script every page loads first doesn't carry the whole outbox (it loads when something waits).
 */
export interface DraftStorage {
  get(key: string): string | null;
  /** Throws when the storage is full (or unavailable). */
  set(key: string, value: string): void;
  remove(key: string): void;
  keys(): string[];
}

export const INSPECTION_PREFIX = 'mico360.inspection.';
export const inspectionKeyOf = (ownerId: string, inspectionId: string) => `${INSPECTION_PREFIX}${ownerId}.${inspectionId}`;
export const inspectionOwnerPrefix = (ownerId: string) => `${INSPECTION_PREFIX}${ownerId}.`;

export const localDraftStorage: DraftStorage = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    localStorage.setItem(key, value);
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* unavailable */
    }
  },
  keys() {
    try {
      return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((k): k is string => !!k);
    } catch {
      return [];
    }
  },
};

/**
 * Removes every inspection record of this person on this device (signing out on purpose: nothing of
 * theirs stays behind for the next person). Returns how many there were.
 */
export function removeOwnerRecords(storage: DraftStorage, ownerId: string): number {
  const keys = storage.keys().filter((k) => k.startsWith(inspectionOwnerPrefix(ownerId)));
  for (const k of keys) storage.remove(k);
  return keys.length;
}

/** Whether this person has any inspection record kept on this device (nothing kept: nothing can be waiting). */
export function hasInspectionRecords(ownerId: string, storage: DraftStorage = localDraftStorage): boolean {
  return storage.keys().some((k) => k.startsWith(inspectionOwnerPrefix(ownerId)));
}
