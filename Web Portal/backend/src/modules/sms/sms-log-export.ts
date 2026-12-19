import { wallClock } from '../../lib/export-format';
import { buildXlsx, type XlsxValue } from '../../lib/xlsx-writer';
import { words, type Lang } from '../../lib/export-i18n';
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
export function smsKindWords(r: Pick<SmsRow, 'kind' | 'beforeMinutes'>, lang: Lang = 'en'): string {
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
    // Send reminder (20 Dec 2026): a reminder someone on the task sent by hand.
    REMIND: 'Task reminder',
  };
  if (lang === 'ar') {
    const { t } = words(lang);
    if (r.kind === 'BEFORE' && r.beforeMinutes) {
      const m = r.beforeMinutes;
      return m % 60 === 0 ? t('{hours} h before due', { hours: m / 60 }) : t('{minutes} min before due', { minutes: m });
    }
    // 'Assigned' here is what happened (the task was assigned), not a person's state: its own catalog word.
    return k[r.kind] ? t(k[r.kind], undefined, r.kind === 'ASSIGNED' ? 'sms' : undefined) : r.kind;
  }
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
  /** The downloader's language (default English). */
  lang?: Lang;
}

/** A status's words ("Delivered") in a language. */
export const smsStatusWords = (s: SmsStatus, lang: Lang = 'en'): string => (SMS_STATUS_WORDS[s] ? words(lang).t(SMS_STATUS_WORDS[s]) : s);

export function smsLogXlsx({ rows, names, tasks, timeZone, notes, now = new Date(), lang = 'en' }: SmsLogExportInput): Buffer {
  const at = (d: Date | null): XlsxValue => (d ? { date: wallClock(d, timeZone) } : null);
  const { t } = words(lang);
  return buildXlsx(
    [
      {
        name: t('SMS log'),
        title: t('SMS log'),
        notes,
        columns: [
          { header: t('Made'), kind: 'datetime' },
          { header: t('To') },
          { header: t('Person') },
          { header: t('Task') },
          { header: t('What') },
          { header: t('Message'), wrap: true },
          { header: t('Status') },
          { header: t('Reason'), wrap: true },
          { header: t('Attempts'), kind: 'integer' },
          { header: t('Accepted', undefined, 'sms'), kind: 'datetime' },
          { header: t('Sent'), kind: 'datetime' },
          { header: t('Delivered'), kind: 'datetime' },
          { header: t('Failed'), kind: 'datetime' },
          { header: t('Cancelled'), kind: 'datetime' },
          // 12 Dec 2026: the gateway that sent it (its name when it sent it).
          { header: t('Gateway') },
          // WhatsApp (15 Dec 2026): how it went.
          { header: t('Channel') },
        ],
        rows: rows.map((r) => {
          const task = r.taskId ? tasks.get(r.taskId) : undefined;
          const person = r.userId ? (names.get(r.userId) ?? '') : r.kind === 'TEST' ? t('Test') : '';
          return [
            at(r.createdAt),
            maskPhone(r.phone),
            person,
            task ? `${task.key} ${task.title}` : '',
            smsKindWords(r, lang),
            r.text,
            smsStatusWords(r.status, lang),
            r.reason ?? '',
            r.attempts,
            at(r.acceptedAt),
            at(r.sentAt),
            at(r.deliveredAt),
            at(r.failedAt),
            at(r.cancelledAt),
            r.gatewayName ?? (r.gateway === 'BACKUP' || r.gateway === 'backup' ? t('Backup phone') : r.gateway ? t('Main phone') : ''),
            r.channel === 'WHATSAPP' ? 'WhatsApp' : r.channel === 'SMS' ? 'SMS' : '',
          ];
        }),
      },
    ],
    { title: t('SMS log'), ...(lang === 'ar' ? { lang } : {}) },
    now,
  );
}
