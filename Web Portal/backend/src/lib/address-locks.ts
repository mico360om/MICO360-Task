import { recordFailure } from './lockout';

/**
 * Security audit 1.51.1: failed sign-ins counted per (address, name) in the server's memory. The `max`-th failure
 * from one address locks that address out of that name for `lockMinutes` (doubling, as the account lock does), so
 * one person guessing can no longer lock a real owner out of their own account. Unknown names count the same way,
 * so the answers never tell which names exist. Bounded: the oldest entries go first; idle ones expire after a day.
 */
export interface AddressLocks {
  /** When this address may try this name again, or null. */
  lockedUntil(from: string, name: string): Date | null;
  /** Count a failure; returns the lock it starts, or null. */
  fail(from: string, name: string): Date | null;
  /** A right password: this address's failures for this name are forgotten. */
  clear(from: string, name: string): void;
}

const DAY_MS = 24 * 60 * 60_000;

export function createAddressLocks(opts: { max: number; lockMinutes: number; now?: () => Date; limit?: number }): AddressLocks {
  const now = opts.now ?? (() => new Date());
  const limit = opts.limit ?? 50_000;
  const rows = new Map<string, { attempts: number; lockedUntil: Date | null; at: number }>();
  const keyOf = (from: string, name: string) => `${from}|${name.trim().toLowerCase()}`;
  const live = (key: string) => {
    const r = rows.get(key);
    if (!r) return null;
    const t = now().getTime();
    if (t - r.at > DAY_MS && (!r.lockedUntil || r.lockedUntil.getTime() <= t)) {
      rows.delete(key);
      return null;
    }
    return r;
  };
  return {
    lockedUntil(from, name) {
      const r = live(keyOf(from, name));
      return r?.lockedUntil && r.lockedUntil.getTime() > now().getTime() ? r.lockedUntil : null;
    },
    fail(from, name) {
      const key = keyOf(from, name);
      const r = live(key);
      const out = recordFailure({ attempts: r?.attempts ?? 0, max: opts.max, lockMinutes: opts.lockMinutes, now: now() });
      rows.delete(key);
      rows.set(key, { attempts: out.attempts, lockedUntil: out.lockedUntil, at: now().getTime() });
      while (rows.size > limit) rows.delete(rows.keys().next().value as string);
      return out.lockedUntil;
    },
    clear(from, name) {
      rows.delete(keyOf(from, name));
    },
  };
}
