import { shiftDayKey, zonedDayKey, zonedStartOfDay } from '../../lib/due-date';
import { instantOf } from '../meetings/meeting-series';
import { isWaitingTask } from '../tasks/scheduled-start';
import type { EmailContent, TemplateOptions } from '../email/email-templates';
import { dailyEmailOn, dailyEmailPrefs, DAILY_EMAIL_PARTS, type DailyEmailPart, type NotificationPreferences } from '../notifications/notification-preferences';
import { dailyEmail, type DailyMeeting, type DailyProjectFigures, type DailyTask, type DailyWeek } from './daily-email-content';
import type { DailyEmailDayRow, DailyEmailFinish, DailyEmailKind, DailyEmailRecord, DailyEmailRepository, DailyEmailStatus } from './daily-email-repository';

/** Someone who may get the morning emails (active accounts only). */
export interface DailyRecipient {
  id: string;
  name: string;
  username: string;
  email: string | null;
  /** Their own time zone, else null (the company's is used). */
  timeZone: string | null;
  /** Their own week start (0 Sunday, 1 Monday, 6 Saturday), else null (their company's is used). */
  weekStart?: number | null;
  /** Arabic version (Dec 2026): their account's language ('en' | 'ar'); absent or anything else: English. */
  locale?: string | null;
  prefs: NotificationPreferences;
  createdAt: Date;
}

export interface DailyEmailServiceDeps {
  repo: DailyEmailRepository;
  people: { list(): Promise<DailyRecipient[]>; find(id: string): Promise<DailyRecipient | null> };
  /** Read fresh at send time, within the person's companies (live projects only). */
  tasks: {
    /** Assigned to them and not done. */
    pending(userId: string): Promise<DailyTask[]>;
    /** Assigned to them and completed in [from, to). */
    completedBetween(userId: string, from: Date, to: Date): Promise<DailyTask[]>;
    /** How many tasks wait for this person's approval (task approvals): a line near the top. */
    awaitingApproval?(userId: string): Promise<number>;
    /** 1.22: their meetings starting in [from, to) — they organize it, or are invited and haven't declined. */
    meetingsBetween?(userId: string, from: Date, to: Date): Promise<DailyMeeting[]>;
    /**
     * 1.22: not-done tasks of the projects they run that aren't theirs and may be overdue or wait for
     * approval at `now` (the email keeps the overdue and waiting ones).
     */
    managed?(userId: string, now: Date): Promise<DailyTask[]>;
    /**
     * The redesign: the person's week — their tasks due in [dueFrom, dueTo) (done or not; the email keeps
     * those due in their week) and when their tasks were completed in [doneFrom, now].
     */
    weekFigures?(userId: string, range: { dueFrom: Date; dueTo: Date; doneFrom: Date; now: Date }): Promise<DailyWeek>;
    /** The redesign: the projects they run (never all of an administrator's site), each with its figures. */
    projectFigures?(userId: string, o: { now: Date; timeZone: string; companyTimeZone: string }): Promise<DailyProjectFigures[]>;
  };
  /** The week start of someone without one of their own: their primary company's, else the site's. */
  weekStartOf?: (userId: string) => Promise<number>;
  /**
   * Sends one email; throws when it can't be delivered. 'suppressed': the address is blocked after a
   * bounce or spam complaint, so nothing was sent.
   */
  send(to: string, content: EmailContent, template: string, opts?: { fromName?: string }): Promise<'sent' | 'suppressed' | void>;
  /**
   * Companies: the person's brand — their primary company's name (2+ companies), logo and sender name;
   * undefined: the site's. One email covers all their companies, grouped when there are several.
   */
  emailOptions?: (userId: string) => Promise<TemplateOptions | undefined>;
  /** False while no email provider is set up: nothing is attempted (and nothing piles up). */
  isConfigured(): boolean;
  companyTimeZone: string;
  appUrl: string;
  /** Where the server serves stored files ("/uploads/…"), for project pictures email clients can load. */
  assetUrl?: string;
  now?: () => Date;
  logger?: { info(msg: string, ctx?: Record<string, unknown>): void; warn(msg: string, ctx?: Record<string, unknown>): void };
  /**
   * When the sweep last ran, kept in the database so every server (and a restart) knows it. Without
   * it, only this server's own memory.
   */
  checks?: { record(at: Date): Promise<void>; last(): Promise<Date | null> };
  /**
   * Notification & Scheduling centre: is `day` a working day for the person (their primary company's
   * working days and holidays)? The daily email goes on working days only — the first working morning
   * covers everything since. Absent: every day.
   */
  workingDay?(userId: string, day: string): Promise<boolean>;
  /**
   * AI for the working day (Dec 2026): the person's Morning brief sentence for `day` and the prep briefs of their
   * meetings (by meeting id), when written early that morning. Absent, or a failure: the email as before.
   */
  aiBrief?(userId: string, day: string): Promise<{ sentence: string | null; prep: Record<string, string> }>;
  /** …working days late of a task (its company's calendar), for the email's "N working days late". */
  lateDays?(task: DailyTask, dueKey: string, toKey: string): number;
  /** …the companies' calendars that `lateDays` reads, loaded before an email is built. */
  prepareLateDays?(tasks: DailyTask[]): Promise<void>;
  /**
   * …the notices held for them outside working hours: `take` claims them for this email (nobody else sends
   * them meanwhile), `folded` once it went, `release` when it didn't (they go later); `peek` for a test.
   */
  held?: {
    take(userId: string, at: Date): Promise<{ id: string; title: string; body: string | null }[]>;
    peek(userId: string, at: Date): Promise<{ id: string; title: string; body: string | null }[]>;
    folded(ids: string[], at: Date): Promise<void>;
    release(ids: string[]): Promise<void>;
  };
}

/** The daily email skipped on a day off (Notification & Scheduling centre). */
export const NOT_A_WORKING_DAY = 'Not a working day: the next working morning’s email covers it.';

/** Longer than this without a check while emails are due: the server isn't checking (asleep, stopped). */
export const CHECK_LATE_MS = 5 * 60_000;

