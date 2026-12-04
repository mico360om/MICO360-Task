import type { DoorAction, DoorStaff, DoorStatus, QrRequest, QrState } from './door-types';

/** Who tapped their name, and the PIN they typed (PIN rooms; null: nobody needs to say — Book now, Anyone). */
export type DoorPersonPin = { userId: string; pin: string } | null;

/**
 * The door's calls to the server: its own device token in the X-Door-Token header (never a person's sign-in),
 * with a timeout so a dead network shows "Reconnecting" quickly instead of hanging.
 */
export class DoorRequestError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Not a server answer: the request never got through (offline, timed out). */
export const NETWORK = 'NETWORK';

export interface DoorApiOptions {
  apiBase: string;
  token: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export async function doorFetch<T>(o: DoorApiOptions, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const f = o.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 12_000);
  let res: Response;
  try {
    res = await f(`${o.apiBase}${path}`, {
      method,
      headers: { Accept: 'application/json', ...(o.token ? { 'X-Door-Token': o.token } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch {
    throw new DoorRequestError('Can’t reach the server. Check the Wi-Fi.', NETWORK, 0);
  } finally {
    clearTimeout(timer);
  }
  const json = (await res.json().catch(() => null)) as { data?: T; error?: { code?: string; message?: string } } | null;
  if (!res.ok) throw new DoorRequestError(json?.error?.message ?? 'That didn’t work. Please try again.', json?.error?.code ?? 'ERROR', res.status);
  return json?.data as T;
}

export const isUnpaired = (err: unknown) => err instanceof DoorRequestError && err.code === 'DOOR_UNPAIRED';

export function doorApi(o: Omit<DoorApiOptions, 'token'> & { token: string }) {
  return {
    status: () => doorFetch<DoorStatus>(o, 'GET', '/door/status'),
    heartbeat: (battery: number | null, appVersion: string) => doorFetch<{ ok: boolean }>(o, 'POST', '/door/heartbeat', { battery, appVersion }),
    act: (action: DoorAction, minutes: number | null, person: DoorPersonPin) =>
      doorFetch<{ message: string; status: DoorStatus }>(o, 'POST', '/door/actions', { action, minutes, ...(person ? { userId: person.userId, pin: person.pin } : {}) }),
    qr: (action: DoorAction, minutes: number | null) => doorFetch<QrRequest>(o, 'POST', '/door/qr', { action, minutes }),
    qrState: (token: string) => doorFetch<QrState>(o, 'GET', `/door/qr/${encodeURIComponent(token)}`),
    /** Owner 4 Dec: "Who are you?" for a booking made at the door — the staff who may book the room. */
    staff: (q: string) => doorFetch<{ people: DoorStaff[]; more: boolean }>(o, 'GET', `/door/people${q ? `?q=${encodeURIComponent(q)}` : ''}`),
    /** Unpair this screen with an administrator's code for it (the server then expects no more of it). */
    unpair: (code: string) => doorFetch<{ ok: boolean }>(o, 'POST', '/door/unpair', { code }),
  };
}

export function pair(o: Omit<DoorApiOptions, 'token'>, code: string, appVersion: string) {
  return doorFetch<{ token: string; tablet: { id: string; name: string; roomId: string } }>({ ...o, token: null }, 'POST', '/door/pair', { code, appVersion });
}

/** Check an administrator's code without pairing (Leave kiosk mode). */
export function unlockKiosk(o: Omit<DoorApiOptions, 'token'>, code: string) {
  return doorFetch<{ ok: boolean }>({ ...o, token: null }, 'POST', '/door/unlock', { code });
}

/** A pairing code looks like "K7QM-2XPA": 8 letters/digits, dashes and spaces ignored. */
export const codeReady = (code: string) => code.replace(/[^A-Za-z0-9]/g, '').length === 8;
