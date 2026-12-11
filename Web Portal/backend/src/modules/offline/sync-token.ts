import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The "last synced" stamp the server hands a phone with each snapshot: `<time>.<signature>`, both base64url,
 * the signature tied to the person. A change made offline is believed about its time only if the phone can
 * show a stamp the server itself made for that person — so the time can't be before the last sync.
 */
const sign = (userId: string, ms: string, secret: string): Buffer => createHmac('sha256', secret).update(`${userId}.${ms}`).digest();

export function signSyncToken(userId: string, at: Date, secret: string): string {
  const ms = String(at.getTime());
  return `${Buffer.from(ms).toString('base64url')}.${sign(userId, ms, secret).toString('base64url')}`;
}

/** The time a token was made for this person, or null for anything that isn't a token the server made for them. */
export function readSyncToken(token: string, userId: string, secret: string): Date | null {
  const [time, sig, extra] = String(token ?? '').split('.');
  if (!time || !sig || extra !== undefined) return null;
  const ms = Buffer.from(time, 'base64url').toString();
  if (!/^\d{1,15}$/.test(ms)) return null;
  const given = Buffer.from(sig, 'base64url');
  const want = sign(userId, ms, secret);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  return new Date(Number(ms));
}
