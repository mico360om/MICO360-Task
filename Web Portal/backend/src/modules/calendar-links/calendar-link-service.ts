import { HttpError, NotFoundError, ValidationError } from '../../lib/http-errors';
import type { SecretBox } from '../settings/secret-box';
import { IcalBusy, IcalError, parseIcal, type ParsedEvent } from './ical-parse';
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
/** After failed reads in a row the sweep waits 1 hour, then 4 hours, then a day (a good read or Refresh starts again). */
export const RETRY_AFTER_MS = [60 * 60 * 1000, 4 * 60 * 60 * 1000, 24 * 60 * 60 * 1000] as const;
/** Links read at once by the sweep, and how long one sweep keeps taking more (it runs every 5 minutes). */
export const SWEEP_CONCURRENCY = 4;
export const SWEEP_TIME_BUDGET_MS = 3 * 60 * 1000;
/** How long a read holds its link (fetch 15 s + parse 5 s, with room to spare). */
const READ_LEASE_MS = 2 * 60 * 1000;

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

type ParseReq = { from: Date; to: Date; now: Date; defaultTimeZone: string };
/** Who a read is for: the background sweep, or a person's Test / Add / Refresh. */
type Reader = { kind: 'sweep' } | { kind: 'person'; userId: string };
const SWEEP: Reader = { kind: 'sweep' };
/** After a calendar too big to read, the person waits this long before another read (third review, 18 Dec 2026). */
export const TOO_BIG_COOL_DOWN_MS = 60_000;

