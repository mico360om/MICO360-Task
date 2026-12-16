import { z } from 'zod';
import { zonedDay, zonedInstant } from '../../lib/working-days';
import { STOP_WORDS } from './sms-plan';
import type { SmsTaskFacts } from './sms-service';
import type { SmsRow } from './sms-store';
import type { Lang } from '../../lib/i18n-core';
import { meetingSmsText, roomApprovalSmsText, taskApprovalSmsText, urgentOverdueSmsText, type ExtraSmsKind } from './sms-text';

/**
 * More SMS (owner, approved 12 Dec 2026): five new kinds beside the Super Urgent task alerts — a meeting starting soon,
 * the sign-in code, an approval waiting too long, an overdue Urgent task and system alerts to administrators. Each one
 * goes through the same outbox as the task alerts (rows with dedupe keys, claims, retries, quiet hours and Pause, the
 * allowed countries, one SMS per subject per person per hour, the backup phone, the SMS log, usage and the export).
 *
 * System Settings → SMS → "What sends an SMS": one switch per kind. New kinds start off, except the sign-in code (on,
 * but only while SMS itself is on). The person's own SMS switch and number still apply, and each person has their own
 * switch per kind (on unless they turn it off); system alerts go to administrators only.
 *
 * This file is pure: what to send and when, and why a waiting message must not go any more. The database reads are in
 * prisma-sms-kind-facts.ts; the sweep in sms-service.ts calls these.
 */

export const SMS_KINDS_KEY = 'sms.kinds';
export const APPROVAL_HOURS = [4, 8, 24, 48] as const;
export type ApprovalHours = (typeof APPROVAL_HOURS)[number];

export interface SmsKindSettings {
  meeting: boolean;
  signIn: boolean;
  approval: boolean;
  urgentOverdue: boolean;
  system: boolean;
  /** Automatic rules (16 Dec 2026): texts sent by a rule's "Send SMS / WhatsApp" action (off until turned on). */
  rule: boolean;
  /** "Remind the approver by SMS after 4 / 8 / 24 / 48 hours" (working hours: see planApprovalSms). */
  approvalHours: ApprovalHours;
}

export const DEFAULT_SMS_KIND_SETTINGS: SmsKindSettings = { meeting: false, signIn: true, approval: false, urgentOverdue: false, system: false, rule: false, approvalHours: 24 };

export const smsKindSettingsSchema = z
  .object({
    meeting: z.boolean(),
    signIn: z.boolean(),
    approval: z.boolean(),
    urgentOverdue: z.boolean(),
    system: z.boolean(),
    /** Optional so a page saved before rule texts existed still saves (left out: as it was). */
    rule: z.boolean().optional(),
    approvalHours: z.union(APPROVAL_HOURS.map((h) => z.literal(h)) as unknown as [z.ZodLiteral<4>, z.ZodLiteral<8>, z.ZodLiteral<24>, z.ZodLiteral<48>]),
  })
  .strict();

/** What is saved, read leniently (a missing or odd value takes its default). */
export function readKindSettings(raw: unknown): SmsKindSettings {
  let v = raw;
  // MariaDB keeps JSON as text: it may come back as a string.
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      v = null;
    }
  }
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const bool = (k: keyof SmsKindSettings) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : (DEFAULT_SMS_KIND_SETTINGS[k] as boolean));
  const hours = (APPROVAL_HOURS as readonly number[]).includes(o.approvalHours as number) ? (o.approvalHours as ApprovalHours) : DEFAULT_SMS_KIND_SETTINGS.approvalHours;
  return { meeting: bool('meeting'), signIn: bool('signIn'), approval: bool('approval'), urgentOverdue: bool('urgentOverdue'), system: bool('system'), rule: bool('rule'), approvalHours: hours };
}

/** The administrator's switch for a kind. */
export function kindOn(kind: ExtraSmsKind, s: SmsKindSettings): boolean {
  return { MEETING: s.meeting, SIGNIN: s.signIn, APPROVAL: s.approval, URGENT_OVERDUE: s.urgentOverdue, SYSTEM: s.system, RULE: s.rule }[kind];
}

