import type { FastifyInstance } from 'fastify';
import { HttpError } from '../../lib/http-errors';

/**
 * Owner, Dec 2026: System Settings → "Meeting rooms: On/Off" (the `rooms.enabled` system setting, on by default).
 * Off: Rooms is hidden for everyone (administrators too), every rooms address answers 404 ROOMS_OFF, door screens
 * show that rooms are not in use, and the rooms' background jobs wait. Nothing is deleted or changed: turned on
 * again, everything is as it was.
 */
export const ROOMS_SETTING_KEY = 'rooms.enabled';
export const ROOMS_OFF_CODE = 'ROOMS_OFF';
export const ROOMS_OFF_MESSAGE = 'Meeting rooms are turned off.';

export class RoomsOffError extends HttpError {
  constructor() {
    super(ROOMS_OFF_MESSAGE, ROOMS_OFF_CODE, 404);
  }
}

/**
 * The rooms addresses: rooms and bookings, buildings, Admin › Manage rooms (photos, plans, door screens, door
 * templates), Room approvals, room PINs, the door screens' own addresses and their QR requests, Reports › Rooms.
 * Matched on the address itself, so rooms addresses added later under these names are covered too.
 */
const ROOMS_PATH =
  /^\/api\/v1\/(?:rooms|room-[^/?.]+|buildings|door|door-[^/?.]+|admin\/(?:rooms|room-[^/?.]+|buildings|door[^/?.]*)|reports\/rooms|users\/me\/room-pin)(?:[/?.]|$)/;

export function isRoomsPath(url: string): boolean {
  return ROOMS_PATH.test(url);
}

/**
 * 1.34.1 (review 7 Dec 2026, row 43): what still works while rooms are off, so a door tablet can be taken out of
 * use — "Leave kiosk mode" and "Unpair" at the screen (an administrator's code), and on the website the door screens'
 * list, a new code for one, and turning one off. Nothing that books or shows a room.
 */
const STILL_OPEN_WHEN_OFF: Array<{ method: string; path: RegExp }> = [
  { method: 'POST', path: /^\/api\/v1\/door\/(?:unlock|unpair)(?:[/?]|$)/ },
  { method: 'GET', path: /^\/api\/v1\/admin\/room-tablets(?:\?|$)/ },
  { method: 'POST', path: /^\/api\/v1\/admin\/room-tablets\/[^/?]+\/code(?:\?|$)/ },
  { method: 'DELETE', path: /^\/api\/v1\/admin\/room-tablets\/[^/?]+(?:\?|$)/ },
];

export function isOpenWhenRoomsOff(method: string, url: string): boolean {
  return STILL_OPEN_WHEN_OFF.some((r) => r.method === method.toUpperCase() && r.path.test(url));
}

export interface RoomsSwitch {
  /** Are meeting rooms on? Read from the setting, kept for a few seconds. */
  enabled(): Promise<boolean>;
  /** A change saved on this server: counts at once. */
  changed(on: boolean): void;
}

/**
 * The switch, read through `read` (the system setting). Kept for `ttlMs` so a busy page doesn't read it on every
 * request; a change made here counts at once. A failed read keeps the last answer (none yet: on, the default).
 */
export function createRoomsSwitch(read: () => Promise<boolean>, opts: { ttlMs?: number; now?: () => number } = {}): RoomsSwitch {
  const ttl = opts.ttlMs ?? 5000;
  const now = opts.now ?? Date.now;
  let known: { on: boolean; at: number } | null = null;
  let pending: Promise<boolean> | null = null;
  return {
    async enabled() {
      if (known && now() - known.at < ttl) return known.on;
      pending ??= read()
        .then((on) => {
          known = { on, at: now() };
          return on;
        })
        .catch(() => known?.on ?? true)
        .finally(() => {
          pending = null;
        });
      return pending;
    },
    changed(on) {
      known = { on, at: now() };
    },
  };
}

/** A background job of the rooms (the minute sweep, booking upcoming meetings) that waits while rooms are off. */
export function whileRoomsOn(sw: Pick<RoomsSwitch, 'enabled'>, job: () => Promise<unknown>): () => Promise<void> {
  return async () => {
    if (!(await sw.enabled())) return;
    await job();
  };
}

/**
 * Every rooms address (but the few that take a door tablet out of use) answers 404 ROOMS_OFF while rooms are off — before sign-in is checked, so administrators,
 * staff, door screens and signed-out callers all get the same answer. System Settings itself is never a rooms
 * address (the switch is the only way back).
 */
export function registerRoomsGuard(app: FastifyInstance, enabled: () => Promise<boolean>): void {
  app.addHook('onRequest', async (req) => {
    if (!isRoomsPath(req.url) || isOpenWhenRoomsOff(req.method, req.url)) return;
    if (!(await enabled())) throw new RoomsOffError();
  });
}
