import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isPrivateAddress, isPrivateHostname, type LookupAll } from '../ai/ai-network';

/**
 * Calendar integration: reading a pasted calendar link without letting it reach inside the network (SSRF).
 *  - only https (a webcal:// link is read as https), no user name or password in it, at most 2000 characters;
 *  - the host must be public: by its form (localhost, single-label names, .local/.internal…, private IPs) and by every
 *    address its DNS answer gives; the connection then uses exactly the checked addresses (no second DNS answer);
 *  - redirects are followed by hand (at most 3), each new address checked the same way;
 *  - a size limit (5 MB) and a time limit (15 s) for the whole read.
 * `allowPrivateHosts` (a test or development server's own stand-in only; never in production) lets private hosts —
 * all, or those a function names — through, and plain http to them.
 */

export type LinkProblemCode = 'BAD_LINK' | 'NOT_ALLOWED' | 'NOT_FOUND' | 'NO_ACCESS' | 'TOO_BIG' | 'TIMEOUT' | 'UNREACHABLE' | 'NOT_ICAL';

export class LinkProblem extends Error {
  constructor(readonly code: LinkProblemCode) {
    super(`Calendar link problem: ${code}`);
  }
}

export type AllowPrivate = boolean | ((hostname: string) => boolean);

export interface FetchCalendarOptions {
  lookup?: LookupAll;
  allowPrivateHosts?: AllowPrivate;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

export const CALENDAR_FETCH_LIMITS = { timeoutMs: 15_000, maxBytes: 5 * 1024 * 1024, maxRedirects: 3 } as const;
const MAX_URL = 2000;

const defaultLookup: LookupAll = (hostname) => dnsLookup(hostname, { all: true, verbatim: true });
const bareHost = (hostname: string) => hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
const allowed = (allow: AllowPrivate | undefined, hostname: string) => (typeof allow === 'function' ? allow(bareHost(hostname)) : allow === true);

/** The link as it will be read: https (webcal → https), checked by its form. Throws LinkProblem (BAD_LINK / NOT_ALLOWED). */
export function normalizeCalendarUrl(raw: string, opts: { allowPrivateHosts?: AllowPrivate } = {}): string {
  const text = (raw ?? '').trim().replace(/^webcals?:\/\//i, 'https://');
  if (!text || text.length > MAX_URL) throw new LinkProblem('BAD_LINK');
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new LinkProblem('BAD_LINK');
  }
  if (url.username || url.password) throw new LinkProblem('BAD_LINK');
  const privateOk = allowed(opts.allowPrivateHosts, url.hostname);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new LinkProblem('BAD_LINK');
  if (!privateOk && isPrivateHostname(url.hostname)) throw new LinkProblem('NOT_ALLOWED');
  if (url.protocol !== 'https:' && !privateOk) throw new LinkProblem('BAD_LINK');
  // Only the https port (443, which the address then leaves out): no probing of other ports, by a link or a redirect.
  if (url.port && !privateOk) throw new LinkProblem('NOT_ALLOWED');
  url.hash = '';
  return url.href;
}

/** What My settings shows of a saved link: its host only ("calendar.example.com/…"). */
export function linkHint(url: string): string {
  try {
    return `${new URL(url).host}/…`.slice(0, 120);
  } catch {
    return '…';
  }
}

type LookupCallback = (err: Error | null, address: string | Array<{ address: string; family: number }>, family?: number) => void;

/** The text at a calendar link, read safely (see above). Throws LinkProblem. */
export async function fetchCalendar(rawUrl: string, opts: FetchCalendarOptions = {}): Promise<string> {
  const lookup = opts.lookup ?? defaultLookup;
  const timeoutMs = opts.timeoutMs ?? CALENDAR_FETCH_LIMITS.timeoutMs;
  const maxBytes = opts.maxBytes ?? CALENDAR_FETCH_LIMITS.maxBytes;
  const maxRedirects = opts.maxRedirects ?? CALENDAR_FETCH_LIMITS.maxRedirects;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let url = normalizeCalendarUrl(rawUrl, opts);
    for (let hop = 0; ; hop++) {
      const target = new URL(url);
      const host = bareHost(target.hostname);
      const privateOk = allowed(opts.allowPrivateHosts, target.hostname);
      let answers: Array<{ address: string }>;
      if (isIP(host)) answers = [{ address: host }];
      else {
        try {
          answers = await lookup(host);
        } catch {
          throw new LinkProblem('UNREACHABLE');
        }
      }
      if (!answers.length) throw new LinkProblem('UNREACHABLE');
      if (!privateOk && answers.some((a) => isPrivateAddress(a.address))) throw new LinkProblem('NOT_ALLOWED');
      const pinned = answers.map((a) => ({ address: a.address, family: isIP(a.address) || 4 }));
      const result = await requestOnce(target, pinned, controller.signal, maxBytes);
      if (result.kind === 'redirect') {
        if (hop >= maxRedirects) throw new LinkProblem('UNREACHABLE');
        let next: string;
        try {
          next = new URL(result.location, target).href;
        } catch {
          throw new LinkProblem('UNREACHABLE');
        }
        url = normalizeCalendarUrl(next, opts);
        continue;
      }
      return result.text;
    }
  } catch (err) {
    if (err instanceof LinkProblem) throw err;
    if (controller.signal.aborted) throw new LinkProblem('TIMEOUT');
    throw new LinkProblem('UNREACHABLE');
  } finally {
    clearTimeout(timer);
  }
}

async function requestOnce(
  url: URL,
  pinned: Array<{ address: string; family: number }>,
  signal: AbortSignal,
  maxBytes: number,
): Promise<{ kind: 'redirect'; location: string } | { kind: 'body'; text: string }> {
  const { request } = url.protocol === 'https:' ? await import('node:https') : await import('node:http');
  // The connection uses the addresses checked above — never a second DNS answer.
  const connectLookup = (_hostname: string, options: { all?: boolean }, cb: LookupCallback) => {
    if (options?.all) cb(null, pinned);
    else cb(null, pinned[0]!.address, pinned[0]!.family);
  };
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      { method: 'GET', headers: { accept: 'text/calendar, text/plain;q=0.5, */*;q=0.1', 'user-agent': 'MICO360-Tasks-Calendar/1.0' }, lookup: connectLookup as never, signal },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          const location = res.headers.location;
          if (!location) return reject(new LinkProblem('UNREACHABLE'));
          return resolve({ kind: 'redirect', location });
        }
        if (status === 401 || status === 403) {
          res.resume();
          return reject(new LinkProblem('NO_ACCESS'));
        }
        if (status === 404 || status === 410) {
          res.resume();
          return reject(new LinkProblem('NOT_FOUND'));
        }
        if (status < 200 || status >= 300) {
          res.resume();
          return reject(new LinkProblem('UNREACHABLE'));
        }
        const declared = Number(res.headers['content-length']);
        if (Number.isFinite(declared) && declared > maxBytes) {
          res.destroy();
          return reject(new LinkProblem('TOO_BIG'));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            res.destroy();
            reject(new LinkProblem('TOO_BIG'));
            return;
          }
          chunks.push(c);
        });
        res.on('error', (err) => reject(signal.aborted ? new LinkProblem('TIMEOUT') : err));
        res.on('end', () => resolve({ kind: 'body', text: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', (err) => reject(signal.aborted ? new LinkProblem('TIMEOUT') : err));
    req.end();
  });
}