/** A person's own switches (on by default). */
export interface PersonKindSwitches {
  smsMeeting: boolean;
  smsApproval: boolean;
  smsUrgentOverdue: boolean;
  smsSystem: boolean;
  /** Texts from automatic rules (16 Dec 2026). */
  smsRule: boolean;
}
export const DEFAULT_PERSON_KINDS: PersonKindSwitches = { smsMeeting: true, smsApproval: true, smsUrgentOverdue: true, smsSystem: true, smsRule: true };

/** The person's own switch for a kind (the sign-in code has none: choosing "SMS" for it is the switch). */
export function personKindOn(kind: ExtraSmsKind, p: Partial<PersonKindSwitches> | undefined): boolean {
  const k = { ...DEFAULT_PERSON_KINDS, ...(p ?? {}) };
  return { MEETING: k.smsMeeting, SIGNIN: true, APPROVAL: k.smsApproval, URGENT_OVERDUE: k.smsUrgentOverdue, SYSTEM: k.smsSystem, RULE: k.smsRule }[kind];
}

/** One message to make (the sweep checks the person, the number's country and the limits). */
export interface PlannedExtra {
  dedupeKey: string;
  kind: ExtraSmsKind;
  userId: string;
  taskId: string | null;
  refId: string | null;
  refAt: Date | null;
  dueDay: string | null;
  /** The text in English (kept for a person whose language is English, and when no language lookup is given). */
  text: string;
  /** Arabic version (Dec 2026): the same text in the recipient's language (the sweep asks for theirs). */
  textIn?: (lang: Lang) => string;
}

/** A source of one kind: what is due now, and why waiting messages must not go any more (row id → reason). */
export interface SmsExtraSource {
  kind: ExtraSmsKind;
  plan(at: Date, settings: SmsKindSettings): Promise<PlannedExtra[]>;
  stop(rows: SmsRow[], at: Date): Promise<Map<string, string>>;
  /** Given the sweep's task facts at start (a source that checks tasks). */
  useFacts?(f: (ids: string[]) => Promise<Map<string, SmsTaskFacts>>): void;
}

export const EXTRA_STOP_WORDS = {
  kindOff: 'This kind of SMS was switched off by an administrator.',
  personKindOff: 'The person turned this kind of SMS off.',
  meetingGone: 'The meeting was deleted.',
  meetingCancelled: 'The meeting was cancelled.',
  meetingMoved: 'The meeting moved to another time.',
  meetingStarted: 'The meeting already started.',
  declined: 'The person declined the meeting.',
  notInvited: 'The person is no longer invited.',
} as const;

// ---- 1. Meeting starting soon ----

/** 15 minutes before a meeting starts. */
export const MEETING_LEAD_MS = 15 * 60 * 1000;

export interface MeetingFacts {
  id: string;
  title: string;
  startAt: Date;
  /** DRAFT | SCHEDULED | IN_PROGRESS | COMPLETED | CANCELLED */
  status: string;
  deleted: boolean;
  /** The meeting's own time zone (else the company's). */
  timeZone: string;
  /** "Room 2", "Online", the typed place; null: none. */
  where: string | null;
  organizerId: string;
  /** Staff who accepted the invitation. */
  acceptedIds: string[];
  /** Staff who declined (the organizer too, when they did). */
  declinedIds: string[];
}

export const meetingRef = (id: string) => `meeting:${id}`;
export const meetingLinkOf = (appUrl: string, id: string) => `${appUrl.replace(/\/+$/, '')}/meetings/${encodeURIComponent(id)}`;

/** Who gets it: the organizer and everyone who accepted — never someone who declined. */
function meetingPeople(m: MeetingFacts): string[] {
  return [...new Set([m.organizerId, ...m.acceptedIds])].filter((u) => !m.declinedIds.includes(u));
}

/**
 * One SMS per person per meeting start, from 15 minutes before it until it starts: scheduled meetings only (not drafts,
 * cancelled or started ones). Each meeting of a series is its own row, so a series sends per occurrence. The dedupe key
 * has the start time: a meeting moved later is planned again for its new time (the old message is cancelled).
 */
