import type { Session } from './session';

/** Shown on the door when the tablet could not keep its new pairing (its keystore refused it). */
export const PAIRING_NOT_SAVED = 'Couldn’t save the pairing on this tablet. It will need pairing again after a restart.';

/**
 * 1.34.1 (review 7 Dec 2026, row 46): a new pairing is saved on the tablet, but a save that fails no longer drops
 * it — the pairing code is already used up on the server, so the session is used for this run and a plain message
 * says it will need pairing again after a restart (before: no message, and the tablet stayed on the pairing screen).
 */
export async function keepPairing(s: Session, save: (s: Session) => Promise<void>): Promise<{ session: Session; warning: string | null }> {
  try {
    await save(s);
    return { session: s, warning: null };
  } catch {
    return { session: s, warning: PAIRING_NOT_SAVED };
  }
}
