/**
 * Birthdays: the daily check (owner, 20 Dec 2026; design "Owner change" and "Final review"). Run every hour under the
 * `birthday-sweep` job lock; it does something only from 08:00 company time, for TODAY only (a day the server was down
 * all day is skipped — never sent late).
 *
 *   1. Each person whose birthday is today is greeted once a year: `birthday_greetings (userId, year)` is claimed first,
 *      then the greeting goes (bell, push, email — as their notification settings say).
 *   2. Everyone who is told gets ONE notice listing today's birthdays they haven't been told about yet: the members of
 *      the person's companies, plus their close circle (Reports to, department, project teammates) wherever they are.
 *      Close-circle names come first, marked; such a list is BIRTHDAYS_TEAM (push on by default), else BIRTHDAYS (bell).
 *      A company whose "Phone alert to the close circle" is off: its people get BIRTHDAYS (bell) even when marked.
 *      Each (day, recipient, person) is a reminder_logs key claimed before sending, so a restart, two servers or the
 *      hourly catch-up never tell anyone twice; a birthday entered late is told at the next check, by itself.
 *   3. A person is listed only if they share their birthday ("Let colleagues know") and their greeting this year was
 *      for today (a birthday changed to today after this year's greeting is not celebrated again).
 * Notices go in batches of 50 with a pause between them, so a large company's pushes are spread over a few minutes.
 */
import type { Lang } from '../../lib/i18n-core';
import type { CreateNotificationData } from '../notifications/notification-repository';
import type { NotifyOptions } from '../notifications/notification-service';
import { companyDayAndHour, endOfDay, isBirthdayOn, markOf, type Mark } from './birthday-rules';
import { BIRTHDAY_GREETING, BIRTHDAYS, BIRTHDAYS_TEAM, greetingNotice, listNotice, variantOf } from './birthday-words';

/** The hour (company time) from which the day's birthdays are celebrated. */
export const BIRTHDAY_HOUR = 8;
export const BATCH_SIZE = 50;
/** The most a pause between two batches lasts. */
export const MAX_PAUSE_MS = 10_000;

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
}

export interface BirthdayStore {
  /** Every active staff member (not deactivated, not removed, no client account). */
  people(): Promise<SweepPerson[]>;
  /** Whether any active staff member has a birthday on this company day (a cheap indexed check, so the hourly
   *  check and every Dashboard skip reading everyone on the ~364 days nobody celebrates). Optional: absent → read all. */
  anyBornOn?(day: string): Promise<boolean>;
  /** Companies whose "Phone alert to the close circle" is off (owner, 20 Dec 2026): their people get the list as bell only. */
  circlePushOff?(): Promise<Set<string>>;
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
  /** The company named in a person's greeting (their primary company's name). */
  companyName(userId: string): Promise<string>;
}

export interface BirthdaySweepDeps {
  store: BirthdayStore;
  notify(n: CreateNotificationData, opts: NotifyOptions): Promise<unknown>;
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

/** Who is told about `b`, and how they know them (null: a colleague in one of b's companies). */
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

export function createBirthdaySweep(d: BirthdaySweepDeps) {
  const fail = (what: string, ctx: Record<string, unknown>) => (err: unknown) => d.logger?.error(`birthday sweep: ${what} failed`, { err, ...ctx });

  async function run(): Promise<{ greeted: number; told: number }> {
    const { day, year, hour } = companyDayAndHour(d.now(), d.zone);
    if (hour < BIRTHDAY_HOUR) return { greeted: 0, told: 0 };
    if (d.store.anyBornOn && !(await d.store.anyBornOn(day))) return { greeted: 0, told: 0 };
    const people = await d.store.people();
    const today = people.filter((p) => p.month !== null && p.day !== null && isBirthdayOn({ month: p.month, day: p.day }, day));
    if (today.length === 0) return { greeted: 0, told: 0 };
    const expiresAt = endOfDay(day, d.zone);

    // 1. The greetings (once a year, claimed first).
    let greeted = 0;
    for (const b of today) {
      if (!(await d.store.claimGreeting(b.id, year, day))) continue;
      greeted++;
      try {
        const words = greetingNotice(b.firstName, await d.store.companyName(b.id), variantOf(`${b.id}:${day}`));
        await d.notify({ userId: b.id, type: BIRTHDAY_GREETING, ...words, entityType: 'birthday', entityId: b.id }, { expiresAt });
      } catch (err) {
        fail('greeting', { userId: b.id })(err);
      }
    }

    // 2. Today's list for everyone told.
    const greetings = await d.store.greetingsOfYear(year);
    const celebrated = today.filter((b) => b.shared && greetings.get(b.id) === day);
    if (celebrated.length === 0) return { greeted, told: 0 };
    const teams = await d.store.teammates(celebrated.map((b) => b.id));
    const byRecipient = new Map<string, { person: SweepPerson; mark: Mark | null }[]>();
    for (const b of celebrated) {
      for (const [rid, mark] of audienceOf(b, people, teams.get(b.id) ?? new Set())) {
        const list = byRecipient.get(rid) ?? [];
        list.push({ person: b, mark });
        byRecipient.set(rid, list);
      }
    }
    const told = await d.store.toldKeys(day);
    const pushOff = (await d.store.circlePushOff?.()) ?? new Set<string>();
    const recipients = new Map(people.map((p) => [p.id, p]));
    const pending = [...byRecipient.entries()]
      .map(([rid, list]) => [rid, list.filter((e) => !told.has(toldKey(day, rid, e.person.id)))] as const)
      .filter(([, list]) => list.length > 0)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const batches = Math.ceil(pending.length / BATCH_SIZE);
    const pause = batches > 1 ? Math.min(MAX_PAUSE_MS, Math.floor(d.spreadMs / (batches - 1))) : 0;
    const counts = new Map<string, number>();
    let notices = 0;
    for (let i = 0; i < batches; i++) {
      if (i > 0) {
        if (d.stopping?.()) break;
        if (pause > 0) await d.sleep(pause);
      }
      for (const [rid, list] of pending.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE)) {
        const mine: { person: SweepPerson; mark: Mark | null }[] = [];
        for (const e of list) if (await d.store.claimKey(toldKey(day, rid, e.person.id))) mine.push(e);
        if (mine.length === 0) continue;
        mine.sort((x, y) => Number(y.mark !== null) - Number(x.mark !== null) || nameOf(x.person).localeCompare(nameOf(y.person)));
        const reader = recipients.get(rid)!;
        const words = listNotice(mine.map((e) => ({ name: nameOf(e.person), mark: e.mark })), reader.locale, variantOf(`${rid}:${day}`));
        try {
          await d.notify({ userId: rid, type: mine.some((e) => e.mark) && !reader.companyIds.some((c) => pushOff.has(c)) ? BIRTHDAYS_TEAM : BIRTHDAYS, ...words, entityType: 'birthdays', entityId: day }, { expiresAt });
          notices++;
          for (const e of mine) counts.set(e.person.id, (counts.get(e.person.id) ?? 0) + 1);
        } catch (err) {
          fail('daily list', { userId: rid })(err);
        }
      }
    }
    for (const [userId, n] of counts) await d.store.addTold(userId, year, n).catch(fail('told count', { userId }));
    if (greeted || notices) d.logger?.info?.('Birthdays celebrated', { day, greeted, notices });
    return { greeted, told: notices };
  }

  return { run };
}

export type BirthdaySweep = ReturnType<typeof createBirthdaySweep>;