/**
 * One email's state on a day, for the administrators: OFF (turned off, nothing recorded), DUE (still
 * to come: `dueAt`), LATE (its time today has passed and it hasn't gone yet: email not set up, or the
 * server asleep), NONE (a past day with nothing recorded), else the delivery record's status.
 */
export type DailyEmailState = 'OFF' | 'DUE' | 'LATE' | 'NONE' | DailyEmailStatus;

export interface DailyEmailOverviewEmail {
  /** The person's setting now. */
  on: boolean;
  state: DailyEmailState;
  /** DUE: when it goes — that day's time, or tomorrow's for someone who joined after today's. LATE: when it was due. */
  dueAt: Date | null;
  sentAt: Date | null;
  taskCount: number;
  attempts: number;
  nextAttemptAt: Date | null;
  lastError: string | null;
}

export interface DailyEmailOverviewPerson {
  userId: string;
  name: string;
  /** Their sign-in name: the administrators' search finds people by it too. */
  username: string;
  email: string;
  /** The time zone used: their own, else the company's. */
  timeZone: string;
  ownTimeZone: boolean;
  /** 'HH:MM', in that time zone. */
  time: string;
  /** The person's calendar day shown ('YYYY-MM-DD'). */
  day: string;
  /** Their own today ('YYYY-MM-DD'): their emails can be sent for that day only. */
  today: string;
  /** Their time today has come (and they joined before it): sending now isn't ahead of their time. */
  due: boolean;
  /** 'inactive' / 'no-email': records of someone who no longer gets these emails, shown so they stay visible. */
  account: 'active' | 'inactive' | 'no-email';
  pending: DailyEmailOverviewEmail;
  completed: DailyEmailOverviewEmail;
}

export interface DailyEmailOverview {
  /** The day asked for, or null: each person's own today. */
  day: string | null;
  /** When the sweep last ran (on any server); null when it never has. */
  lastCheckedAt: Date | null;
  /**
   * The server hasn't checked for over 5 minutes (or never has) although emails are due and haven't
   * gone: the sweep isn't running (asleep, stopped). Never while email isn't set up.
   */
  checkLate: boolean;
  /** The next time any person's email is due (it may have passed: due now). */
  nextSendAt: Date | null;
  /** The latest "Send today's emails now" on this server: running (how far it has got) or finished; null: none since it started. */
  run: SendNowRun | null;
  summary: {
    /** People who get at least one email (an address, at least one turned on). */
    people: number;
    sent: number;
    skipped: number;
    failed: number;
    retrying: number;
    sending: number;
    /** Due, not sent yet: their time has passed and no attempt is recorded. */
    late: number;
    /** Still to come that day. */
    upcoming: number;
    /**
     * People "Send today's emails now" would send to: their time today has come and an email turned on
     * hasn't gone (none yet, failed, waiting for a retry). It is always about today.
     */
    toSend: number;
  };
  people: DailyEmailOverviewPerson[];
}

/**
 * How an administrator's send of one email went ('blocked': the address is blocked after a bounce or
 * spam complaint; 'not-yet': their time today hasn't come, and sending early wasn't asked for).
 */
export type ManualSendOutcome = 'sent' | 'empty' | 'blocked' | 'retry' | 'failed' | 'already-sent' | 'already-done' | 'busy' | 'off' | 'not-yet';
export interface ManualSendResult {
  kind: DailyEmailKind;
  outcome: ManualSendOutcome;
  /** Why it couldn't be sent (retry, failed). */
  error: string | null;
  /** When it went: now (sent), or the earlier send (already-sent, or a resend that failed). */
  sentAt: Date | null;
}

/** How "Send today's emails now" went, in emails. */
export interface SendNowCounts {
  sent: number;
  /** Nothing in them. */
  skipped: number;
  /** The address is blocked after a bounce or spam complaint. */
  blocked: number;
  /** Couldn't be sent (including those that will be tried again). */
  failed: number;
  /** Of those not sent, how many will be tried again. */
  retrying: number;
  /** Already sent (or skipped) today. */
  alreadyDone: number;
  /** Being sent at that moment by the server's own check. */
  sending: number;
  /** Turned off. */
  off: number;
  /** The person's time today hasn't come: theirs go at their time. */
  notYet: number;
  /** Ran into a problem on the server (the database didn't answer); the server tries them again later. */
  errors: number;
}

/** One "Send today's emails now", running or finished. */
export interface SendNowRun {
  running: boolean;
  startedAt: Date;
  finishedAt: Date | null;
  /** People with emails to send (their time has come, something not gone yet); null until the list is read. */
  total: number | null;
  /** Of those, how many are done so far. */
  done: number;
  counts: SendNowCounts;
  /** Why it stopped before the end (the list of people couldn't be read), else null. */
  error: string | null;
}

const emptyCounts = (): SendNowCounts => ({ sent: 0, skipped: 0, blocked: 0, failed: 0, retrying: 0, alreadyDone: 0, sending: 0, off: 0, notYet: 0, errors: 0 });
function countOutcome(c: SendNowCounts, outcome: ManualSendOutcome): void {
  if (outcome === 'sent') c.sent++;
  else if (outcome === 'empty') c.skipped++;
  else if (outcome === 'blocked') c.blocked++;
  else if (outcome === 'retry') {
    c.failed++;
    c.retrying++;
  } else if (outcome === 'failed') c.failed++;
  else if (outcome === 'busy') c.sending++;
  else if (outcome === 'off') c.off++;
  else if (outcome === 'not-yet') c.notYet++;
  else c.alreadyDone++;
}

/** A failed send is tried again after 5, 15 and 45 minutes; the fourth failure is final. */
export const RETRY_DELAYS_MIN = [5, 15, 45];
const MAX_ATTEMPTS = RETRY_DELAYS_MIN.length + 1;
/** A send still "SENDING" after this long was cut off (a restart mid-send) and is tried again. */
const STUCK_AFTER_MS = 15 * 60 * 1000;
/**
 * 1.22: one daily email, kept in the PENDING record (so a day that had the old pending-tasks email
 * never gets a second one). COMPLETED ("Completed yesterday") is no longer sent; its records stay.
 */