export function planMeetingSms(input: { now: Date; meetings: MeetingFacts[]; appUrl: string }): PlannedExtra[] {
  const t0 = input.now.getTime();
  const out: PlannedExtra[] = [];
  for (const m of input.meetings) {
    const start = m.startAt.getTime();
    if (m.deleted || m.status !== 'SCHEDULED' || t0 < start - MEETING_LEAD_MS || t0 >= start) continue;
    const textIn = (lang: Lang) => meetingSmsText({ title: m.title, startAt: m.startAt, timeZone: m.timeZone, where: m.where, link: meetingLinkOf(input.appUrl, m.id), lang });
    const text = textIn('en');
    for (const userId of meetingPeople(m)) {
      out.push({ dedupeKey: `m:${m.id}:${userId}:${start}`, kind: 'MEETING', userId, taskId: null, refId: meetingRef(m.id), refAt: m.startAt, dueDay: null, text, textIn });
    }
  }
  return out;
}

/** Why a waiting meeting SMS must not go any more (null: it may go). */
export function meetingStop(row: Pick<SmsRow, 'userId' | 'refAt'>, m: MeetingFacts | undefined, now: Date): string | null {
  if (!m || m.deleted) return EXTRA_STOP_WORDS.meetingGone;
  if (m.status === 'CANCELLED') return EXTRA_STOP_WORDS.meetingCancelled;
  if (!row.refAt || row.refAt.getTime() !== m.startAt.getTime()) return EXTRA_STOP_WORDS.meetingMoved;
  if (m.status !== 'SCHEDULED' || now.getTime() >= m.startAt.getTime()) return EXTRA_STOP_WORDS.meetingStarted;
  if (!row.userId) return EXTRA_STOP_WORDS.notInvited;
  if (m.declinedIds.includes(row.userId)) return EXTRA_STOP_WORDS.declined;
  if (!meetingPeople(m).includes(row.userId)) return EXTRA_STOP_WORDS.notInvited;
  return null;
}

// ---- 3. Approval waiting too long ----

/**
 * Something waiting for a decision: a finished task waiting for approval, or a room booking waiting for an administrator.
 * `ref` is "task:<id>" or "room:<id>"; `requestedAt` starts the wait (asked again: a new wait).
 */
export interface ApprovalFacts {
  ref: string;
  kind: 'TASK' | 'ROOM';
  taskId: string | null;
  /** A task's key ("MICO-142"); a room booking: null. */
  key: string | null;
  /** The task's title, or the room's name. */
  title: string;
  /** A room booking's start (for the text). */
  startAt: Date | null;
  requestedAt: Date;
  /** Still waiting (not approved, sent back, declined, cancelled, deleted). */
  open: boolean;
  /** Who can decide it (never the one who asked). */
  approverIds: string[];
  companyId: string | null;
  timeZone: string;
}

export const approvalRef = (kind: 'TASK' | 'ROOM', id: string) => `${kind === 'TASK' ? 'task' : 'room'}:${id}`;

/**
 * My call (not the owner's): only waits that crossed the threshold in the last 7 days get an SMS. Switching the kind on
 * for the first time must not text every approver about months-old approvals.
 */
export const APPROVAL_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

export const APPROVAL_STOP_WORDS = {
  decided: 'It was decided.',
  askedAgain: 'It was asked again (a new wait).',
  notApprover: 'The person can no longer decide it.',
} as const;

/**
 * One SMS per approval wait to each approver, once it has waited `hours` working hours (the company's working days and
 * hours, as the KPIs count them). Never repeated: the dedupe key has the wait's start.
 */
export function planApprovalSms(input: {
  now: Date;
  approvals: ApprovalFacts[];
  hours: number;
  /** Working hours between two moments for this approval's company. */
  waited: (a: ApprovalFacts) => number;
  appUrl: string;
}): PlannedExtra[] {
  const out: PlannedExtra[] = [];
  const base = input.appUrl.replace(/\/+$/, '');
  for (const a of input.approvals) {
    if (!a.open || a.approverIds.length === 0) continue;
    if (input.now.getTime() - a.requestedAt.getTime() > APPROVAL_LOOKBACK_MS + input.hours * 3_600_000) continue;
    if (input.waited(a) < input.hours) continue;
    const textIn = (lang: Lang) =>
      a.kind === 'TASK'
        ? taskApprovalSmsText({ key: a.key ?? '', title: a.title, hours: input.hours, link: `${base}/tasks/${encodeURIComponent(a.taskId ?? '')}`, lang })
        : roomApprovalSmsText({ room: a.title, startAt: a.startAt ?? a.requestedAt, timeZone: a.timeZone, hours: input.hours, link: `${base}/admin/room-approvals`, now: input.now, lang });
    const text = textIn('en');
    for (const userId of new Set(a.approverIds)) {
      out.push({ dedupeKey: `a:${a.ref}:${userId}:${a.requestedAt.getTime()}`, kind: 'APPROVAL', userId, taskId: a.taskId, refId: a.ref, refAt: a.requestedAt, dueDay: null, text, textIn });
    }
  }
  return out;
}

