import type { SmsKind } from './sms-text';

/** SMS alerts: the outbox (sms_messages) as the service sees it — Prisma in the server, memory in tests. */

/**
 * SENDING: claimed by a sweep that is sending it (no other sweep touches it; a claim older than 10 minutes is taken again).
 * BLOCKED: not sent — the number's country isn't in System Settings → SMS → Allowed countries (never retried, never
 * counted toward the hourly or overdue limits).
 */
export type SmsStatus = 'WAITING' | 'HELD' | 'SENDING' | 'SENT' | 'DELIVERED' | 'FAILED' | 'CANCELLED' | 'BLOCKED';
/** The gateway that sent it: its id in the gateway list (sms-gateways; `main`/`backup` for the ones made from the old two). */
export type SmsGatewayRole = string;
export type SmsChannel = 'SMS' | 'WHATSAPP';
export const OPEN_STATUSES: readonly SmsStatus[] = ['WAITING', 'HELD'];

export interface SmsRow {
  id: string;
  dedupeKey: string;
  taskId: string | null;
  userId: string | null;
  kind: SmsKind;
  beforeMinutes: number | null;
  dueDay: string | null;
  phone: string;
  text: string;
  status: SmsStatus;
  reason: string | null;
  attempts: number;
  nextAttemptAt: Date;
  heldUntil: Date | null;
  acceptedAt: Date | null;
  sentAt: Date | null;
  deliveredAt: Date | null;
  failedAt: Date | null;
  cancelledAt: Date | null;
  checkAfter: Date | null;
  gatewayState: string | null;
  claimedAt: Date | null;
  /** 12 Dec 2026: not delivered — when the managers were told (once), how many, and when the person was emailed. */
  notDeliveredAt: Date | null;
  managersTold: number | null;
  emailSentAt: Date | null;
  /** 12 Dec 2026: the phone that sent it (status checks ask that gateway); null before it was sent. */
  gateway: SmsGatewayRole | null;
  /** The gateway's name when it sent it (the SMS log and its export). */
  gatewayName: string | null;
  /** More SMS (12 Dec 2026): what a message not about a task is about ("meeting:<id>"), and the moment it was planned for. */
  refId: string | null;
  refAt: Date | null;
  /** WhatsApp (15 Dec 2026): how it went (null: not sent yet — the person's choice decides then). */
  channel: SmsChannel | null;
  /** WhatsApp: Meta's message id (wamid), for its delivery reports. */
  providerMessageId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type NewSmsRow = Pick<SmsRow, 'dedupeKey' | 'taskId' | 'userId' | 'kind' | 'beforeMinutes' | 'dueDay' | 'phone' | 'text' | 'status' | 'nextAttemptAt'> & { id?: string; createdAt?: Date; claimedAt?: Date | null; refId?: string | null; refAt?: Date | null; channel?: SmsChannel | null };
export type SmsPatch = Partial<Omit<SmsRow, 'id' | 'dedupeKey' | 'createdAt' | 'updatedAt'>>;

export interface SmsLogFilter {
  statuses?: SmsStatus[];
  from?: Date;
  to?: Date;
  userId?: string;
  taskIds?: string[];
  kinds?: SmsKind[];
  /** WhatsApp (15 Dec 2026): SMS (also rows not sent yet) or WhatsApp. */
  channel?: SmsChannel;
}

export interface SmsStore {
  /** Which of these dedupe keys have a row already. */
  existingKeys(keys: string[]): Promise<Set<string>>;
  /** Insert one row; null when its dedupe key is taken (another run made it). */
  insert(row: NewSmsRow): Promise<SmsRow | null>;
  get(id: string): Promise<SmsRow | null>;
  /** Patch a row; with `onlyIf`, only while its status is one of them. True when it changed. */
  update(id: string, patch: SmsPatch, onlyIf?: readonly SmsStatus[]): Promise<boolean>;
  /** Waiting and held rows (not test messages or sign-in codes). */
  open(): Promise<SmsRow[]>;
  /** Waiting and held rows whose time came, oldest first (not test messages). */
  due(now: Date, limit: number): Promise<SmsRow[]>;
  /** Claim a waiting or held row for sending (status SENDING); false when another sweep has it or it changed. */
  claim(id: string, at: Date): Promise<boolean>;
  /** Claims older than `before` (a run that never finished), oldest first. Not test messages. */
  staleClaims(before: Date, limit: number): Promise<SmsRow[]>;
  /** Patch a row only while it is still this claim (SENDING, claimed at `claimedAt`). True when it changed. */
  settleClaim(id: string, claimedAt: Date, patch: SmsPatch): Promise<boolean>;
  /** Whether another row for this subject (a task id, or a row's refId) and person is being sent now (claimed at or after `since`). */
  otherSending(subject: string, userId: string, exceptId: string, since: Date, opts?: { notKind?: SmsKind }): Promise<boolean>;
  /** Send reminder: another reminder SMS for this task and person, made since `since`, being sent or waiting for a retry. */
  remindPending(taskId: string, userId: string, exceptId: string, since: Date): Promise<boolean>;
  /**
   * Send reminder: the hourly rule looked at and the row made in one step, one at a time per task (of two at the same
   * moment the second sees the first). Busy — another reminder being sent or waiting for a retry made since
   * `hourAgo`, another SMS for the task being sent since `sendingSince`, or one accepted since `hourAgo` — makes it
   * CANCELLED with `busyPatch`; otherwise SENDING, claimed at `at`.
   */
  insertRemind(row: Omit<NewSmsRow, 'status'> & { taskId: string; userId: string }, at: Date, check: { hourAgo: Date; sendingSince: Date; busyPatch: SmsPatch }): Promise<{ row: SmsRow; busy: boolean }>;
  /** Test messages still waiting or sending since before `before`: cancelled. */
  expireTests(before: Date, at: Date, reason: string): Promise<number>;
  /** Sent rows whose status check is due. */
  toCheck(now: Date, limit: number): Promise<SmsRow[]>;
  /** When the gateway last accepted a message for this subject (a task id, or a row's refId) and person. */
  lastAccepted(subject: string, userId: string): Promise<Date | null>;
  /** More SMS: rows of this kind made for the person since `since` (not cancelled or blocked) — the daily system limit. */
  kindCountSince(kind: SmsKind, userId: string, since: Date): Promise<number>;
  /** Overdue messages made (not cancelled or blocked) for these tasks, by `${taskId}|${userId}|${dueDay}`. */
  overdueCounts(taskIds: string[]): Promise<Map<string, number>>;
  /** Cancel this task and person's other waiting/held reminders (BEFORE, OVERDUE). */
  cancelOtherReminders(taskId: string, userId: string, exceptId: string, reason: string, at: Date): Promise<number>;
  /**
   * Task alerts (not tests) not delivered and not yet told about: FAILED since `failedSince`, or SENT (no report) and
   * accepted between `acceptedSince` and `acceptedBefore`. Oldest first.
   */
  notDeliveredDue(q: { failedSince: Date; acceptedSince: Date; acceptedBefore: Date }, limit: number): Promise<SmsRow[]>;
  /** Mark a row told about (only once): true when this call marked it. */
  markNotDelivered(id: string, at: Date): Promise<boolean>;
  /** SMS usage: rows accepted, failed or made in [from, to). */
  usageRows(from: Date, to: Date): Promise<SmsRow[]>;
  /** Accepted by the gateway before `before`, still Pending/Processed there, not sent by the phone (health warning). */
  stuckCount(before: Date): Promise<number>;
  /** WhatsApp: the row Meta's message id belongs to. */
  byProviderId(providerMessageId: string): Promise<SmsRow | null>;
  list(filter: SmsLogFilter, page: { skip: number; take: number }): Promise<{ rows: SmsRow[]; total: number }>;
}
