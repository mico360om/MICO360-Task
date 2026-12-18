import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { buildIcsFeed, type IcsFeedEvent } from '../../lib/ics';
import { ForbiddenError } from '../../lib/http-errors';
import type { Lang } from '../../lib/i18n-core';
import type { SecretBox } from '../settings/secret-box';
import type { CalendarFeedStore } from './calendar-feed-store';

export interface CalendarFeedServiceDeps {
  store: CalendarFeedStore;
  /** Seals the secret so Settings can show the link again (design R6). */
  box: Pick<SecretBox, 'encrypt' | 'decrypt'>;
  /** The website's address (APP_URL): the link is `<appUrl>/api/v1/calendar-feed/<secret>.ics`. */
  appUrl: string;
  now?: () => Date;
  /** 32 random bytes as base64url (43 characters); injectable for tests. */
  randomToken?: () => string;
  /** Arabic version (Dec 2026): the person's language — the feed's own words ("Join online: …") are in it. Left out: English. */
  langOf?: (userId: string) => Promise<Lang>;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** The feed's window: 30 days back to 12 months ahead. */
const BACK_DAYS = 30;
/** A secret is 43 base64url characters (32 bytes); anything else is refused before any lookup. */
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const UID_HOST = 'mico360-tasks';

export const hashFeedSecret = (secret: string): string => createHash('sha256').update(secret).digest('hex');

/** Constant-time comparison of two hex hashes (equal length by construction). */
function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/**
 * 1.28 Calendar feed: a private iCal link per person (Settings → Calendar & dates) that calendar apps poll
 * without signing in. Only the secret's SHA-256 (the lookup) and a sealed copy (to show the link again) are
 * kept; Reset link replaces both, Turn off removes them. An unknown, reset or turned-off link, or one of an
 * account that is no longer active (or a client account), answers nothing (the route says 404).
 */
export function createCalendarFeedService({ store, box, appUrl, now = () => new Date(), randomToken = () => randomBytes(32).toString('base64url'), langOf }: CalendarFeedServiceDeps) {
  const base = appUrl.replace(/\/+$/, '');
  const urlOf = (secret: string) => `${base}/api/v1/calendar-feed/${secret}.ics`;

  async function link(userId: string): Promise<{ url: string | null }> {
    const row = await store.get(userId);
    if (!row) return { url: null };
    try {
      const secret = box.decrypt(row.tokenEnc);
      // A copy that doesn't match its hash (or can't be opened) is no link: Reset makes a new one.
      return SECRET.test(secret) && sameHash(hashFeedSecret(secret), row.tokenHash) ? { url: urlOf(secret) } : { url: null };
    } catch {
      return { url: null };
    }
  }

  /** Make the person's link, or replace it (Reset link). */
  async function make(userId: string): Promise<{ url: string }> {
    const owner = await store.owner(userId);
    if (!owner || !owner.active || owner.client) throw new ForbiddenError('A calendar link is for staff accounts.');
    const secret = randomToken();
    await store.put(userId, hashFeedSecret(secret), box.encrypt(secret));
    return { url: urlOf(secret) };
  }

  async function turnOff(userId: string): Promise<void> {
    await store.remove(userId);
  }

  /** The feed for a link's last part (`<secret>.ics`), or null when it answers nothing. */
  async function render(file: string): Promise<string | null> {
    const secret = file.endsWith('.ics') ? file.slice(0, -4) : file;
    if (!SECRET.test(secret)) return null;
    const hash = hashFeedSecret(secret);
    const row = await store.findByHash(hash);
    if (!row || !sameHash(hash, row.tokenHash)) return null;
    const owner = await store.owner(row.userId);
    if (!owner || !owner.active || owner.client) return null;

    const at = now();
    const from = new Date(at.getTime() - BACK_DAYS * DAY_MS);
    const to = new Date(at);
    to.setUTCFullYear(to.getUTCFullYear() + 1);
    const [tasks, meetings, important] = await Promise.all([
      store.tasks(row.userId, from, to),
      store.meetings(row.userId, from, to),
      store.importantEvents ? store.importantEvents(row.userId, from, to) : Promise.resolve([]),
    ]);
    const events: IcsFeedEvent[] = [
      ...tasks.map(
        (t): IcsFeedEvent => ({
          kind: 'all-day',
          uid: `task-${t.id}@${UID_HOST}`,
          day: t.dueDate.toISOString().slice(0, 10),
          summary: `${t.key} ${t.title}`,
          description: t.projectName,
          url: `${base}/my-tasks?task=${encodeURIComponent(t.id)}`,
        }),
      ),
      ...meetings.map(
        (m): IcsFeedEvent => ({
          kind: 'timed',
          uid: `meeting-${m.id}@${UID_HOST}`,
          start: m.startAt,
          end: m.endAt,
          summary: m.title,
          description: m.projectName,
          location: m.location,
          onlineLink: m.onlineLink,
          onlineMeetingProvider: m.onlineMeetingProvider === 'TEAMS' ? 'TEAMS' : null,
          url: `${base}/meetings/${encodeURIComponent(m.id)}`,
        }),
      ),
      // Calendar integration: important events (a project's or a company's) — never anyone's pasted calendars.
      ...important.map(
        (e): IcsFeedEvent =>
          e.allDay
            ? { kind: 'all-day', uid: `event-${e.id}@${UID_HOST}`, day: e.startAt.toISOString().slice(0, 10), endDay: e.endAt.toISOString().slice(0, 10), summary: e.title, description: e.scopeName, location: e.location, url: `${base}/calendar?event=${encodeURIComponent(e.id)}` }
            : { kind: 'timed', uid: `event-${e.id}@${UID_HOST}`, start: e.startAt, end: e.endAt, summary: e.title, description: e.scopeName, location: e.location, url: `${base}/calendar?event=${encodeURIComponent(e.id)}` },
      ),
    ];
    const name = `${owner.firstName} ${owner.lastName}`.trim() || owner.username;
    await store.touch(row.userId, at).catch(() => undefined);
    const lang: Lang = langOf ? await langOf(row.userId).catch((): Lang => 'en') : 'en';
    return buildIcsFeed({ name: `MICO360 Tasks — ${name}`, events, stamp: at, lang });
  }

  return { link, make, turnOff, render };
}

export type CalendarFeedService = ReturnType<typeof createCalendarFeedService>;