export interface CalendarLinkServiceDeps {
  store: CalendarLinkStore;
  box: Pick<SecretBox, 'encrypt' | 'decrypt'>;
  /** The text at a link (ical-fetch's fetchCalendar with the server's options). */
  fetchText: (url: string) => Promise<string>;
  /** Zone for times written without one (the company's). */
  timeZone: string;
  allowPrivateHosts?: AllowPrivate;
  /** Parse the text (a stand-in for tests); default here, in-thread. The server gives `readers` instead. */
  parse?: (text: string, req: ParseReq) => Promise<ParsedEvent[]>;
  /**
   * The server's calendar readers (ical-run's pool of worker threads, one kept for the sweep). The sweep takes a reader
   * before it downloads; a person's read downloads first. No reader free → IcalBusy.
   */
  readers?: { acquire(kind: 'sweep' | 'person'): Promise<{ parse(text: string, req: ParseReq): Promise<ParsedEvent[]>; release(): void }> };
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

/** "Try again shortly" (re-review, 18 Dec 2026): every reader is busy, or this person already has a read going. */
const READING_NOW = 'A calendar is being read. Try again in a moment.';
const busy = () => new HttpError(READING_NOW, 'CALENDAR_BUSY', 429);
const WAIT_A_MINUTE = 'Wait a minute before reading another calendar.';

export function createCalendarLinkService(deps: CalendarLinkServiceDeps) {
  const { store, box } = deps;
  /** People with a Test, Add or Refresh going: one at a time each. */
  const reading = new Set<string>();
  /** People who just tried a calendar too big to read, and until when they wait. */
  const cooling = new Map<string, number>();
  async function onePerPerson<T>(userId: string, work: () => Promise<T>): Promise<T> {
    const until = cooling.get(userId);
    if (until !== undefined) {
      if (until > now().getTime()) throw new HttpError(WAIT_A_MINUTE, 'CALENDAR_WAIT', 429);
      cooling.delete(userId);
    }
    if (reading.has(userId)) throw busy();
    reading.add(userId);
    try {
      return await work();
    } finally {
      reading.delete(userId);
    }
  }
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

  /** Read and parse a link; throws LinkProblem (or IcalBusy when no reader is free). */
  async function read(url: string, at: Date, who: Reader): Promise<ParsedEvent[]> {
    const req: ParseReq = { ...windowAt(at), now: at, defaultTimeZone: deps.timeZone };
    const parsed = async (run: () => Promise<ParsedEvent[]>) => {
      try {
        return await run();
      } catch (err) {
        if (err instanceof IcalError) throw new LinkProblem(err.code);
        throw err;
      }
    };
    try {
      const readers = deps.readers;
      if (!readers) {
        const text = await deps.fetchText(url);
        return await parsed(async () => (deps.parse ? deps.parse(text, req) : parseIcal(text, req)));
      }
      if (who.kind === 'sweep') {
        // The sweep takes its reader first: with none free it downloads nothing.
        const slot = await readers.acquire('sweep');
        let text: string;
        try {
          text = await deps.fetchText(url);
        } catch (err) {
          slot.release();
          throw err;
        }
        return await parsed(() => slot.parse(text, req));
      }
      const text = await deps.fetchText(url);
      const slot = await readers.acquire('person');
      return await parsed(() => slot.parse(text, req));
    } catch (err) {
      if (who.kind === 'person' && err instanceof LinkProblem && err.code === 'TOO_BIG') {
        if (cooling.size > 10_000) for (const [id, t] of cooling) if (t <= at.getTime()) cooling.delete(id);
        cooling.set(who.userId, now().getTime() + TOO_BIG_COOL_DOWN_MS);
      }
      throw err;
    }
  }

  async function mine(userId: string, id: string): Promise<LinkRow> {
    const row = await store.get(id);
    if (!row || row.userId !== userId) throw new NotFoundError('Calendar not found.');
    return row;
  }

  /**
   * Read one link (unless another read holds it). A read that fails marks the link and sets its wait (`manual`:
   * Refresh starts the waits again); a database error only lets the link go — it is never marked broken. When every
   * reader is busy the link is let go untouched and IcalBusy is thrown (the sweep tries it on its next turn).
   */
  async function refreshRow(row: LinkRow, who: Reader, manual = false): Promise<boolean> {
    const at = now();
    if (!(await store.claim(row.id, at, new Date(at.getTime() + READ_LEASE_MS)))) return false;
    let events;
    try {
      events = await read(box.decrypt(row.urlEnc), at, who);
    } catch (err) {
      if (err instanceof IcalBusy) {
        await store.release(row.id).catch(() => undefined);
        throw err;
      }
      const failures = (manual ? 0 : row.failures) + 1;
      const wait = RETRY_AFTER_MS[Math.min(failures, RETRY_AFTER_MS.length) - 1]!;
      await store.markFailed(row.id, err instanceof LinkProblem ? err.code : 'UNREACHABLE', at, { failures, nextTryAt: new Date(at.getTime() + wait) }).catch(() => store.release(row.id).catch(() => undefined));
      return true;
    }
    try {
      await store.replaceEvents(row.id, events, at);
    } catch {
      await store.release(row.id).catch(() => undefined);
    }
    return true;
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
      return onePerPerson(userId, async () => {
        if ((await store.count(userId)) >= MAX_LINKS_PER_PERSON) throw new ValidationError(`You can add up to ${MAX_LINKS_PER_PERSON} calendars.`);
        const row = await store.add({ userId, name, color, urlEnc: box.encrypt(url), urlHint: linkHint(url) });
        // Every reader busy: the link is kept and read by the sweep shortly.
        await refreshRow(row, { kind: 'person', userId }).catch((err: unknown) => {
          if (!(err instanceof IcalBusy)) throw err;
        });
        return view((await store.get(row.id))!);
      });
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
      const row = await mine(userId, id);
      return onePerPerson(userId, async () => {
        await refreshRow(row, { kind: 'person', userId }, true).catch((err: unknown) => {
          throw err instanceof IcalBusy ? busy() : err;
        });
        return view((await store.get(id))!);
      });
    },

    /** Test a link before saving: how many events it has in the kept window, or what is wrong. Nothing is kept. */
    async test(userId: string, rawUrl: unknown): Promise<{ ok: true; count: number } | { ok: false; problem: LinkProblemCode }> {
      return onePerPerson(userId, async () => {
        try {
          const url = normalizeCalendarUrl(typeof rawUrl === 'string' ? rawUrl : '', { allowPrivateHosts: deps.allowPrivateHosts });
          const events = await read(url, now(), { kind: 'person', userId });
          return { ok: true as const, count: events.length };
        } catch (err) {
          if (err instanceof IcalBusy) throw busy();
          return { ok: false as const, problem: err instanceof LinkProblem ? err.code : 'UNREACHABLE' };
        }
      });
    },

    /**
     * The sweep: links not tried for 30 minutes (and not waiting after failures), 4 at a time, taking more while it has
     * time (about 3 minutes of a 5-minute turn). How many it started.
     */
    async refreshDue(opts: { pageSize?: number; timeBudgetMs?: number; concurrency?: number } = {}): Promise<number> {
      const pageSize = opts.pageSize ?? 40;
      const budget = opts.timeBudgetMs ?? SWEEP_TIME_BUDGET_MS;
      const started = Date.now();
      const seen = new Set<string>();
      const queue: LinkRow[] = [];
      let exhausted = false;
      // No reader free: this turn ends (the links wait for the next one, untouched).
      let busyNow = false;
      let count = 0;
      // One lane at a time asks for the next page (the lanes share one queue).
      let paging: Promise<void> | null = null;
      const next = async (): Promise<LinkRow | null> => {
        while (!queue.length && !exhausted) {
          paging ??= (async () => {
            const page = (await store.due(new Date(now().getTime() - REFRESH_EVERY_MS), pageSize + seen.size, now())).filter((r) => !seen.has(r.id));
            if (!page.length) exhausted = true;
            for (const r of page) seen.add(r.id);
            queue.push(...page);
          })().finally(() => (paging = null));
          await paging;
        }
        return queue.shift() ?? null;
      };
      const lane = async (first: boolean) => {
        for (let i = 0; ; i++) {
          if (busyNow || (!(first && i === 0) && Date.now() - started > budget)) return;
          const row = await next();
          if (!row) return;
          count++;
          await refreshRow(row, SWEEP).catch((err: unknown) => {
            if (err instanceof IcalBusy) busyNow = true;
          });
        }
      };
      await Promise.all(Array.from({ length: opts.concurrency ?? SWEEP_CONCURRENCY }, () => lane(true)));
      return count;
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