const KINDS: DailyEmailKind[] = ['PENDING'];
const TEMPLATE: Record<DailyEmailKind, string> = { PENDING: 'daily-email', COMPLETED: 'daily-completed' };
/** "Recently completed" looks back at most this many days (the last email may be long ago). */
const COMPLETED_LOOKBACK_DAYS = 7;
const ALL_PARTS = Object.fromEntries(DAILY_EMAIL_PARTS.map((p) => [p, true])) as Record<DailyEmailPart, boolean>;
/** Why an email to an address the provider reported (a hard bounce, a spam complaint) wasn't sent. */
export const BLOCKED_ADDRESS = 'Address blocked after a bounce or spam complaint.';
/** How "Send me a test" went. */
export type TestOutcome = 'sent' | 'empty' | 'blocked';
/**
 * "Send me a test": `daily` is the one email; `pending` and `completed` say the same for the apps
 * from before 1.22 (they show the two old emails).
 */
export interface TestResult {
  daily: TestOutcome;
  pending: TestOutcome;
  completed: TestOutcome;
}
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

const WEEK_STARTS = new Set([0, 1, 6]);
/** The first day of the week `day` is in, for a week that starts on `weekStart`. */
function weekStartKey(day: string, weekStart: number): string {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  return shiftDayKey(day, -((weekday - weekStart + 7) % 7));
}

/** The calendar day at `now` in a time zone. */
function localClock(now: Date, timeZone: string): { day: string } {
  return { day: zonedDayKey(now, timeZone) };
}
/** The instant someone's emails are due on a day: their time by the clocks there that day (clock changes included). */
const dueOn = (day: string, timeZone: string, time: string) => instantOf(new Date(`${day}T${time}:00.000Z`), timeZone);
/** The daily email is on while any part of it is; the old "Completed yesterday" email is never sent now. */
const isOn = (prefs: ReturnType<typeof dailyEmailPrefs>, kind: DailyEmailKind) => kind === 'PENDING' && dailyEmailOn(prefs);

/**
 * The daily email (1.22: one email; before it, two). Every minute the sweep sends whatever is due: each person's email once
 * their time (06:00 unless they chose another, in their own time zone) has come that day — so a server
 * that was asleep catches up later the same day. One record per person, day and email makes sure each
 * goes out once; it is also the delivery log. A failed send is retried (5, 15, 45 minutes), then failed.
 * An email with nothing in it isn't sent.
 *
 * Administrators can send today's emails at once (everyone's, or one person's) through the same
 * records, so a manual send counts as today's and the sweep never sends it a second time.
 */
