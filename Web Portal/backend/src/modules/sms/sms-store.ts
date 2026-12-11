import type { SmsKind } from './sms-text';

/** SMS alerts: the outbox (sms_messages) as the service sees it — Prisma in the server, memory in tests. */

export type SmsStatus = 'WAITING' | 'HELD' | 'SENT' | 'DELIVERED' | 'FAILED' | 'CANCELLED';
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
  createdAt: Date;
  updatedAt: Date;
}

export type NewSmsRow = Pick<SmsRow, 'dedupeKey' | 'taskId' | 'userId' | 'kind' | 'beforeMinutes' | 'dueDay' | 'phone' | 'text' | 'status' | 'nextAttemptAt'> & { id?: string; createdAt?: Date };
export type SmsPatch = Partial<Omit<SmsRow, 'id' | 'dedupeKey' | 'createdAt' | 'updatedAt'>>;

export interface SmsLogFilter {
  statuses?: SmsStatus[];
  from?: Date;
  to?: Date;
  userId?: string;
  taskIds?: string[];
  kinds?: SmsKind[];
}

export interface SmsStore {
  /** Which of these dedupe keys have a row already. */
  existingKeys(keys: string[]): Promise<Set<string>>;
  /** Insert one row; null when its dedupe key is taken (another run made it). */
  insert(row: NewSmsRow): Promise<SmsRow | null>;
  get(id: string): Promise<SmsRow | null>;
  /** Patch a row; with `onlyIf`, only while its status is one of them. True when it changed. */
  update(id: string, patch: SmsPatch, onlyIf?: readonly SmsStatus[]): Promise<boolean>;
  /** Waiting and held rows (not test messages). */
  open(): Promise<SmsRow[]>;
  /** Waiting and held rows whose time came, oldest first. */
  due(now: Date, limit: number): Promise<SmsRow[]>;
  /** Sent rows whose status check is due. */
  toCheck(now: Date, limit: number): Promise<SmsRow[]>;
  /** When the gateway last accepted a message for this task and person. */
  lastAccepted(taskId: string, userId: string): Promise<Date | null>;
  /** Overdue messages made (not cancelled) for these tasks, by `${taskId}|${userId}|${dueDay}`. */
  overdueCounts(taskIds: string[]): Promise<Map<string, number>>;
  /** Cancel this task and person's other waiting/held reminders (BEFORE, OVERDUE). */
  cancelOtherReminders(taskId: string, userId: string, exceptId: string, reason: string, at: Date): Promise<number>;
  deleteOlderThan(before: Date): Promise<number>;
  list(filter: SmsLogFilter, page: { skip: number; take: number }): Promise<{ rows: SmsRow[]; total: number }>;
}
