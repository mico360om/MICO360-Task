import { wallClock } from '../../lib/export-format';
import { buildXlsx, type XlsxValue } from '../../lib/xlsx-writer';
import { maskPhone } from './phone';
import type { SmsRow, SmsStatus } from './sms-store';
import type { SmsKind } from './sms-text';

/**
 * System Settings → SMS → SMS log → "Export to Excel" (owner, 12 Dec 2026: "make a record of all the sent SMS").
 * One row per SMS with the current filters: times in the company time zone, the number with its last four digits
 * only (never the full number), and the exact text sent. The words match the SMS log page.
 */

export const SMS_STATUS_WORDS: Record<SmsStatus, string> = {
  WAITING: 'Waiting',
  HELD: 'Held',
  SENDING: 'Sending',
  SENT: 'Sent',
  DELIVERED: 'Delivered',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
  BLOCKED: 'Not sent',
};

/** What a message was: "Assigned", "Became Super Urgent", "2 h before due", "Overdue", "Test" (as the web page says). */
export function smsKindWords(r: Pick<SmsRow, 'kind' | 'beforeMinutes'>): string {
  const k: Record<SmsKind, string> = {
    ASSIGNED: 'Assigned',
    BECAME: 'Became Super Urgent',
    BEFORE: 'Before due',
    OVERDUE: 'Overdue',
    TEST: 'Test',
    MEETING: 'Meeting soon',
    SIGNIN: 'Sign-in code',
    APPROVAL: 'Approval waiting',
    URGENT_OVERDUE: 'Urgent task overdue',
    SYSTEM: 'System alert',
    RULE: 'Automatic rule',
  };
  if (r.kind === 'BEFORE' && r.beforeMinutes) {
    const m = r.beforeMinutes;
    return `${m % 60 === 0 ? `${m / 60} h` : `${m} min`} before due`;
  }
  return k[r.kind] ?? r.kind;
}

export interface SmsLogExportInput {
  rows: SmsRow[];
  names: Map<string, string>;
  tasks: Map<string, { key: string; title: string }>;
  timeZone: string;
  /** Lines under the title: the filters and when it was made. */
  notes: string[];
  now?: Date;
}

export function smsLogXlsx({ rows, names, tasks, timeZone, notes, now = new Date() }: SmsLogExportInput): Buffer {
  const at = (d: Date | null): XlsxValue => (d ? { date: wallClock(d, timeZone) } : null);
  return buildXlsx(
    [
      {
        name: 'SMS log',
        title: 'SMS log',
        notes,
        columns: [
          { header: 'Made', kind: 'datetime' },
          { header: 'To' },
          { header: 'Person' },
          { header: 'Task' },
          { header: 'What' },
          { header: 'Message', wrap: true },
          { header: 'Status' },
          { header: 'Reason', wrap: true },
          { header: 'Attempts', kind: 'integer' },
          { header: 'Accepted', kind: 'datetime' },
          { header: 'Sent', kind: 'datetime' },
          { header: 'Delivered', kind: 'datetime' },
          { header: 'Failed', kind: 'datetime' },
          { header: 'Cancelled', kind: 'datetime' },
          // 12 Dec 2026: the gateway that sent it (its name when it sent it).
          { header: 'Gateway' },
          // WhatsApp (15 Dec 2026): how it went.
          { header: 'Channel' },
        ],
        rows: rows.map((r) => {
          const t = r.taskId ? tasks.get(r.taskId) : undefined;
          const person = r.userId ? (names.get(r.userId) ?? '') : r.kind === 'TEST' ? 'Test' : '';
          return [
            at(r.createdAt),
            maskPhone(r.phone),
            person,
            t ? `${t.key} ${t.title}` : '',
            smsKindWords(r),
            r.text,
            SMS_STATUS_WORDS[r.status] ?? r.status,
            r.reason ?? '',
            r.attempts,
            at(r.acceptedAt),
            at(r.sentAt),
            at(r.deliveredAt),
            at(r.failedAt),
            at(r.cancelledAt),
            r.gatewayName ?? (r.gateway === 'BACKUP' || r.gateway === 'backup' ? 'Backup phone' : r.gateway ? 'Main phone' : ''),
            r.channel === 'WHATSAPP' ? 'WhatsApp' : r.channel === 'SMS' ? 'SMS' : '',
          ];
        }),
      },
    ],
    { title: 'SMS log' },
    now,
  );
}
