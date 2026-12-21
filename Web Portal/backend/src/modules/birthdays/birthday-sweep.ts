/**
 * Birthdays: the daily check (owner, 20 Dec 2026; design "Owner change" and "Final review"). Run every hour under the
 * `birthday-sweep` job lock; it does something only from 08:00 company time, for TODAY only (a day the server was down
 * all day is skipped — never sent late).
 *
 *   1. Each person whose birthday is today is greeted once a year: `birthday_greetings (userId, year)` is claimed first,
 *      then the greeting goes (bell, push, email — as their notification settings say).
 *   2. Everyone who is told gets ONE notice listing today's birthdays they haven't been told about yet. Who is told
 *      (owner, 21 Dec 2026): the person's close circle (Reports to, department, project teammates), wherever they are;
 *      and, for each of the person's companies whose "Close circle only" is OFF, every member of it. The person's
 *      department may choose instead of the company (toldAbout). Close-circle names come first, marked; where the
 *      setting is on such a list is BIRTHDAYS_TEAM (push on by default), else BIRTHDAYS (bell).
 *      Each (day, recipient, person) is a reminder_logs key claimed before sending, so a restart, two servers or the
 *      hourly catch-up never tell anyone twice; a birthday entered late is told at the next check, by itself.
 *   3. A person is listed only if they share their birthday ("Let colleagues know") and their greeting this year was
 *      for today (a birthday changed to today after this year's greeting is not celebrated again).
 *   4. Each recipient and what became of each channel is kept for the history (birthday_notices).
 * Notices go in batches of 50 with a pause between them, so a large company's pushes are spread over a few minutes.
 */
import type { Lang } from '../../lib/i18n-core';
import type { CreateNotificationData } from '../notifications/notification-repository';
import type { ChannelOutcome, NoticeOutcome, NotifyOptions } from '../notifications/notification-service';
import { companyDayAndHour, endOfDay, isBirthdayOn, markOf, type Mark } from './birthday-rules';
import { BIRTHDAY_GREETING, BIRTHDAYS, BIRTHDAYS_TEAM, greetingFor, listNotice, variantOf, type Wording } from './birthday-words';

/** The hour (company time) from which the day's birthdays are celebrated. */
export const BIRTHDAY_HOUR = 8;
export const BATCH_SIZE = 50;
/** The most a pause between two batches lasts. */
export const MAX_PAUSE_MS = 10_000;
/** How long a batch waits to learn what became of its phone pushes (then: "not confirmed"). */
export const OUTCOME_WAIT_MS = 20_000;

/** An active staff member, as the check reads them. */
export interface SweepPerson {
  id: string;
  firstName: string;
  lastName: string;
  locale: Lang;
  /** Their ACTIVE companies. */
  companyIds: string[];
  departmentId: string | null;
  reportsToId: string | null;
  month: number | null;
  day: number | null;
  shared: boolean;
  /** For administrators' eyes only (the age): never put in anything a colleague or a Manager gets. */
  year?: number | null;
  /** "Prefers not to say" (marked by an administrator). */
  declined?: boolean;
}

/** A company's birthday settings (Birthdays › Settings). */
export interface CompanySettings {
  /** Close circle only (on), or the whole company (off). */
  circle: boolean;
  /** Phone alerts and the greeting's email may go at all. */
  phone: boolean;
  email: boolean;
  /** The picture card in the greeting's email and on the Dashboard. */
  card: boolean;
}
export const DEFAULT_SETTINGS: Readonly<CompanySettings> = { circle: true, phone: true, email: true, card: false };

export interface BirthdaySettings {
  /** The ACTIVE companies'. */
  companies: ReadonlyMap<string, CompanySettings>;
  /** The active departments that chose for themselves: "close circle only" on or off. */
  departments: ReadonlyMap<string, boolean>;
}

/** What became of one channel, as the history keeps it (UNKNOWN: not confirmed in time). */
export type SavedOutcome = ChannelOutcome | 'UNKNOWN';
export interface NoticeRow {
  userId: string;
  year: number;
  /** The person themselves: their own greeting. */
  recipientId: string;
  mark: Mark | null;
  bell: SavedOutcome | null;
  push: SavedOutcome | null;
  email: SavedOutcome | null;
  notificationId: string | null;
}

