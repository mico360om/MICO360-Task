import { readUserValue, writeUserValue } from './user-storage';

/**
 * 1.26.1 (owner, 2 Dec 2026: "Remember and update"): a page's last list kept on this device for the
 * signed-in person, so the page shows it at once on the next visit and the fresh one replaces it a
 * moment later. Per person (`mico360.u.<id>.cache.<name>`) and cleared at sign-out (user-storage);
 * a copy over a week old, damaged or of another shape is not used; a list too big is not kept.
 */
export const REMEMBERED_MAX_BYTES = 1_500_000;
const MAX_AGE_MS = 7 * 86400_000;
const nameOf = (name: string) => `cache.${name}`;

export function readRemembered<T>(userId: string | null | undefined, name: string, accept: (x: unknown) => x is T, now = Date.now()): T | undefined {
  const raw = readUserValue(userId, nameOf(name));
  if (!raw) return undefined;
  try {
    const kept = JSON.parse(raw) as { at?: unknown; data?: unknown };
    if (typeof kept.at !== 'number' || now - kept.at > MAX_AGE_MS || kept.at > now + 60_000) return undefined;
    return accept(kept.data) ? kept.data : undefined;
  } catch {
    return undefined;
  }
}

export function writeRemembered(userId: string | null | undefined, name: string, data: unknown, at = Date.now()): void {
  if (!userId) return;
  let text: string;
  try {
    text = JSON.stringify({ at, data });
  } catch {
    return;
  }
  // Too big for a device's storage to keep comfortably: no copy (an old one would mislead).
  writeUserValue(userId, nameOf(name), text.length > REMEMBERED_MAX_BYTES ? null : text);
}
