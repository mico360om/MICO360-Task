import { shiftDayKey, zonedDayKey } from '../../lib/due-date';
import { isCompanyManagerRoles } from '../auth/company-manager';
import type { Holiday } from '../../lib/working-days';
import { instantOf } from '../meetings/meeting-series';
import type { EmailContent, TemplateOptions } from '../email/email-templates';
import { dailyEmailPrefs, weeklySummaryOn, type NotificationPreferences } from '../notifications/notification-preferences';
import { RETRY_DELAYS_MIN, BLOCKED_ADDRESS } from '../daily-emails/daily-email-service';
import { weekOf, type WeekStart } from '../planning/timeline';
import { firstWorkingDay } from './management-rules';
import type { ManagementViewer, WeeklyDigest } from './management-service';
import type { WeeklySummaryFinish, WeeklySummaryRecord, WeeklySummaryRepository } from './weekly-summary-repository';
import { weeklySummaryEmail } from './weekly-summary-content';

/** An active staff member who may get the weekly summary. */
export interface WeeklyRecipient {
  id: string;
  name: string;
  email: string | null;
  /** Their own time zone, else null (the company's is used). */
  timeZone: string | null;
  /** Arabic version (Dec 2026): their account's language ('en' | 'ar'); absent or anything else: English. */
  locale?: string | null;
  prefs: NotificationPreferences;
  createdAt: Date;
  roles: string[];
  /** They run at least one live project (owner, named manager or a MANAGER member). */
  runsProjects: boolean;
}

export interface WeeklySummaryDeps {
  repo: WeeklySummaryRepository;
  people: { list(): Promise<WeeklyRecipient[]>; find(id: string): Promise<WeeklyRecipient | null> };
  /**
   * The person's own figures (the Management page's, for their scope) for this company week; null:
   * nothing in scope. `only` (companies): just these of their projects (one company's).
   */
  digest(viewer: ManagementViewer, week: string, only?: readonly string[]): Promise<WeeklyDigest | null>;
  /** Sends one email; throws when it can't be delivered. 'suppressed': the address is blocked. */
  send(to: string, content: EmailContent, template: string, opts?: { fromName?: string }): Promise<'sent' | 'suppressed' | void>;
  /**
   * Companies: the projects a person may see, by main company. With figures in 2+ companies the
   * summary has a section per company; absent (or one company): today's summary.
   */
  groups?(viewer: ManagementViewer): Promise<Array<{ company: { id: string; name: string }; projectIds: string[] }>>;
  /** Companies: the person's brand (their primary company's name, logo and sender name); undefined: the site's. */
  emailOptions?(userId: string): Promise<TemplateOptions | undefined>;
  /** False while no email provider is set up: nothing is attempted. */
  isConfigured(): boolean;
  /** The company-wide switch (System Settings). */
  enabled(): Promise<boolean>;
  /**
   * The company week's first day and the working days — companies: a person's own are their primary
   * company's (without a person: the site's).
   */
  calendar(person?: WeeklyRecipient): Promise<{ weekStart: WeekStart; workingDays: number[]; holidays?: Holiday[] }>;
  /** Companies: every distinct calendar in use (the site's and each company's); absent: only `calendar()`. */
  calendars?(): Promise<Array<{ weekStart: WeekStart; workingDays: number[]; holidays?: Holiday[] }>>;
  companyTimeZone: string;
  appUrl: string;
  now?: () => Date;
  logger?: { info(msg: string, ctx?: Record<string, unknown>): void; warn(msg: string, ctx?: Record<string, unknown>): void };
}

const MAX_ATTEMPTS = RETRY_DELAYS_MIN.length + 1;
/** A send still "SENDING" after this long was cut off (a restart mid-send) and is tried again. */
const STUCK_AFTER_MS = 15 * 60 * 1000;
const TEMPLATE = 'weekly-summary';
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

function validZone(tz: string | null, fallback: string): string {
  if (!tz) return fallback;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return fallback;
  }
}

/** Administrators, company Managers (Manager role, 10 Dec 2026) and the people who run a project can see the Management page. */
const canSee = (p: WeeklyRecipient) => p.roles.includes('ADMIN') || isCompanyManagerRoles(p.roles) || p.runsProjects;

/**
 * The weekly management summary. Every minute the sweep sends what is due: on the first working day
 * of the company week (Sunday when the week starts on Sunday), at each person's daily-email time (06:00
 * unless they chose another, in their own time zone), to everyone with an address who can see the
 * Management page and hasn't turned it off — a summary of their own projects. One record per person
 * and week makes sure it goes once; someone with nothing in scope is skipped (no email). A failed send
 * is tried again after 5, 15 and 45 minutes, then given up, as the daily task emails are. A server that
 * was asleep catches up later the same day. The company-wide switch turns it off for everyone.
 */