export interface BirthdayStore {
  /** Every active staff member (not deactivated, not removed, no client account). */
  people(): Promise<SweepPerson[]>;
  /** Whether any active staff member has a birthday on this company day (a cheap indexed check, so the hourly
   *  check and every Dashboard skip reading everyone on the ~364 days nobody celebrates). Optional: absent → read all. */
  anyBornOn?(day: string): Promise<boolean>;
  /** The companies' and departments' choices. */
  settings(): Promise<BirthdaySettings>;
  /** The company whose name, wordings and channels a person's greeting takes (their primary one, else their oldest active). */
  greetingCompany(userId: string): Promise<{ id: string; name: string } | null>;
  /** A company's own wordings, oldest first ([]: the built-in ones). */
  wordings(companyId: string): Promise<Wording[]>;
  /** Keep who was told and how (a row already there stays). */
  saveNotices(rows: NoticeRow[]): Promise<void>;
  /** Which of these people have a phone or a browser signed up for alerts. */
  withDevices(userIds: string[]): Promise<Set<string>>;
  /** Alerts and emails that waited for someone's quiet hours: write down what became of them since. */
  settleHeld?(now: Date): Promise<void>;
  /** For each of these people: who shares a live project with them (its team). */
  teammates(personIds: string[]): Promise<Map<string, Set<string>>>;
  /** Claim this year's greeting (false: already greeted this year). */
  claimGreeting(userId: string, year: number, day: string): Promise<boolean>;
  /** This year's greetings: person → the day it was for. */
  greetingsOfYear(year: number): Promise<Map<string, string>>;
  /** The keys of everyone already told today (bday:<day>:…). */
  toldKeys(day: string): Promise<Set<string>>;
  /** Claim one key (false: someone else did). */
  claimKey(key: string): Promise<boolean>;
  /** Add to how many colleagues were told about a person this year. */
  addTold(userId: string, year: number, n: number): Promise<void>;
}

export interface BirthdaySweepDeps {
  store: BirthdayStore;
  notify(n: CreateNotificationData, opts: NotifyOptions): Promise<unknown>;
  /** The greeting's own email (its card, and the truth about whether it went). Absent: the plain notice email. */
  greetingEmail?(userId: string, words: { title: string; body: string; custom: boolean }, card: boolean): Promise<ChannelOutcome>;
  zone: string;
  now(): Date;
  sleep(ms: number): Promise<void>;
  /** About how long a large run is spread over (ms). */
  spreadMs: number;
  /** The server is stopping: leave the rest to the next check. */
  stopping?(): boolean;
  logger?: { error(msg: string, ctx?: Record<string, unknown>): void; info?(msg: string, ctx?: Record<string, unknown>): void };
}

export const toldKey = (day: string, recipientId: string, personId: string) => `bday:${day}:${recipientId}:${personId}`;
const nameOf = (p: SweepPerson) => `${p.firstName} ${p.lastName}`.trim();

/** Is only the close circle told about `b` in this company? Their department's own choice wins over the company's. */
export function circleOnly(b: Pick<SweepPerson, 'departmentId'>, companyId: string, s: BirthdaySettings): boolean {
  const own = b.departmentId === null ? undefined : s.departments.get(b.departmentId);
  return own ?? s.companies.get(companyId)?.circle ?? DEFAULT_SETTINGS.circle;
}

export interface Told {
  mark: Mark | null;
  /** The list may ring their phone by itself (BIRTHDAYS_TEAM). */
  phone: boolean;
  /** Their company switched birthday phone alerts off: never to a phone. */
  phoneOff: boolean;
}

/**
 * Who is told about `b` (owner, 21 Dec 2026). The close circle always; the members of each of b's companies where the
 * choice is the whole company. Each member follows the companies they share with b (a close-circle person outside
 * them: their own companies): the phone rings only where the close-circle choice is on and phone alerts are.
 */
export function toldAbout(b: SweepPerson, people: readonly SweepPerson[], teammates: ReadonlySet<string>, s: BirthdaySettings): Map<string, Told> {
  const out = new Map<string, Told>();
  const byId = new Map(people.map((p) => [p.id, p]));
  for (const [id, mark] of audienceOf(b, people, teammates)) {
    const r = byId.get(id)!;
    const shared = r.companyIds.filter((c) => b.companyIds.includes(c));
    if (!mark && shared.every((c) => circleOnly(b, c, s))) continue;
    const rules = shared.length ? shared : r.companyIds.length ? r.companyIds : b.companyIds;
    const phoneOff = rules.some((c) => s.companies.get(c)?.phone === false);
    out.set(id, { mark, phoneOff, phone: mark !== null && !phoneOff && rules.every((c) => circleOnly(b, c, s)) });
  }
  return out;
}