/** Why a waiting approval SMS must not go any more (null: it may go). */
export function approvalStop(row: Pick<SmsRow, 'userId' | 'refAt'>, a: ApprovalFacts | undefined): string | null {
  if (!a || !a.open) return APPROVAL_STOP_WORDS.decided;
  if (!row.refAt || row.refAt.getTime() !== a.requestedAt.getTime()) return APPROVAL_STOP_WORDS.askedAgain;
  if (!row.userId || !a.approverIds.includes(row.userId)) return APPROVAL_STOP_WORDS.notApprover;
  return null;
}

/** What an approval source reads: open waits that may have crossed the threshold, and the approvals of waiting rows. */
export interface ApprovalFactsPort {
  /** Open waits that started at or before `before` (and not before `since`). */
  waiting(before: Date, since: Date): Promise<ApprovalFacts[]>;
  byRefs(refs: string[]): Promise<ApprovalFacts[]>;
  /** Working hours between two moments for a company (its calendar and hours). */
  workingHours(companyId: string | null, from: Date, to: Date, timeZone: string): Promise<number>;
}

export function createApprovalSource(deps: { facts: ApprovalFactsPort; appUrl: string }): SmsExtraSource {
  return {
    kind: 'APPROVAL',
    async plan(at, settings) {
      const hours = settings.approvalHours;
      // A wait can't have reached N working hours in fewer than N clock hours.
      const list = await deps.facts.waiting(new Date(at.getTime() - hours * 3_600_000), new Date(at.getTime() - APPROVAL_LOOKBACK_MS - hours * 3_600_000));
      const waited = new Map<string, number>();
      for (const a of list) waited.set(a.ref, await deps.facts.workingHours(a.companyId, a.requestedAt, at, a.timeZone));
      return planApprovalSms({ now: at, approvals: list, hours, waited: (a) => waited.get(a.ref) ?? 0, appUrl: deps.appUrl });
    },
    async stop(rows) {
      const refs = [...new Set(rows.map((r) => r.refId).filter((x): x is string => !!x))];
      const byRef = new Map((await deps.facts.byRefs(refs)).map((a) => [a.ref, a]));
      const out = new Map<string, string>();
      for (const r of rows) {
        const why = approvalStop(r, r.refId ? byRef.get(r.refId) : undefined);
        if (why) out.set(r.id, why);
      }
      return out;
    },
  };
}

// ---- 4. Urgent task overdue ----

/** An open Urgent task (not Super Urgent) past its due day, with its people. */
export interface UrgentTaskFacts {
  id: string;
  key: string;
  title: string;
  dueDay: string;
  assigneeIds: string[];
}

export const URGENT_STOP_WORDS = { notUrgent: 'The task is no longer Urgent.' } as const;

/**
 * My call (not the owner's): an Urgent task more than 7 days past its due day gets no SMS — switching the kind on must
 * not text people about tasks overdue for weeks.
 */
export const URGENT_OVERDUE_MAX_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * One SMS to each person on an Urgent task once it is overdue: at the Super Urgent overdue time (09:00 by default) from
 * the day after the due day, once per task, person and due date (a new due date is a new episode). Never on top of a
 * Super Urgent overdue SMS for the same task, person and due date (`superSent`: a task made Urgent from Super Urgent).
 */
