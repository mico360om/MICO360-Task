import type { DoorStatus } from './door-types';

/**
 * The door shows the server's time, not the tablet's (a tablet's clock can be minutes off): each status carries the
 * server's `now`; the difference to the tablet's clock when it arrived is kept and added to the tablet's clock for
 * the time shown, "N min left" and night dimming.
 */
export function clockOffset(status: Pick<DoorStatus, 'now'>, localMs: number = Date.now()): number {
  const server = Date.parse(status.now);
  return Number.isFinite(server) ? server - localMs : 0;
}

/** The server's time now, from the kept difference. */
export function serverTime(offset: number, localMs: number = Date.now()): Date {
  return new Date(localMs + offset);
}