/** Who may see `b`'s birthday today, and how they know them (null: a colleague in one of b's companies). */
export function audienceOf(b: SweepPerson, people: readonly SweepPerson[], teammates: ReadonlySet<string>): Map<string, Mark | null> {
  const out = new Map<string, Mark | null>();
  const companies = new Set(b.companyIds);
  for (const r of people) {
    if (r.id === b.id) continue;
    const mark = markOf({
      reportsToRecipient: b.reportsToId === r.id,
      sameTeam: teammates.has(r.id),
      sameDepartment: b.departmentId !== null && r.departmentId === b.departmentId,
    });
    if (mark || r.companyIds.some((c) => companies.has(c))) out.set(r.id, mark);
  }
  return out;
}

/** Wait for an outcome, but not for ever. */
function outcomeWithin(p: Promise<NoticeOutcome> | null, ms: number): Promise<NoticeOutcome | null> {
  if (!p) return Promise.resolve(null);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
    timer.unref?.();
  });
  return Promise.race([p.catch(() => null), late]).finally(() => clearTimeout(timer));
}

export function createBirthdaySweep(d: BirthdaySweepDeps) {
  const fail = (what: string, ctx: Record<string, unknown>) => (err: unknown) => d.logger?.error(`birthday sweep: ${what} failed`, { err, ...ctx });

  /** One notice sent: who it is about, and what became of it (known a little later). */
  interface Sent {
    about: { userId: string; mark: Mark | null }[];
    recipientId: string;
    /** The channels this notice was meant for (another is kept only when it was used all the same). */
    push: boolean;
    email: boolean;
    failed: boolean;
    outcome: Promise<NoticeOutcome> | null;
  }

  async function send(n: CreateNotificationData, opts: NotifyOptions, sent: Omit<Sent, 'failed' | 'outcome' | 'recipientId'>): Promise<Sent> {
    const row: Sent = { ...sent, recipientId: n.userId, failed: false, outcome: null };
    try {
      await d.notify(n, { ...opts, track: (o) => (row.outcome = o) });
    } catch (err) {
      row.failed = true;
      fail(n.type === BIRTHDAY_GREETING ? 'greeting' : 'daily list', { userId: n.userId })(err);
    }
    return row;
  }

  /** Keep the history of a batch: never stops the sending. */
  async function keep(batch: Sent[], year: number): Promise<void> {
    if (batch.length === 0) return;
    try {
      const outcomes = await Promise.all(batch.map((s) => outcomeWithin(s.outcome, OUTCOME_WAIT_MS)));
      // The push service only counts the devices it reached: none reached is a failure when the person has one.
      const devices = await d.store.withDevices(batch.filter((_, i) => outcomes[i]?.push === 'NONE').map((s) => s.recipientId));
      const rows: NoticeRow[] = [];
      batch.forEach((s, i) => {
        const o = outcomes[i];
        const used = (v: ChannelOutcome | null) => v === 'SENT' || v === 'HELD' || v === 'RETRY';
        const push = o?.push === 'NONE' && devices.has(s.recipientId) ? 'FAILED' : (o?.push ?? null);
        const row = s.failed
          ? { bell: 'FAILED' as const, push: null, email: null, notificationId: null }
          : o
            ? { bell: o.bell, push: s.push || used(push) ? push : null, email: s.email ? o.email : null, notificationId: o.notificationId }
            : { bell: 'SENT' as const, push: s.push ? ('UNKNOWN' as const) : null, email: s.email ? ('UNKNOWN' as const) : null, notificationId: null };
        for (const a of s.about) rows.push({ userId: a.userId, year, recipientId: s.recipientId, mark: a.mark, ...row });
      });
      await d.store.saveNotices(rows);
    } catch (err) {
      fail('history', { notices: batch.length })(err);
    }
  }

  async function run(): Promise<{ greeted: number; told: number }> {
    await d.store.settleHeld?.(d.now()).catch(fail('held notices', {}));
    const { day, year, hour } = companyDayAndHour(d.now(), d.zone);
    if (hour < BIRTHDAY_HOUR) return { greeted: 0, told: 0 };
    if (d.store.anyBornOn && !(await d.store.anyBornOn(day))) return { greeted: 0, told: 0 };
    const people = await d.store.people();
    const today = people.filter((p) => p.month !== null && p.day !== null && isBirthdayOn({ month: p.month, day: p.day }, day));
    if (today.length === 0) return { greeted: 0, told: 0 };
    const expiresAt = endOfDay(day, d.zone);
    const settings = await d.store.settings();

    // 1. The greetings (once a year, claimed first), in the person's language and their company's words.
    let greeted = 0;
    const greetings: Sent[] = [];
    for (const b of today) {
      if (!(await d.store.claimGreeting(b.id, year, day))) continue;
      greeted++;
      try {
        const company = await d.store.greetingCompany(b.id);
        const s = (company && settings.companies.get(company.id)) || DEFAULT_SETTINGS;
        const wordings = company ? await d.store.wordings(company.id) : [];
        const words = greetingFor({ firstName: b.firstName, company: company?.name ?? 'MICO360', wordings, lang: b.locale, variant: variantOf(`${b.id}:${day}`) });
        greetings.push(
          await send(
            { userId: b.id, type: BIRTHDAY_GREETING, title: words.title, body: words.body, entityType: 'birthday', entityId: b.id },
            { expiresAt, ...(s.phone ? {} : { noPush: true }), ...(s.email ? {} : { noEmail: true }), ...(d.greetingEmail ? { email: () => d.greetingEmail!(b.id, words, s.card) } : {}) },
            { about: [{ userId: b.id, mark: null }], push: s.phone, email: s.email },
          ),
        );
      } catch (err) {
        fail('greeting', { userId: b.id })(err);
      }
    }
    await keep(greetings, year);

    // 2. Today's list for everyone told.
    const greetedOn = await d.store.greetingsOfYear(year);
    const celebrated = today.filter((b) => b.shared && greetedOn.get(b.id) === day);
    if (celebrated.length === 0) return { greeted, told: 0 };
    const teams = await d.store.teammates(celebrated.map((b) => b.id));
    const byRecipient = new Map<string, ({ person: SweepPerson } & Told)[]>();
    for (const b of celebrated) {
      for (const [rid, how] of toldAbout(b, people, teams.get(b.id) ?? new Set(), settings)) {
        const list = byRecipient.get(rid) ?? [];
        list.push({ person: b, ...how });
        byRecipient.set(rid, list);
      }
    }
    const told = await d.store.toldKeys(day);
    const recipients = new Map(people.map((p) => [p.id, p]));
    const pending = [...byRecipient.entries()]
      .map(([rid, list]) => [rid, list.filter((e) => !told.has(toldKey(day, rid, e.person.id)))] as const)
      .filter(([, list]) => list.length > 0)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const batches = Math.ceil(pending.length / BATCH_SIZE);
    const pause = batches > 1 ? Math.min(MAX_PAUSE_MS, Math.floor(d.spreadMs / (batches - 1))) : 0;
    let notices = 0;
    for (let i = 0; i < batches; i++) {
      if (i > 0) {
        if (d.stopping?.()) break;
        if (pause > 0) await d.sleep(pause);
      }
      const batch: Sent[] = [];
      for (const [rid, list] of pending.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE)) {
        const mine: ({ person: SweepPerson } & Told)[] = [];
        for (const e of list) if (await d.store.claimKey(toldKey(day, rid, e.person.id))) mine.push(e);
        if (mine.length === 0) continue;
        mine.sort((x, y) => Number(y.mark !== null) - Number(x.mark !== null) || nameOf(x.person).localeCompare(nameOf(y.person)));
        const reader = recipients.get(rid)!;
        const words = listNotice(mine.map((e) => ({ name: nameOf(e.person), mark: e.mark })), reader.locale, variantOf(`${rid}:${day}`));
        const phone = mine.some((e) => e.phone);
        batch.push(
          await send(
            { userId: rid, type: phone ? BIRTHDAYS_TEAM : BIRTHDAYS, ...words, entityType: 'birthdays', entityId: day },
            { expiresAt, ...(mine.every((e) => e.phoneOff) ? { noPush: true } : {}) },
            { about: mine.map((e) => ({ userId: e.person.id, mark: e.mark })), push: phone, email: false },
          ),
        );
      }
      const counts = new Map<string, number>();
      for (const s of batch) {
        if (s.failed) continue;
        notices++;
        for (const a of s.about) counts.set(a.userId, (counts.get(a.userId) ?? 0) + 1);
      }
      for (const [userId, n] of counts) await d.store.addTold(userId, year, n).catch(fail('told count', { userId }));
      await keep(batch, year);
    }
    if (greeted || notices) d.logger?.info?.('Birthdays celebrated', { day, greeted, notices });
    return { greeted, told: notices };
  }

  return { run };
}

export type BirthdaySweep = ReturnType<typeof createBirthdaySweep>;