export function planUrgentOverdueSms(input: {
  now: Date;
  timeZone: string;
  overdueAt: string;
  tasks: UrgentTaskFacts[];
  superSent(taskId: string, userId: string, dueDay: string): boolean;
  appUrl: string;
}): PlannedExtra[] {
  const today = zonedDay(input.now, input.timeZone);
  if (input.now.getTime() < zonedInstant(today, input.overdueAt, input.timeZone).getTime()) return [];
  const base = input.appUrl.replace(/\/+$/, '');
  const out: PlannedExtra[] = [];
  for (const t of input.tasks) {
    if (!(today > t.dueDay)) continue;
    if ((Date.parse(today) - Date.parse(t.dueDay)) / DAY_MS > URGENT_OVERDUE_MAX_DAYS) continue;
    const textIn = (lang: Lang) => urgentOverdueSmsText({ key: t.key, title: t.title, dueDay: t.dueDay, now: input.now, timeZone: input.timeZone, link: `${base}/tasks/${encodeURIComponent(t.id)}`, lang });
    const text = textIn('en');
    for (const userId of new Set(t.assigneeIds)) {
      if (input.superSent(t.id, userId, t.dueDay)) continue;
      out.push({ dedupeKey: `uo:${t.id}:${userId}:${t.dueDay}`, kind: 'URGENT_OVERDUE', userId, taskId: t.id, refId: null, refAt: null, dueDay: t.dueDay, text, textIn });
    }
  }
  return out;
}

/** Why a waiting Urgent-overdue SMS must not go any more (null: it may go). */
export function urgentOverdueStop(row: Pick<SmsRow, 'userId' | 'dueDay'>, t: SmsTaskFacts | undefined): string | null {
  if (!t || (t.deleted && !t.merged)) return STOP_WORDS.deleted;
  if (t.merged) return STOP_WORDS.merged;
  if (t.archived) return STOP_WORDS.archived;
  if (t.projectArchived) return STOP_WORDS.projectArchived;
  if (t.done) return STOP_WORDS.done;
  if (!t.urgent) return URGENT_STOP_WORDS.notUrgent;
  if (!row.userId || !t.assigneeIds.includes(row.userId)) return STOP_WORDS.unassigned;
  if (row.dueDay !== t.dueDay) return STOP_WORDS.dueChanged;
  return null;
}

export function createUrgentOverdueSource(deps: {
  timeZone: string;
  appUrl: string;
  /** The Super Urgent overdue time ("09:00", SMS → reminders). */
  overdueAt(): Promise<string>;
  /** Open Urgent tasks past their due day (up to URGENT_OVERDUE_MAX_DAYS), with their people. */
  tasks(today: string, sinceDay: string): Promise<UrgentTaskFacts[]>;
  /** Super Urgent overdue SMS made (not cancelled) for these tasks, as `${taskId}|${userId}|${dueDay}`. */
  superSent(taskIds: string[]): Promise<Set<string>>;
  /** What is known now about the tasks of waiting rows (the sweep's own task facts). */
  facts?(ids: string[]): Promise<Map<string, SmsTaskFacts>>;
}): SmsExtraSource {
  let facts = deps.facts;
  return {
    kind: 'URGENT_OVERDUE',
    useFacts(f) {
      facts = facts ?? f;
    },
    async plan(at) {
      const today = zonedDay(at, deps.timeZone);
      const since = new Date(Date.parse(today) - URGENT_OVERDUE_MAX_DAYS * DAY_MS).toISOString().slice(0, 10);
      const tasks = await deps.tasks(today, since);
      if (tasks.length === 0) return [];
      const sent = await deps.superSent(tasks.map((t) => t.id));
      return planUrgentOverdueSms({ now: at, timeZone: deps.timeZone, overdueAt: await deps.overdueAt(), tasks, superSent: (t, u, d) => sent.has(`${t}|${u}|${d}`), appUrl: deps.appUrl });
    },
    async stop(rows) {
      const ids = [...new Set(rows.map((r) => r.taskId).filter((x): x is string => !!x))];
      const known = facts ? await facts(ids) : new Map<string, SmsTaskFacts>();
      const out = new Map<string, string>();
      for (const r of rows) {
        const why = urgentOverdueStop(r, r.taskId ? known.get(r.taskId) : undefined);
        if (why) out.set(r.id, why);
      }
      return out;
    },
  };
}
