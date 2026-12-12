import { z } from 'zod';
import type { SmsRow } from './sms-store';
import { meetingSmsText, type ExtraSmsKind } from './sms-text';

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
  /** "Remind the approver by SMS after 4 / 8 / 24 / 48 hours" (working hours: see planApprovalSms). */
  approvalHours: ApprovalHours;
}

export const DEFAULT_SMS_KIND_SETTINGS: SmsKindSettings = { meeting: false, signIn: true, approval: false, urgentOverdue: false, system: false, approvalHours: 24 };

export const smsKindSettingsSchema = z
  .object({
    meeting: z.boolean(),
    signIn: z.boolean(),
    approval: z.boolean(),
    urgentOverdue: z.boolean(),
    system: z.boolean(),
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
  return { meeting: bool('meeting'), signIn: bool('signIn'), approval: bool('approval'), urgentOverdue: bool('urgentOverdue'), system: bool('system'), approvalHours: hours };
}

/** The administrator's switch for a kind. */
export function kindOn(kind: ExtraSmsKind, s: SmsKindSettings): boolean {
  return { MEETING: s.meeting, SIGNIN: s.signIn, APPROVAL: s.approval, URGENT_OVERDUE: s.urgentOverdue, SYSTEM: s.system }[kind];
}

/** A person's own switches (on by default). */
export interface PersonKindSwitches {
  smsMeeting: boolean;
  smsApproval: boolean;
  smsUrgentOverdue: boolean;
  smsSystem: boolean;
}
export const DEFAULT_PERSON_KINDS: PersonKindSwitches = { smsMeeting: true, smsApproval: true, smsUrgentOverdue: true, smsSystem: true };

/** The person's own switch for a kind (the sign-in code has none: choosing "SMS" for it is the switch). */
export function personKindOn(kind: ExtraSmsKind, p: Partial<PersonKindSwitches> | undefined): boolean {
  const k = { ...DEFAULT_PERSON_KINDS, ...(p ?? {}) };
  return { MEETING: k.smsMeeting, SIGNIN: true, APPROVAL: k.smsApproval, URGENT_OVERDUE: k.smsUrgentOverdue, SYSTEM: k.smsSystem }[kind];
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
  text: string;
}

/** A source of one kind: what is due now, and why waiting messages must not go any more (row id → reason). */
export interface SmsExtraSource {
  kind: ExtraSmsKind;
  plan(at: Date, settings: SmsKindSettings): Promise<PlannedExtra[]>;
  stop(rows: SmsRow[], at: Date): Promise<Map<string, string>>;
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
    const text = meetingSmsText({ title: m.title, startAt: m.startAt, timeZone: m.timeZone, where: m.where, link: meetingLinkOf(input.appUrl, m.id) });
    for (const userId of meetingPeople(m)) {
      out.push({ dedupeKey: `m:${m.id}:${userId}:${start}`, kind: 'MEETING', userId, taskId: null, refId: meetingRef(m.id), refAt: m.startAt, dueDay: null, text });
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