export function createWeeklySummaryService(deps: WeeklySummaryDeps) {
  const now = deps.now ?? (() => new Date());
  let warnedNotConfigured = false;

  function timing(person: WeeklyRecipient, at: Date, cal: { weekStart: WeekStart; workingDays: number[]; holidays?: Holiday[] }) {
    const timeZone = validZone(person.timeZone, deps.companyTimeZone);
    const today = zonedDayKey(at, timeZone);
    const week = weekOf(today, cal.weekStart);
    // Notification & Scheduling: the first WORKING day of the week (holidays skipped).
    const sendDay = firstWorkingDay(week, cal.workingDays, cal.holidays);
    const dueAt = instantOf(new Date(`${sendDay}T${dailyEmailPrefs(person.prefs).time}:00.000Z`), timeZone);
    const joinedLate = person.createdAt.getTime() > dueAt.getTime();
    return { week, due: today === sendDay && !joinedLate && at.getTime() >= dueAt.getTime() };
  }

  type Outcome = 'SENT' | 'SKIPPED' | 'RETRY' | 'FAILED';
  const byName = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
  interface Composed {
    digest: WeeklyDigest;
    content: EmailContent;
    fromName?: string;
  }

  /**
   * A person's summary for a week, or null with nothing in scope. Companies: with figures in 2+ of the
   * companies their projects belong to, a section per company (each project under its main company),
   * under their primary company's brand.
   */
  async function compose(person: WeeklyRecipient, week: string): Promise<Composed | null> {
    const viewer = { id: person.id, roles: person.roles };
    const digest = await deps.digest(viewer, week);
    if (!digest) return null;
    const groups = deps.groups ? await deps.groups(viewer) : [];
    const companies: Array<{ name: string; digest: WeeklyDigest }> = [];
    if (groups.length >= 2) {
      for (const g of [...groups].sort((a, b) => byName.compare(a.company.name, b.company.name))) {
        const d = await deps.digest(viewer, week, g.projectIds);
        if (d) companies.push({ name: g.company.name, digest: d });
      }
    }
    const brand = deps.emailOptions ? ((await deps.emailOptions(person.id).catch(() => undefined)) ?? undefined) : undefined;
    // In the person's language (Arabic: right to left); English exactly as before.
    const opts = person.locale === 'ar' ? { ...(brand ?? {}), locale: 'ar' as const } : brand;
    const content = weeklySummaryEmail({ name: person.name, digest, week, appUrl: deps.appUrl, ...(companies.length >= 2 ? { companies } : {}) }, opts);
    return { digest, content, ...(brand?.fromName ? { fromName: brand.fromName } : {}) };
  }

  /**
   * Summaries that went but whose record couldn't be written (the database didn't answer): written at
   * the next check — meanwhile their record is never taken again, so they are never sent a second time
   * (the daily task emails' rule).
   */
  const unrecorded = new Map<string, { taken: WeeklySummaryRecord; patch: WeeklySummaryFinish }>();
  async function writeUnrecorded(): Promise<void> {
    for (const [id, { taken, patch }] of unrecorded) {
      try {
        await deps.repo.finish(taken, patch);
        unrecorded.delete(id);
      } catch {
        /* still not answering: next time */
      }
    }
  }

  async function attempt(taken: WeeklySummaryRecord, person: WeeklyRecipient | null): Promise<Outcome> {
    const at = now();
    const finish = (patch: WeeklySummaryFinish) => deps.repo.finish(taken, patch);
    const failed = async (err: unknown): Promise<Outcome> => {
      const error = messageOf(err);
      if (taken.attempts >= MAX_ATTEMPTS) {
        await finish({ status: 'FAILED', lastError: error, nextAttemptAt: null });
        deps.logger?.warn('weekly management summary failed for good', { userId: taken.userId, week: taken.week, error });
        return 'FAILED';
      }
      await finish({ status: 'RETRY', lastError: error, nextAttemptAt: new Date(at.getTime() + RETRY_DELAYS_MIN[taken.attempts - 1]! * 60_000) });
      return 'RETRY';
    };
    const skipped = async (why: string | null): Promise<Outcome> => {
      await finish({ status: 'SKIPPED', projectCount: 0, nextAttemptAt: null, lastError: why });
      return 'SKIPPED';
    };
    // Gone, no address, turned off or no longer able to see the page since it was due: nothing goes.
    if (!person || !person.email || !weeklySummaryOn(person.prefs) || !canSee(person)) return skipped(person ? null : 'The account is no longer active.');
    let composed: Composed | null;
    try {
      composed = await compose(person, taken.week);
    } catch (err) {
      return failed(err);
    }
    if (!composed) return skipped(null); // nothing in scope
    const { digest, content, fromName } = composed;
    let result: 'sent' | 'suppressed' | void;
    try {
      result = fromName ? await deps.send(person.email, content, TEMPLATE, { fromName }) : await deps.send(person.email, content, TEMPLATE);
    } catch (err) {
      return failed(err);
    }
    if (result === 'suppressed') return skipped(BLOCKED_ADDRESS);
    const sent: WeeklySummaryFinish = { status: 'SENT', projectCount: digest.projects, sentAt: at, nextAttemptAt: null, lastError: null };
    try {
      await finish(sent);
    } catch (err) {
      // It went: a problem writing that down must never send it again. Kept here and written at the next check.
      unrecorded.set(taken.id, { taken, patch: sent });
      deps.logger?.warn('weekly management summary went, but writing that down failed; it is written at the next check', { userId: taken.userId, week: taken.week, error: messageOf(err) });
    }
    return 'SENT';
  }

  async function runSweep(): Promise<Record<Outcome, number>> {
    const tally: Record<Outcome, number> = { SENT: 0, SKIPPED: 0, RETRY: 0, FAILED: 0 };
    await writeUnrecorded();
    if (!deps.isConfigured()) {
      if (!warnedNotConfigured) deps.logger?.warn('The weekly management summary is waiting: email sending is not set up on this server');
      warnedNotConfigured = true;
      return tally;
    }
    warnedNotConfigured = false;
    if (!(await deps.enabled())) return tally;
    const at = now();
    // Companies: each company may start its week on another day; every calendar in use is checked.
    const cals = deps.calendars ? await deps.calendars() : [await deps.calendar()];
    // Anyone's day is within a day of the company's: unless one of those three is a send day, nobody is
    // due (six days out of seven), and the people aren't read at all.
    const companyDay = zonedDayKey(at, deps.companyTimeZone);
    const sendDayNear = [-1, 0, 1]
      .map((n) => shiftDayKey(companyDay, n))
      .some((d) => cals.some((cal) => firstWorkingDay(weekOf(d, cal.weekStart), cal.workingDays, cal.holidays) === d));
    const candidates = (sendDayNear ? await deps.people.list() : []).filter((p) => p.email && weeklySummaryOn(p.prefs) && canSee(p));
    // Each person's week is their primary company's (one calendar for everyone without companies).
    const timed = await Promise.all(candidates.map(async (p) => ({ p, ...timing(p, at, deps.calendars ? await deps.calendar(p) : cals[0]!) })));
    const due = timed.filter((x) => x.due);
    if (due.length) {
      const had = new Set((await deps.repo.forWeeks([...new Set(due.map((x) => x.week))])).map((r) => `${r.userId}|${r.week}`));
      for (const { p, week } of due) {
        if (had.has(`${p.id}|${week}`)) continue;
        const row = await deps.repo.claim(p.id, week);
        if (row) tally[await attempt(row, p)]++;
      }
    }
    // Leftover retries are tried even when nobody new is due.
    for (const row of await deps.repo.dueForRetry(at, new Date(at.getTime() - STUCK_AFTER_MS))) {
      if (unrecorded.has(row.id)) continue; // it went: only writing that down is still to do
      const taken = await deps.repo.retake(row);
      if (!taken) continue;
      tally[await attempt(taken, await deps.people.find(taken.userId))]++;
    }
    if (tally.SENT || tally.RETRY || tally.FAILED) deps.logger?.info('weekly management summaries', tally);
    return tally;
  }

  /**
   * The summary a person would get now (their current company week) — sent and recorded nowhere.
   * Null: not someone who gets it (gone, or can't see the Management page), or nothing in scope.
   */
  async function preview(userId: string): Promise<{ userId: string; week: string; weekStart: WeekStart; subject: string; html: string; text: string; projectCount: number } | null> {
    const person = await deps.people.find(userId);
    if (!person || !canSee(person)) return null;
    const cal = deps.calendars ? await deps.calendar(person) : await deps.calendar();
    const { week } = timing(person, now(), cal);
    const composed = await compose(person, week);
    return composed ? { userId, week, weekStart: cal.weekStart, subject: composed.content.subject, html: composed.content.html, text: composed.content.text, projectCount: composed.digest.projects } : null;
  }

  return { runSweep, preview };
}

export type WeeklySummaryService = ReturnType<typeof createWeeklySummaryService>;
