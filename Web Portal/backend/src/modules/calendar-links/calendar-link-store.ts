import type { ParsedEvent } from './ical-parse';

/**
 * Calendar integration: a person's pasted calendar links and the events read from them. The Prisma store is
 * prisma-calendar-link-store.ts; this file holds the shapes and an in-memory store for tests.
 */

export type LinkStatus = 'new' | 'ok' | 'error';

export interface LinkRow {
  id: string;
  userId: string;
  name: string;
  color: string;
  /** The address, encrypted (settings/secret-box). */
  urlEnc: string;
  urlHint: string;
  status: LinkStatus;
  problem: string | null;
  lastTriedAt: Date | null;
  lastOkAt: Date | null;
  eventCount: number;
  /** Failed reads in a row, and when to try again (review, 18 Dec 2026: 1 h, 4 h, then 24 h). */
  failures: number;
  nextTryAt: Date | null;
  /** A read in progress holds the link until then. */
  readingUntil: Date | null;
  createdAt: Date;
}

export interface LinkEventRow {
  id: string;
  linkId: string;
  userId: string;
  uid: string;
  title: string;
  location: string | null;
  allDay: boolean;
  startAt: Date;
  endAt: Date;
}

export type NewLink = Pick<LinkRow, 'userId' | 'name' | 'color' | 'urlEnc' | 'urlHint'>;

export interface CalendarLinkStore {
  list(userId: string): Promise<LinkRow[]>;
  get(id: string): Promise<LinkRow | null>;
  count(userId: string): Promise<number>;
  add(data: NewLink): Promise<LinkRow>;
  update(id: string, patch: Partial<Pick<LinkRow, 'name' | 'color'>>): Promise<LinkRow>;
  /** Removes the link and every event read from it. */
  remove(id: string): Promise<void>;
  /** Hold the link for one read until `until`; false while another read holds it. */
  claim(linkId: string, now: Date, until: Date): Promise<boolean>;
  /** Let go of the link without a result (a database error: the link is not marked broken). */
  release(linkId: string): Promise<void>;
  /** A good read: its events replace the old ones (in one go), the link is 'ok', its wait cleared, and it is let go. */
  replaceEvents(linkId: string, events: ParsedEvent[], at: Date): Promise<void>;
  /** A failed read: the old events stay; the link says what went wrong, when to try again, and is let go. */
  markFailed(linkId: string, problem: string, at: Date, retry: { failures: number; nextTryAt: Date }): Promise<void>;
  /** Links last tried before `before` (or never), not waiting after failures nor being read at `now`, of active accounts, oldest first. */
  due(before: Date, limit: number, now: Date): Promise<LinkRow[]>;
  /** One person's copied events overlapping [from, to), with their link's name and colour. */
  eventsBetween(userId: string, from: Date, to: Date): Promise<Array<LinkEventRow & { linkName: string; linkColor: string }>>;
}

const DAY = 86_400_000;
/** An event's end for overlap: an all-day event takes its whole last day. */
export const coverEnd = (e: { allDay: boolean; startAt: Date; endAt: Date }) => (e.allDay ? e.endAt.getTime() + DAY : Math.max(e.endAt.getTime(), e.startAt.getTime() + 1));

export function createMemoryCalendarLinkStore() {
  const links = new Map<string, LinkRow>();
  const events: LinkEventRow[] = [];
  let seq = 0;
  const store: CalendarLinkStore = {
    async list(userId) {
      return [...links.values()].filter((l) => l.userId === userId).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
    },
    async get(id) {
      const l = links.get(id);
      return l ? { ...l } : null;
    },
    async count(userId) {
      return [...links.values()].filter((l) => l.userId === userId).length;
    },
    async add(data) {
      const row: LinkRow = { ...data, id: `l${++seq}`, status: 'new', problem: null, lastTriedAt: null, lastOkAt: null, eventCount: 0, failures: 0, nextTryAt: null, readingUntil: null, createdAt: new Date(Date.now() + seq) };
      links.set(row.id, row);
      return { ...row };
    },
    async update(id, patch) {
      const row = { ...links.get(id)!, ...patch };
      links.set(id, row);
      return { ...row };
    },
    async remove(id) {
      links.delete(id);
      for (let i = events.length - 1; i >= 0; i--) if (events[i]!.linkId === id) events.splice(i, 1);
    },
    async claim(linkId, now, until) {
      const link = links.get(linkId);
      if (!link || (link.readingUntil && link.readingUntil > now)) return false;
      links.set(linkId, { ...link, readingUntil: until });
      return true;
    },
    async release(linkId) {
      const link = links.get(linkId);
      if (link) links.set(linkId, { ...link, readingUntil: null });
    },
    async replaceEvents(linkId, parsed, at) {
      const link = links.get(linkId);
      if (!link) return;
      for (let i = events.length - 1; i >= 0; i--) if (events[i]!.linkId === linkId) events.splice(i, 1);
      for (const e of parsed) events.push({ ...e, id: `e${++seq}`, linkId, userId: link.userId });
      links.set(linkId, { ...link, status: 'ok', problem: null, lastTriedAt: at, lastOkAt: at, eventCount: parsed.length, failures: 0, nextTryAt: null, readingUntil: null });
    },
    async markFailed(linkId, problem, at, retry) {
      const link = links.get(linkId);
      if (link) links.set(linkId, { ...link, status: 'error', problem, lastTriedAt: at, failures: retry.failures, nextTryAt: retry.nextTryAt, readingUntil: null });
    },
    async due(before, limit, now) {
      return [...links.values()]
        .filter((l) => (!l.lastTriedAt || l.lastTriedAt < before) && (!l.nextTryAt || l.nextTryAt <= now) && (!l.readingUntil || l.readingUntil <= now))
        .sort((a, b) => (a.lastTriedAt?.getTime() ?? 0) - (b.lastTriedAt?.getTime() ?? 0))
        .slice(0, limit);
    },
    async eventsBetween(userId, from, to) {
      return events
        .filter((e) => e.userId === userId && e.startAt < to && coverEnd(e) > from.getTime())
        .map((e) => ({ ...e, linkName: links.get(e.linkId)?.name ?? '', linkColor: links.get(e.linkId)?.color ?? '' }))
        .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
    },
  };
  return { store, links, events };
}