export function createDailyEmailService(deps: DailyEmailServiceDeps) {
  const now = deps.now ?? (() => new Date());
  let warnedNotConfigured = false;
  let lastChecked: Date | null = null;
  const zoneOf = (person: DailyRecipient) => validZone(person.timeZone, deps.companyTimeZone);

  /**
   * A person's today and their time that day: `due` once it has come — unless they joined after it
   * (their first emails are the next morning's). Nothing is ever sent for them before then, except
   * when an administrator asks to send early.
   */
  function timing(person: DailyRecipient, at: Date) {
    const timeZone = zoneOf(person);
    const prefs = dailyEmailPrefs(person.prefs);
    const today = localClock(at, timeZone).day;
    const dueAt = dueOn(today, timeZone, prefs.time);
    const joinedLate = person.createdAt.getTime() > dueAt.getTime();
    return { timeZone, prefs, today, dueAt, joinedLate, due: !joinedLate && at.getTime() >= dueAt.getTime() };
  }

  /** The sweep checked at `at`: kept here and in the database (a problem writing it never stops the sweep). */
  async function noteChecked(at: Date): Promise<void> {
    lastChecked = at;
    try {
      await deps.checks?.record(at);
    } catch (err) {
      deps.logger?.warn('could not write down when the daily emails were last checked', { error: messageOf(err) });
    }
  }
  /** When the sweep last ran on any server: the later of the database's time and this server's own. */
  async function lastCheckedAt(): Promise<Date | null> {
    let stored: Date | null = null;
    try {
      stored = (await deps.checks?.last()) ?? null;
    } catch {
      /* the database didn't answer: this server's own time */
    }
    if (!stored) return lastChecked;
    return lastChecked && lastChecked > stored ? lastChecked : stored;
  }

  /** Companies: the person's brand (null: the site's; one that can't be read leaves the site's). */
  const brandOf = async (person: DailyRecipient): Promise<TemplateOptions | null> =>
    deps.emailOptions ? ((await deps.emailOptions(person.id).catch(() => undefined)) ?? null) : null;
  /** Companies: tasks in 2+ companies (their projects' main companies) are grouped under each company's name. */
  const inSeveralCompanies = (tasks: DailyTask[]) => new Set(tasks.map((t) => t.project.company?.id).filter(Boolean)).size >= 2;

  /**
   * Where "Recently completed" starts: the last daily email that went before `day` — so nothing is
   * missed or shown twice — else the start of yesterday; never more than a week back. The day the old
   * "Completed yesterday" email went too, it covered only up to that day's start: from there.
   */
  async function completedSince(person: DailyRecipient, day: string, timeZone: string): Promise<Date> {
    const floor = zonedStartOfDay(shiftDayKey(day, -COMPLETED_LOOKBACK_DAYS), timeZone);
    const last = await deps.repo.lastSent(person.id, 'PENDING', day).catch(() => null);
    if (!last) return zonedStartOfDay(shiftDayKey(day, -1), timeZone);
    const old = await deps.repo.find(person.id, last.day, 'COMPLETED').catch(() => null);
    const start = old?.status === 'SENT' ? zonedStartOfDay(last.day, timeZone) : last.sentAt;
    const since = start < last.sentAt ? start : last.sentAt;
    return since > floor ? since : floor;
  }

  /** 1.22: the upgrade day — someone who already got today's old "Completed yesterday" email gets no second one. */
  const UPGRADE_NOTE = 'Already got today’s “Completed yesterday” email (before the one daily email).';
  async function hadOldEmailToday(userId: string, day: string): Promise<boolean> {
    return (await deps.repo.find(userId, day, 'COMPLETED').catch(() => null))?.status === 'SENT';
  }

  /**
   * The person's daily email as of `at` (null: nothing in it). `test`: "Send me a test" —
   * with every part turned off it shows them the whole email.
   */
  async function build(kind: DailyEmailKind, person: DailyRecipient, at: Date, o: { test?: boolean; peekHeld?: boolean } = {}): Promise<{ count: number; content: EmailContent | null; fromName?: string; heldIds?: string[] }> {
    if (kind !== 'PENDING') return { count: 0, content: null };
    const timeZone = zoneOf(person);
    // The person's day as it is now (not the record's): a retry after midnight is about the new day,
    // as its date and counts are.
    const day = localClock(at, timeZone).day;
    const prefs = dailyEmailPrefs(person.prefs);
    const parts = o.test && !dailyEmailOn(prefs) ? ALL_PARTS : prefs;
    const brand = await brandOf(person);
    const sender = brand?.fromName ? { fromName: brand.fromName } : {};
    const since = parts.completed ? await completedSince(person, day, timeZone) : at;
    // Their week: their own week start, else their company's (else the site's).
    const weekStart = person.weekStart != null && WEEK_STARTS.has(person.weekStart) ? person.weekStart : ((await deps.weekStartOf?.(person.id).catch(() => 0)) ?? 0);
    const firstDay = weekStartKey(day, weekStart);
    const wantWeek = (parts.week || parts.glance) && deps.tasks.weekFigures;
    const weekRange = {
      // Due dates a day either side (a due time is read in their zone; the email keeps those in their week).
      dueFrom: new Date(`${shiftDayKey(firstDay, -1)}T00:00:00.000Z`),
      dueTo: new Date(`${shiftDayKey(firstDay, 8)}T00:00:00.000Z`),
      // The trend's 14 days (the week's start is never further back).
      doneFrom: zonedStartOfDay(shiftDayKey(day, -14), timeZone),
      now: at,
    };
    const [tasks, awaitingApproval, plainMeetings, completed, managed, week, projects, aiBrief] = await Promise.all([
      deps.tasks.pending(person.id),
      deps.tasks.awaitingApproval?.(person.id) ?? Promise.resolve(0),
      parts.schedule && deps.tasks.meetingsBetween ? deps.tasks.meetingsBetween(person.id, zonedStartOfDay(day, timeZone), zonedStartOfDay(shiftDayKey(day, 1), timeZone)) : Promise.resolve([]),
      parts.completed ? deps.tasks.completedBetween(person.id, since, at) : Promise.resolve([]),
      parts.managed && deps.tasks.managed ? deps.tasks.managed(person.id, at) : Promise.resolve([]),
      wantWeek ? deps.tasks.weekFigures!(person.id, weekRange) : Promise.resolve(null),
      parts.projects && deps.tasks.projectFigures ? deps.tasks.projectFigures(person.id, { now: at, timeZone, companyTimeZone: deps.companyTimeZone }) : Promise.resolve([]),
      deps.aiBrief ? deps.aiBrief(person.id, day).catch(() => null) : Promise.resolve(null),
    ]);
    // AI for the working day: each meeting's prep brief beside it, when written.
    const meetings = aiBrief ? plainMeetings.map((m) => (aiBrief.prep[m.id] ? { ...m, prep: aiBrief.prep[m.id] } : m)) : plainMeetings;
    // Notification & Scheduling: the notices held overnight fold in ("While you were away"; a test or a preview
    // shows them but leaves them), and overdue counts working days (each task's company's calendar).
    const peekOnly = o.test || o.peekHeld;
    const held = deps.held ? await (peekOnly ? deps.held.peek(person.id, at) : deps.held.take(person.id, at)).catch(() => []) : [];
    const taken = !peekOnly && held.length ? held.map((h) => h.id) : [];
    // Taken for this email: if it can't even be built, they are let go again (sent later, never left taken).
    const letGoTaken = async () => {
      if (taken.length) await deps.held?.release(taken).catch(() => {});
    };
    if (deps.prepareLateDays) await deps.prepareLateDays([...tasks, ...completed, ...managed]).catch(() => {});
    let content: EmailContent | null;
    try {
      content = dailyEmail(
      {
        name: person.name,
        timeZone,
        // Board days (tasks waiting for a later day) are the company's days.
        companyTimeZone: deps.companyTimeZone,
        now: at,
        appUrl: deps.appUrl,
        assetUrl: deps.assetUrl,
        time: prefs.time,
        weekStart,
        parts,
        tasks,
        meetings,
        completed,
        completedSince: since,
        awaitingApproval,
        managed,
        week,
        projects,
        groupByCompany: inSeveralCompanies([...tasks, ...managed, ...completed]),
        ...(deps.lateDays ? { lateDays: deps.lateDays } : {}),
        ...(held.length ? { held } : {}),
        ...(aiBrief?.sentence ? { brief: aiBrief.sentence } : {}),
      },
      // In the person's language (an Arabic reader's email is in Arabic, right to left); English exactly as before.
      person.locale === 'ar' ? { ...(brand ?? {}), locale: 'ar' } : (brand ?? undefined),
    );
    } catch (err) {
      await letGoTaken();
      throw err;
    }
    // The delivery log's task count: today's open tasks — not handed in, not waiting for a later start day
    // (Coming up; board days are the company's days).
    return {
      count: tasks.filter((t) => !t.waitingSince && !isWaitingTask({ boardDate: t.boardDate ?? null, completedAt: t.completedAt }, deps.companyTimeZone, at)).length,
      content,
      ...sender,
      ...(taken.length ? { heldIds: taken } : {}),
    };
  }

  /** Sends a built email (with the company's sender name when it has one; as before without). */
  const sendBuilt = (to: string, built: { content: EmailContent; fromName?: string }, template: string) =>
    built.fromName ? deps.send(to, built.content, template, { fromName: built.fromName }) : deps.send(to, built.content, template);

  interface Attempted {
    status: 'SENT' | 'SKIPPED' | 'RETRY' | 'FAILED';
    error: string | null;
    sentAt: Date | null;
    /** Not sent: the address is blocked after a bounce or spam complaint. */
    blocked?: boolean;
  }

  /**
   * Emails that went but whose record couldn't be written (the database didn't answer): written at the
   * next check — meanwhile their record is never taken again, so they are never sent a second time.
   */
  const unrecorded = new Map<string, { taken: DailyEmailRecord; patch: DailyEmailFinish }>();

  /** Writes down how an attempt went, for an email that may have gone: never throws. */
  async function recordSent(taken: DailyEmailRecord, patch: DailyEmailFinish): Promise<void> {
    try {
      if (!(await deps.repo.finish(taken, patch))) {
        deps.logger?.warn('daily task email: its record was taken by another send meanwhile', { userId: taken.userId, kind: taken.kind, day: taken.day });
      }
    } catch (err) {
      unrecorded.set(taken.id, { taken, patch });
      deps.logger?.warn('daily task email went, but writing that down failed; it is written at the next check', { userId: taken.userId, kind: taken.kind, day: taken.day, error: messageOf(err) });
    }
  }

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

  /**
   * Sends a taken (SENDING) row and records how it went. An email that went before (`sentAt`: a resend,
   * or a resend cut off part-way) stays counted as sent whatever happens — a failure is noted, never
   * retried by the sweep. `manual`: an administrator's try; one that fails while the email waits for an
   * automatic retry (`before` was RETRY) leaves those retries as they were. The send and the writing
   * down are apart: an email that went is never retried because writing it down failed.
   */
  async function attempt(taken: DailyEmailRecord, person: DailyRecipient, opts: { manual?: boolean; before?: DailyEmailRecord | null } = {}): Promise<Attempted> {
    const again = taken.sentAt !== null;
    const at = now();
    const finish = (patch: DailyEmailFinish) => deps.repo.finish(taken, patch);

    const failed = async (err: unknown): Promise<Attempted> => {
      const error = messageOf(err);
      if (again) {
        await finish({ status: 'SENT', nextAttemptAt: null, lastError: error });
        return { status: 'FAILED', error, sentAt: taken.sentAt };
      }
      if (opts.manual && opts.before?.status === 'RETRY') {
        await finish({ status: 'RETRY', attempts: opts.before.attempts, nextAttemptAt: opts.before.nextAttemptAt, lastError: error });
        return { status: 'RETRY', error, sentAt: null };
      }
      if (taken.attempts >= MAX_ATTEMPTS) {
        await finish({ status: 'FAILED', lastError: error, nextAttemptAt: null });
        deps.logger?.warn('daily task email failed for good', { userId: taken.userId, kind: taken.kind, day: taken.day, error });
        return { status: 'FAILED', error, sentAt: null };
      }
      const delay = RETRY_DELAYS_MIN[taken.attempts - 1]!;
      await finish({ status: 'RETRY', lastError: error, nextAttemptAt: new Date(at.getTime() + delay * 60_000) });
      return { status: 'RETRY', error, sentAt: null };
    };
    /** Nothing goes (turned off, no address, nothing in it, a blocked address). */
    const skipped = async (error: string | null): Promise<Attempted> => {
      if (again) await recordSent(taken, { status: 'SENT', nextAttemptAt: null, ...(error ? { lastError: error } : {}) });
      else await finish({ status: 'SKIPPED', taskCount: 0, nextAttemptAt: null, lastError: error });
      return { status: 'SKIPPED', error, sentAt: again ? taken.sentAt : null, ...(error === BLOCKED_ADDRESS ? { blocked: true } : {}) };
    };

    let built: { count: number; content: EmailContent | null; fromName?: string; heldIds?: string[] } = { count: 0, content: null };
    // Held notices taken for an email that didn't go are let go again (the next email, or their own email).
    const letGo = () => (built.heldIds?.length ? deps.held?.release(built.heldIds).catch(() => {}) : undefined);
    try {
      if (person.email && isOn(dailyEmailPrefs(person.prefs), taken.kind)) built = await build(taken.kind, person, at);
    } catch (err) {
      return failed(err);
    }
    if (!person.email || !built.content) {
      await letGo();
      return skipped(null); // turned off since it was due, or nothing in it
    }
    let result: 'sent' | 'suppressed' | void;
    try {
      result = await sendBuilt(person.email, { content: built.content, fromName: built.fromName }, TEMPLATE[taken.kind]);
    } catch (err) {
      await letGo();
      return failed(err);
    }
    if (result === 'suppressed') {
      await letGo();
      return skipped(BLOCKED_ADDRESS);
    }
    await recordSent(taken, { status: 'SENT', taskCount: built.count, sentAt: at, nextAttemptAt: null, lastError: null });
    if (built.heldIds?.length) await deps.held?.folded(built.heldIds, at).catch(() => {});
    return { status: 'SENT', error: null, sentAt: at };
  }

  async function runSweep(): Promise<Record<'SENT' | 'SKIPPED' | 'RETRY' | 'FAILED', number>> {
    const tally = { SENT: 0, SKIPPED: 0, RETRY: 0, FAILED: 0 };
    const count = (s: Attempted['status']) => {
      tally[s]++;
    };
    const at = now();
    await writeUnrecorded();
    // Written as it starts: a sweep busy sending for minutes is still checking.
    await noteChecked(at);
    if (!deps.isConfigured()) {
      if (!warnedNotConfigured) deps.logger?.warn('Daily task emails are waiting: email sending is not set up on this server');
      warnedNotConfigured = true;
      return tally;
    }
    warnedNotConfigured = false;

    for (const person of await deps.people.list()) {
      if (!person.email) continue;
      // Their time today hasn't come (or they joined after it: they start the morning after).
      const { prefs, today, due } = timing(person, at);
      if (!due) continue;
      for (const kind of KINDS) {
        if (!isOn(prefs, kind)) continue;
        const row = await deps.repo.claim(person.id, today, kind);
        if (!row) continue;
        // Notification & Scheduling: working days only (recorded as skipped, so the log says why).
        if (deps.workingDay && !(await deps.workingDay(person.id, today).catch(() => true))) {
          await deps.repo.finish(row, { status: 'SKIPPED', taskCount: 0, nextAttemptAt: null, lastError: NOT_A_WORKING_DAY });
          count('SKIPPED');
          continue;
        }
        if (kind === 'PENDING' && (await hadOldEmailToday(person.id, today))) {
          await deps.repo.finish(row, { status: 'SKIPPED', taskCount: 0, nextAttemptAt: null, lastError: UPGRADE_NOTE });
          count('SKIPPED');
          continue;
        }
        count((await attempt(row, person)).status);
      }
    }

    for (const due of await deps.repo.dueForRetry(at, new Date(at.getTime() - STUCK_AFTER_MS))) {
      if (unrecorded.has(due.id)) continue; // it went: only writing that down is still to do
      const taken = await deps.repo.retake(due);
      if (!taken) continue;
      const person = await deps.people.find(taken.userId);
      if (!person) {
        await deps.repo.finish(taken, { status: taken.sentAt ? 'SENT' : 'SKIPPED', ...(taken.sentAt ? {} : { taskCount: 0 }), nextAttemptAt: null, lastError: 'The account is no longer active.' });
        count('SKIPPED');
        continue;
      }
      count((await attempt(taken, person)).status);
    }
    if (tally.SENT || tally.RETRY || tally.FAILED) deps.logger?.info('daily task emails', tally);
    return tally;
  }

  /**
   * "Send me a test": the person's daily email now, as it would be built for them now (every part when
   * they turned them all off) — not counted as today's. 'empty': nothing in it, so not sent;
   * 'blocked': the address is blocked after a bounce or spam complaint, so nothing was sent.
   */
  async function sendTest(userId: string): Promise<TestResult> {
    const person = await deps.people.find(userId);
    if (!person?.email) throw new Error('Your account has no email address.');
    const at = now();
    const { content, fromName } = await build('PENDING', person, at, { test: true });
    let outcome: TestOutcome = 'empty';
    if (content) outcome = (await sendBuilt(person.email, { content, fromName }, `${TEMPLATE.PENDING}-test`)) === 'suppressed' ? 'blocked' : 'sent';
    return { daily: outcome, pending: outcome, completed: outcome };
  }

  const OUTCOME: Record<Attempted['status'], ManualSendOutcome> = { SENT: 'sent', SKIPPED: 'empty', RETRY: 'retry', FAILED: 'failed' };

  /**
   * An administrator's send of one person's email for `day` (their today), through the same record as
   * the sweep: a new one is claimed; a failed or retrying one is taken again; a skipped one too when
   * `retrySkipped`; a sent one only for a `resend`. One being sent right now is left alone. Never an
   * email the person turned off, and nothing before their time (`notYet`) but a resend.
   */
  async function sendOne(
    person: DailyRecipient,
    day: string,
    kind: DailyEmailKind,
    opts: { resend: boolean; retrySkipped: boolean; notYet?: boolean },
  ): Promise<ManualSendResult> {
    const result = (outcome: ManualSendOutcome, error: string | null = null, sentAt: Date | null = null): ManualSendResult => ({ kind, outcome, error, sentAt });
    if (!isOn(dailyEmailPrefs(person.prefs), kind)) return result('off');
    // Before their time today: only one that already went can be resent (or it says it went).
    if (opts.notYet && (await deps.repo.find(person.id, day, kind))?.status !== 'SENT') return result('not-yet');
    let row = await deps.repo.claim(person.id, day, kind);
    let before: DailyEmailRecord | null = null;
    if (!row) {
      before = await deps.repo.find(person.id, day, kind);
      if (!before || before.status === 'SENDING') return result('busy');
      if (before.status === 'SENT' && !opts.resend) return result('already-sent', null, before.sentAt);
      if (before.status === 'SKIPPED' && !opts.retrySkipped) return result('already-done');
      row = await deps.repo.retake(before);
      if (!row) return result('busy'); // someone else took it a moment ago
    }
    const done = await attempt(row, person, { manual: true, before });
    return result(done.blocked ? 'blocked' : OUTCOME[done.status], done.error, done.sentAt);
  }

  /** The latest "Send today's emails now" on this server (one runs at a time), for the overview. */
  let latestRun: SendNowRun | null = null;
  const snapshot = (run: SendNowRun): SendNowRun => ({ ...run, counts: { ...run.counts } });

  /**
   * "Send today's emails now": everyone's emails for their today whose time has come — each one turned
   * on that hasn't gone yet (none, failed or waiting for a retry). Never ahead of a person's time (late
   * in the company's evening it would be the next day's in their night): theirs go at their time. Ones
   * already sent, or skipped because they had nothing in them, are left as they are.
   *
   * It starts at once and runs in the background (one at a time on this server: pressing again while it
   * runs starts nothing new); how far it has got is in the overview. A problem with one email is noted
   * and the rest go on. `onFinish` is called once at the end, with the counts so far.
   */
  function startSendNow(opts: { onFinish?: (run: SendNowRun) => void | Promise<void> } = {}): { started: boolean; run: SendNowRun; finished: Promise<SendNowRun> } {
    if (latestRun?.running) return { started: false, run: snapshot(latestRun), finished: Promise.resolve(snapshot(latestRun)) };
    const run: SendNowRun = { running: true, startedAt: now(), finishedAt: null, total: null, done: 0, counts: emptyCounts(), error: null };
    latestRun = run;
    const finished = (async () => {
      try {
        await sendEveryone(run);
      } catch (err) {
        run.error = messageOf(err);
        deps.logger?.warn('"Send today’s emails now" stopped early', { error: run.error });
      } finally {
        run.finishedAt = now();
        run.running = false;
      }
      try {
        await opts.onFinish?.(snapshot(run));
      } catch {
        /* the emails stand */
      }
      return snapshot(run);
    })();
    return { started: true, run: snapshot(run), finished };
  }

  async function sendEveryone(run: SendNowRun): Promise<void> {
    const at = run.startedAt;
    const c = run.counts;
    const plans = (await deps.people.list()).filter((p) => p.email).map((person) => ({ person, ...timing(person, at) }));
    const rows = new Map((await deps.repo.forDays([...new Set(plans.map((p) => p.today))])).map((r) => [`${r.userId}|${r.day}|${r.kind}`, r] as const));
    const todo: Array<{ person: DailyRecipient; today: string; kinds: DailyEmailKind[] }> = [];
    for (const { person, prefs, today, due } of plans) {
      const kinds: DailyEmailKind[] = [];
      for (const kind of KINDS) {
        const row = rows.get(`${person.id}|${today}|${kind}`);
        const oldToday = kind === 'PENDING' && rows.get(`${person.id}|${today}|COMPLETED`)?.status === 'SENT';
        if (!isOn(prefs, kind)) c.off++;
        else if (!row && oldToday) c.alreadyDone++; // the upgrade day: today's old email went
        else if (!due) c.notYet++; // theirs go at their time, by the sweep
        else if (!row || row.status === 'FAILED' || row.status === 'RETRY') kinds.push(kind);
        else if (row.status === 'SENDING') c.sending++; // the sweep is sending it right now
        else c.alreadyDone++;
      }
      if (kinds.length) todo.push({ person, today, kinds });
    }
    run.total = todo.length;
    for (const { person, today, kinds } of todo) {
      for (const kind of kinds) {
        try {
          const { outcome } = await sendOne(person, today, kind, { resend: false, retrySkipped: false });
          countOutcome(c, outcome);
        } catch (err) {
          // One email's problem (the database didn't answer): noted; the sweep picks it up later.
          c.errors++;
          deps.logger?.warn('"Send today’s emails now": one email ran into a problem', { userId: person.id, kind, error: messageOf(err) });
        }
      }
      run.done++;
    }
  }

  /**
   * One person's emails for their today, now (or just `kind`). One that already went is sent again only
   * with `resend` (the same record: one more attempt, a new sent time). One skipped earlier is tried
   * again (there may be something in it now). Before their time today only with `early` ('not-yet'
   * otherwise). Null: not an active person with an email address.
   */
  async function sendFor(userId: string, opts: { kind?: DailyEmailKind; resend?: boolean; early?: boolean } = {}) {
    const person = await deps.people.find(userId);
    if (!person?.email) return null;
    const { prefs, today, due } = timing(person, now());
    const results: ManualSendResult[] = [];
    for (const kind of opts.kind ? [opts.kind] : KINDS) {
      results.push(await sendOne(person, today, kind, { resend: opts.resend === true, retrySkipped: true, notYet: !due && opts.early !== true }));
    }
    return { userId: person.id, name: person.name, email: person.email, day: today, time: prefs.time, results };
  }

  /**
   * The email as it would be sent now — its subject and plain text, built from the person's tasks as
   * they are now (the server keeps no copy of sent emails). Null: not an active person with an address.
   */
  async function preview(userId: string, kind: DailyEmailKind) {
    const person = await deps.people.find(userId);
    if (!person?.email) return null;
    const at = now();
    const { day } = localClock(at, zoneOf(person));
    // An administrator's look at someone's email: their held notices are shown, never taken (seam review I-1).
    const { count, content } = await build(kind, person, at, { peekHeld: true });
    return {
      userId: person.id,
      name: person.name,
      email: person.email,
      kind,
      day,
      on: isOn(dailyEmailPrefs(person.prefs), kind),
      subject: content?.subject ?? null,
      text: content?.text ?? null,
      taskCount: content ? count : 0,
      empty: !content,
    };
  }

  /**
   * "Preview my email" (System settings → Daily emails): the person's own email as it would be built
   * now — every part when they turned them all off, as "Send me a test" — with its HTML, for their own
   * eyes. Nothing is sent or recorded; it works without an email address or email being set up.
   * Null: not an active person.
   */
  async function previewOwn(userId: string): Promise<{ subject: string | null; html: string | null; text: string | null; empty: boolean } | null> {
    const person = await deps.people.find(userId);
    if (!person) return null;
    const { content } = await build('PENDING', person, now(), { test: true });
    return content ? { subject: content.subject, html: content.html, text: content.text, empty: false } : { subject: null, html: null, text: null, empty: true };
  }

  /**
   * A day for the administrators: everyone with an email address, their time and time zone, and each
   * email's state; the day's numbers; when the server last checked and when the next email is due.
   * `day` is each person's own calendar day ('YYYY-MM-DD'); left out, each person's today. Records of
   * someone who no longer gets these emails (no longer active, no address now) are shown too.
   */
  async function overview(day?: string): Promise<DailyEmailOverview> {
    const at = now();
    const everyone = await deps.people.list();
    const people = everyone.filter((p): p is DailyRecipient & { email: string } => Boolean(p.email));
    const local = people.map((person) => ({ person, ...timing(person, at) }));
    const days = new Set(local.map((l) => l.today));
    if (day) days.add(day);
    const records = await deps.repo.forDays([...days]);
    const rows = new Map(records.map((r) => [`${r.userId}|${r.day}|${r.kind}`, r] as const));
    const rowOf = (userId: string, d: string, kind: DailyEmailKind) => rows.get(`${userId}|${d}|${kind}`) ?? null;

    const summary = { people: 0, sent: 0, skipped: 0, failed: 0, retrying: 0, sending: 0, late: 0, upcoming: 0, toSend: 0 };
    let nextSendAt: Date | null = null;
    let dueNotSent = false;
    const out: DailyEmailOverviewPerson[] = [];
    const blank = (on: boolean, state: DailyEmailState, dueAt: Date | null = null): DailyEmailOverviewEmail => ({
      on, state, dueAt, sentAt: null, taskCount: 0, attempts: 0, nextAttemptAt: null, lastError: null,
    });
    const fromRow = (on: boolean, row: DailyEmailRecord): DailyEmailOverviewEmail => ({
      ...blank(on, row.status), sentAt: row.sentAt, taskCount: row.taskCount, attempts: row.attempts, nextAttemptAt: row.nextAttemptAt, lastError: row.lastError,
    });
    const STATE_COUNT: Partial<Record<DailyEmailState, keyof typeof summary>> = {
      SENT: 'sent', SKIPPED: 'skipped', FAILED: 'failed', RETRY: 'retrying', SENDING: 'sending', LATE: 'late',
    };
    const tally = (e: DailyEmailOverviewEmail) => {
      const key = STATE_COUNT[e.state];
      if (key) summary[key]++;
    };

    for (const { person, timeZone, prefs, today, dueAt, joinedLate, due } of local) {
      const shown = day ?? today;
      const tomorrow = dueOn(shiftDayKey(today, 1), timeZone, prefs.time);
      // Someone who joined after today's time gets their first emails tomorrow (as the sweep does).
      const todayDue = joinedLate ? tomorrow : dueAt;
      const email = (kind: DailyEmailKind): DailyEmailOverviewEmail => {
        const on = isOn(prefs, kind);
        const row = rowOf(person.id, shown, kind);
        if (row) return fromRow(on, row);
        if (!on) return blank(false, 'OFF');
        if (shown < today) return blank(true, 'NONE');
        if (shown > today) return blank(true, 'DUE', dueOn(shown, timeZone, prefs.time));
        return blank(true, due ? 'LATE' : 'DUE', todayDue);
      };
      const entry: DailyEmailOverviewPerson = {
        userId: person.id,
        name: person.name,
        username: person.username,
        email: person.email,
        timeZone,
        ownTimeZone: Boolean(person.timeZone) && timeZone === person.timeZone,
        time: prefs.time,
        day: shown,
        today,
        due,
        account: 'active',
        pending: email('PENDING'),
        completed: email('COMPLETED'),
      };
      out.push(entry);

      const kindsOn = KINDS.filter((k) => isOn(prefs, k));
      if (kindsOn.length) summary.people++;
      for (const e of [entry.pending, entry.completed]) {
        tally(e);
        // Still to come that day (not someone's first emails tomorrow).
        if (e.state === 'DUE' && !(shown === today && joinedLate)) summary.upcoming++;
      }
      // "Send now" and the next send are about today, whichever day is shown.
      const todayRows = kindsOn.map((k) => rowOf(person.id, today, k));
      if (due && todayRows.some((r) => !r || r.status === 'FAILED' || r.status === 'RETRY')) summary.toSend++;
      if (due && todayRows.some((r) => !r)) dueNotSent = true;
      for (const r of todayRows) {
        // Not sent yet: today's time (passed: due now); waiting for a retry: that try; else tomorrow's.
        const next = !r ? todayDue : r.status === 'RETRY' && r.nextAttemptAt ? r.nextAttemptAt : tomorrow;
        if (!nextSendAt || next < nextSendAt) nextSendAt = next;
      }
    }

    // Records of people who no longer get these emails stay visible: no Send, no Preview.
    const shownIds = new Set(out.map((p) => p.userId));
    const known = new Map(everyone.map((p) => [p.id, p] as const));
    const others = new Map<string, DailyEmailDayRow[]>();
    for (const r of records) if (!shownIds.has(r.userId)) others.set(r.userId, [...(others.get(r.userId) ?? []), r]);
    for (const [userId, theirs] of others) {
      const first = theirs[0]!;
      const stillHere = known.get(userId);
      const ownZone = stillHere?.timeZone ?? first.timeZone ?? null;
      const timeZone = validZone(ownZone, deps.companyTimeZone);
      const today = localClock(at, timeZone).day;
      const shown = day ?? today;
      const of = (kind: DailyEmailKind) => theirs.find((r) => r.day === shown && r.kind === kind) ?? null;
      if (!of('PENDING') && !of('COMPLETED')) continue;
      const prefs = stillHere ? dailyEmailPrefs(stillHere.prefs) : null;
      const email = (kind: DailyEmailKind) => {
        const row = of(kind);
        const on = prefs ? isOn(prefs, kind) : false;
        return row ? fromRow(on, row) : blank(on, 'NONE');
      };
      const entry: DailyEmailOverviewPerson = {
        userId,
        name: stillHere?.name ?? first.userName,
        username: stillHere?.username ?? first.username,
        email: first.email,
        timeZone,
        ownTimeZone: Boolean(ownZone) && timeZone === ownZone,
        time: prefs?.time ?? '',
        day: shown,
        today,
        due: false,
        account: stillHere ? 'no-email' : 'inactive',
        pending: email('PENDING'),
        completed: email('COMPLETED'),
      };
      out.push(entry);
      tally(entry.pending);
      tally(entry.completed);
    }

    out.sort((a, b) => a.name.localeCompare(b.name) || a.email.localeCompare(b.email));
    const checked = await lastCheckedAt();
    const checkLate = deps.isConfigured() && dueNotSent && (!checked || at.getTime() - checked.getTime() > CHECK_LATE_MS);
    return { day: day ?? null, lastCheckedAt: checked, checkLate, nextSendAt, run: latestRun ? snapshot(latestRun) : null, summary, people: out };
  }

  /**
   * Notification & Scheduling centre: will the person's daily email still go today (so the notices held
   * for them overnight wait to fold into it)? Yes while today is a working day for them, their email is
   * on and hasn't gone, and its time is still to come (or came less than half an hour ago).
   */
  async function pendingToday(userId: string, at: Date = now()): Promise<boolean> {
    if (!deps.isConfigured()) return false;
    const person = await deps.people.find(userId);
    if (!person?.email) return false;
    const t = timing(person, at);
    if (!isOn(t.prefs, 'PENDING') || t.joinedLate) return false;
    if (deps.workingDay && !(await deps.workingDay(userId, t.today).catch(() => true))) return false;
    const row = await deps.repo.find(userId, t.today, 'PENDING');
    if (row && row.status !== 'SENDING' && row.status !== 'RETRY') return false;
    return !!row || at.getTime() < t.dueAt.getTime() + 30 * 60_000;
  }

  return { runSweep, sendTest, startSendNow, sendFor, preview, previewOwn, overview, lastCheckedAt, pendingToday };
}

export type DailyEmailService = ReturnType<typeof createDailyEmailService>;
