import { NotFoundError, ValidationError } from '../../lib/http-errors';
import type { SecretBox } from '../settings/secret-box';
import { IcalError, parseIcal } from './ical-parse';
import { LinkProblem, linkHint, normalizeCalendarUrl, type AllowPrivate, type LinkProblemCode } from './ical-fetch';
import type { CalendarLinkStore, LinkRow } from './calendar-link-store';

/**
 * Calendar integration (owner, 18 Dec 2026): "Show my Google / Outlook calendar" in My settings → Calendar. A person
 * pastes up to 3 private calendar links (iCal addresses), each with a name and a colour. The server reads each about
 * every 30 minutes (and on Refresh), keeps the events from 3 months back to 6 months ahead (ruling: "6 months around
 * today" read as the half year ahead plus the recent past), read-only. The events are that person's alone: only
 * `eventsFor(their own id)` returns them — never another person, the Team view, the outgoing feed or MICO AI. The link
 * is kept encrypted and shown again only as its host ("calendar.example.com/…"). A link that can't be read keeps its
 * last events and says why in My settings.
 */

export const MAX_LINKS_PER_PERSON = 3;
export const REFRESH_EVERY_MS = 30 * 60 * 1000;
const DAY = 86_400_000;
export const KEEP_BACK_DAYS = 92;
export const KEEP_AHEAD_DAYS = 183;

export interface LinkView {
  id: string;
  name: string;
  color: string;
  /** The host only: the link itself is never sent back. */
  hint: string;
  status: LinkRow['status'];
  problem: string | null;
  lastTriedAt: string | null;
  lastOkAt: string | null;
  eventCount: number;
}

export interface ExternalEventView {
  id: string;
  linkId: string;
  calendarName: string;
  color: string;
  title: string;
  location: string | null;
  allDay: boolean;
  /** All day: 'YYYY-MM-DD' first and last days; otherwise ISO instants. */
  start: string;
  end: string;
}

export interface CalendarLinkServiceDeps {
  store: CalendarLinkStore;
  box: Pick<SecretBox, 'encrypt' | 'decrypt'>;
  /** The text at a link (ical-fetch's fetchCalendar with the server's options). */
  fetchText: (url: string) => Promise<string>;
  /** Zone for times written without one (the company's). */
  timeZone: string;
  allowPrivateHosts?: AllowPrivate;
  now?: () => Date;
}

const nameSchema = (raw: unknown): string => {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name || name.length > 60) throw new ValidationError('Give the calendar a name (up to 60 characters).');
  return name;
};
const colorSchema = (raw: unknown): string => {
  const color = typeof raw === 'string' ? raw.trim() : '';
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new ValidationError('Pick a colour.');
  return color.toLowerCase();
};

/** Words for a link problem (the website shows its own, translated, by the code). */
export const LINK_PROBLEM_WORDS: Record<LinkProblemCode, string> = {
  BAD_LINK: 'That doesn’t look like a calendar link. Paste the private address that starts with https:// (or webcal://).',
  NOT_ALLOWED: 'That address can’t be used. Use the link from Google Calendar or Outlook.',
  NOT_FOUND: 'Nothing was found at that link. Check the link.',
  NO_ACCESS: 'That calendar is private. Use its secret (private) address.',
  TOO_BIG: 'That calendar is too big to read (over 5 MB).',
  TIMEOUT: 'The calendar took too long to answer. Try again later.',
  UNREACHABLE: 'Couldn’t reach that calendar. Check the link.',
  NOT_ICAL: 'That link doesn’t give a calendar file. Use the iCal (.ics) address.',
};

