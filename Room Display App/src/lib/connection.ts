/**
 * Is the door screen live? Only when its last request worked, its live channel (socket.io) is up and the tablet has
 * a network. Otherwise the screen keeps the last known day and says "Reconnecting…", and its buttons wait: a door
 * action is never kept to send later (nobody books a room offline).
 */
export interface LinkState {
  /** When the last status arrived (ms), null before the first. */
  lastOkAt: number | null;
  /** Failed requests in a row. */
  failures: number;
  socketUp: boolean;
  networkUp: boolean;
}

export type LinkEvent =
  | { type: 'fetchOk'; at: number }
  | { type: 'fetchFail' }
  | { type: 'socket'; up: boolean }
  | { type: 'network'; up: boolean };

export const INITIAL_LINK: LinkState = { lastOkAt: null, failures: 0, socketUp: false, networkUp: true };

export function linkReducer(s: LinkState, e: LinkEvent): LinkState {
  switch (e.type) {
    case 'fetchOk':
      return { ...s, lastOkAt: e.at, failures: 0, networkUp: true };
    case 'fetchFail':
      return { ...s, failures: s.failures + 1 };
    case 'socket':
      return { ...s, socketUp: e.up };
    case 'network':
      return { ...s, networkUp: e.up };
  }
}

export function isOnline(s: LinkState): boolean {
  return s.lastOkAt !== null && s.failures === 0 && s.socketUp && s.networkUp;
}

/** The words on the screen while not live (null when live). */
export function banner(s: LinkState): string | null {
  if (isOnline(s)) return null;
  return s.lastOkAt === null ? 'Connecting…' : 'Reconnecting…';
}

/** How long to wait before asking again after `failures` failed requests in a row (the usual 30 s when none). */
export function retryDelay(failures: number): number {
  if (failures <= 0) return 30_000;
  return Math.min(30_000, 2_000 * 2 ** (failures - 1));
}
