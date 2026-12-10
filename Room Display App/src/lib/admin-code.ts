import { type DoorApiOptions, DoorRequestError, codeReady, unlockKiosk } from './door-api';
import { DEFAULT_SERVER, parseServer } from './server-address';

/**
 * An administrator's pairing code typed at the screen — checked by the server, never used to pair:
 * "Leave kiosk mode" on the pairing screen, and "Unpair" (hold the room's name) on the door screen.
 */
const notACode = () => new DoorRequestError('Type the administrator’s 8-character code.', 'PAIRING_CODE', 400);

/** Leave kiosk mode: the code is checked first; the lock comes off only when it is good. */
export async function leaveKioskWithCode(o: Omit<DoorApiOptions, 'token'>, code: string, leave: () => Promise<unknown>): Promise<void> {
  if (!codeReady(code)) throw notACode();
  await unlockKiosk(o, code);
  await leave();
}

/** Unpair: the server is told (with this screen's code) before the tablet forgets its token — so no "offline" alert. */
export async function unpairWithCode(api: { unpair(code: string): Promise<unknown> }, code: string, onUnpaired: () => void): Promise<void> {
  if (!codeReady(code)) throw notACode();
  await api.unpair(code);
  onUnpaired();
}

/**
 * 1.34.1 (review 7 Dec 2026, row 6): the server that checks "Leave kiosk mode" is the one the tablet was paired with
 * (kept as mico360.door.server), or the built-in one when it was never paired — never the "Server" field, or anyone
 * could type the address of their own server, have it say yes, and take the kiosk lock off.
 */
export function kioskUnlockServer(stored: string | null): { apiBase: string } {
  const s = stored ? parseServer(stored) : null;
  if (s?.ok) return { apiBase: s.apiBase };
  const d = parseServer(DEFAULT_SERVER);
  return { apiBase: d.ok ? d.apiBase : `${DEFAULT_SERVER}/api/v1` };
}

/** Leave kiosk mode on the pairing screen: the code is checked by the paired (or built-in) server only. */
export async function leaveKioskAtPairedServer(o: { stored: string | null; fetchImpl?: typeof fetch }, code: string, leave: () => Promise<unknown>): Promise<void> {
  await leaveKioskWithCode({ ...kioskUnlockServer(o.stored), ...(o.fetchImpl ? { fetchImpl: o.fetchImpl } : {}) }, code, leave);
}