export function createCalendarLinkService(deps: CalendarLinkServiceDeps) {
  const { store, box } = deps;
  const now = deps.now ?? (() => new Date());
  const view = (l: LinkRow): LinkView => ({
    id: l.id,
    name: l.name,
    color: l.color,
    hint: l.urlHint,
    status: l.status,
    problem: l.problem,
    lastTriedAt: l.lastTriedAt?.toISOString() ?? null,
    lastOkAt: l.lastOkAt?.toISOString() ?? null,
    eventCount: l.eventCount,
  });
  const windowAt = (at: Date) => ({ from: new Date(at.getTime() - KEEP_BACK_DAYS * DAY), to: new Date(at.getTime() + KEEP_AHEAD_DAYS * DAY) });

  /** Read and parse a link; throws LinkProblem. */
  async function read(url: string, at: Date) {
    const text = await deps.fetchText(url);
    try {
      return parseIcal(text, { ...windowAt(at), defaultTimeZone: deps.timeZone });
    } catch (err) {
      if (err instanceof IcalError) throw new LinkProblem('NOT_ICAL');
      throw err;
    }
  }

  async function mine(userId: string, id: string): Promise<LinkRow> {
    const row = await store.get(id);
    if (!row || row.userId !== userId) throw new NotFoundError('Calendar not found.');
    return row;
  }

  async function refreshRow(row: LinkRow): Promise<void> {
    const at = now();
    try {
      const url = box.decrypt(row.urlEnc);
      const events = await read(url, at);
      await store.replaceEvents(row.id, events, at);
    } catch (err) {
      await store.markFailed(row.id, err instanceof LinkProblem ? err.code : 'UNREACHABLE', at);
    }
  }

  const checkedUrl = (raw: unknown): string => {
    try {
      return normalizeCalendarUrl(typeof raw === 'string' ? raw : '', { allowPrivateHosts: deps.allowPrivateHosts });
    } catch (err) {
      const code = err instanceof LinkProblem ? err.code : 'BAD_LINK';
      throw new ValidationError(LINK_PROBLEM_WORDS[code], { problem: code });
    }
  };

  return {
    async list(userId: string): Promise<LinkView[]> {
      return (await store.list(userId)).map(view);
    },

    /** Save a link (it is read once at once; a link that can't be read is still saved, with its problem). */
    async add(userId: string, input: { name?: unknown; color?: unknown; url?: unknown }): Promise<LinkView> {
      const name = nameSchema(input.name);
      const color = colorSchema(input.color);
      const url = checkedUrl(input.url);
      if ((await store.count(userId)) >= MAX_LINKS_PER_PERSON) throw new ValidationError(`You can add up to ${MAX_LINKS_PER_PERSON} calendars.`);
      const row = await store.add({ userId, name, color, urlEnc: box.encrypt(url), urlHint: linkHint(url) });
      await refreshRow(row);
      return view((await store.get(row.id))!);
    },

    async update(userId: string, id: string, input: { name?: unknown; color?: unknown }): Promise<LinkView> {
      await mine(userId, id);
      const patch: { name?: string; color?: string } = {};
      if (input.name !== undefined) patch.name = nameSchema(input.name);
      if (input.color !== undefined) patch.color = colorSchema(input.color);
      return view(await store.update(id, patch));
    },

    async remove(userId: string, id: string): Promise<void> {
      await mine(userId, id);
      await store.remove(id);
    },

    async refresh(userId: string, id: string): Promise<LinkView> {
      await refreshRow(await mine(userId, id));
      return view((await store.get(id))!);
    },

    /** Test a link before saving: how many events it has in the kept window, or what is wrong. Nothing is kept. */
    async test(rawUrl: unknown): Promise<{ ok: true; count: number } | { ok: false; problem: LinkProblemCode }> {
      let url: string;
      try {
        url = normalizeCalendarUrl(typeof rawUrl === 'string' ? rawUrl : '', { allowPrivateHosts: deps.allowPrivateHosts });
        const events = await read(url, now());
        return { ok: true, count: events.length };
      } catch (err) {
        return { ok: false, problem: err instanceof LinkProblem ? err.code : 'UNREACHABLE' };
      }
    },

    /** The sweep: links not tried for 30 minutes, a few at a time, one after another. */
    async refreshDue(limit = 20): Promise<number> {
      const due = await store.due(new Date(now().getTime() - REFRESH_EVERY_MS), limit);
      for (const row of due) await refreshRow(row);
      return due.length;
    },

    /** The person's OWN copied events overlapping [from, to) — the Calendar's "My Google / Outlook" layer. */
    async eventsFor(userId: string, from: Date, to: Date): Promise<ExternalEventView[]> {
      const rows = await store.eventsBetween(userId, from, to);
      const day = (d: Date) => d.toISOString().slice(0, 10);
      return rows.map((e) => ({
        id: e.id,
        linkId: e.linkId,
        calendarName: e.linkName,
        color: e.linkColor,
        title: e.title,
        location: e.location,
        allDay: e.allDay,
        start: e.allDay ? day(e.startAt) : e.startAt.toISOString(),
        end: e.allDay ? day(e.endAt) : e.endAt.toISOString(),
      }));
    },
  };
}

export type CalendarLinkService = ReturnType<typeof createCalendarLinkService>;
