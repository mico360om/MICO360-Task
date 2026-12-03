import { type DoorApiOptions, DoorRequestError, codeReady, unlockKiosk } from './door-api';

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
