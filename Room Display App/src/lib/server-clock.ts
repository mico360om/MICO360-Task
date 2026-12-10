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

/**
 * 1.34.1 (review 7 Dec 2026, row 45): "lit until" in server time — it is compared with the server's time for night
 * dimming and screen-on, so a tablet clock that is off no longer dims the screen early (or keeps it lit too long).
 */
export function wokenUntil(offset: number, forMs: number, localMs: number = Date.now()): number {
  return serverTime(offset, localMs).getTime() + forMs;
}

/**
 * 1.34.1 (review 7 Dec 2026, row 45): the wake alarm (Android AlarmManager, RTC_WAKEUP) runs on the tablet's own
 * clock, so a start worked out in server time is moved by the kept difference — or it rings early or late by it.
 */
export function alarmAtLocal(serverMs: number, offset: number): number {
  return serverMs - offset;
}
