import { readSyncToken } from './sync-token';

/** How far ahead of the server a phone's clock may be before its time is not believed. */
const CLOCK_SLACK_MS = 2 * 60_000;

export interface OfflineContext {
  /** The request is a change replayed from the installed app's offline queue. */
  offline: boolean;
  /** When the change counts as made: the phone's time when believed, else arrival. */
  madeAt: Date;
  /** When an offline change reached the server (history says "made offline, sent …"); null when madeAt is arrival. */
  sentAt: Date | null;
  clientId?: string;
}

const header = (req: { headers: Record<string, unknown> }, name: string): string => {
  const v = req.headers[name];
  return String(Array.isArray(v) ? v[0] : (v ?? '')).trim();
};

/**
 * Owner answer 8: an offline change counts at the time it was made on the phone, accepted only when it is not in
 * the future (2 min of clock difference allowed) and not before the person's last sync (the signed X-Sync-Token);
 * otherwise it counts at arrival time. Online requests are `{ madeAt: now, sentAt: null }`.
 */
export function offlineContextOf(req: { headers: Record<string, unknown>; user?: { id: string } }, secret: string, now: Date = new Date()): OfflineContext {
  const clientId = header(req, 'x-client-id') || undefined;
  const arrival: OfflineContext = { offline: false, madeAt: now, sentAt: null, clientId };
  if (header(req, 'x-offline-change') !== '1') return arrival;
  const asked: OfflineContext = { ...arrival, offline: true };
  const made = new Date(header(req, 'x-made-at'));
  const tokenAt = req.user ? readSyncToken(header(req, 'x-sync-token'), req.user.id, secret) : null;
  if (Number.isNaN(made.getTime()) || !tokenAt) return asked;
  if (made.getTime() < tokenAt.getTime() || made.getTime() > now.getTime() + CLOCK_SLACK_MS) return asked;
  return { ...asked, madeAt: made, sentAt: now };
}

/**
 * The offline stamp to thread through a write — only for a change whose time was believed (so it is made
 * offline AND arrives with a valid sync token); undefined for everything else, which then behaves as online.
 */
export function offlineStampOf(req: { headers: Record<string, unknown>; user?: { id: string } }, secret: string | undefined, now?: Date): { madeAt: Date; sentAt: Date } | undefined {
  if (!secret) return undefined;
  const c = offlineContextOf(req, secret, now);
  return c.sentAt ? { madeAt: c.madeAt, sentAt: c.sentAt } : undefined;
}
