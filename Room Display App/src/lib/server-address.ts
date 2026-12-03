/**
 * The "Server" field on the pairing screen (default https://task.mico360.com, so local test servers work too).
 * The same rules as the staff app (Android App/src/lib/server-address.ts; server-address.test.ts compares them):
 * https anywhere, plain http only to a private office-network address — the door's token must never cross the
 * internet in clear text.
 */
export const DEFAULT_SERVER = 'https://task.mico360.com';

/** This device, the emulator's host, private / link-local IPv4 and IPv6 ranges, or an mDNS `.local` name. */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.local$/.test(h)) return true;
  if (h.includes(':')) return h === '::1' || /^f[cd][0-9a-f]{0,2}:/.test(h) || /^fe[89ab][0-9a-f]?:/.test(h);
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

export type ServerCheck = { ok: true; origin: string; apiBase: string } | { ok: false; error: string };

/** What was typed (the site, its /api/v1 address, or `host:port`) → the site's origin and its API base. */
export function parseServer(input: string): ServerCheck {
  let raw = input.trim();
  if (!raw) return { ok: false, error: 'Enter the server address.' };
  if (/\s/.test(raw)) return { ok: false, error: 'That is not a valid server address.' };
  if (!raw.includes('://')) {
    const host = raw.split(/[/:?#]/)[0] ?? '';
    raw = `${isPrivateHost(host) ? 'http' : 'https'}://${raw}`;
  }
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, error: 'That is not a valid server address.' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'The address must start with https://.' };
  if (!u.hostname) return { ok: false, error: 'That is not a valid server address.' };
  if (u.username || u.password) return { ok: false, error: 'The address must not contain a user name or password.' };
  if (u.protocol === 'http:' && !isPrivateHost(u.hostname)) {
    return { ok: false, error: 'Use a secure https:// address. Plain http only works for a server on your office network.' };
  }
  const path = u.pathname.replace(/\/+$/, '').replace(/\/api\/v\d+$/, '');
  const origin = `${u.protocol}//${u.host}`;
  return { ok: true, origin: `${origin}${path}`, apiBase: `${origin}${path}/api/v1` };
}

/** Short label: host[:port]. */
export function serverLabel(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}
