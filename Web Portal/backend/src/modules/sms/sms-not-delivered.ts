import type { Lang } from '../../lib/i18n-core';
import { translator } from '../../lib/server-i18n';
import type { UrgentTaskDetails } from '../email/email-templates';
import type { SmsRow } from './sms-store';

/**
 * SMS alerts: a Super Urgent SMS that wasn't delivered (owner, 12 Dec 2026) — it failed, or no delivery report came
 * within 10 minutes of the gateway taking it. Once per message (the sweep marks the row first):
 *   - a bell to the task's managers: the project's managers and whoever made the task Super Urgent — never the person
 *     the SMS was for, nor anyone inactive;
 *   - an email to the person with the task's details (owner, 31 Dec 2026) and its link — only while they may open the
 *     task; otherwise, or when the details can't be read, the same words as the SMS. Ruling: sent even when the person
 *     turned email notices off (it stands in for a Super Urgent SMS), but only to an active person with an address,
 *     and only when email is set up (otherwise skipped and logged).
 */

export const NOT_DELIVERED_WORDS = {
  bell: (name: string, key: string, reason: string) => `SMS to ${name} about ${key} wasn’t delivered (${reason.trim().replace(/[.\s]+$/, '')}).`,
  emailHeading: 'A Super Urgent SMS didn’t reach you',
  openTask: 'Open the task',
  someone: 'someone',
} as const;

export interface SmsNotDeliveredDeps {
  appUrl: string;
  task(taskId: string): Promise<{ key: string; title: string; projectId: string; superUrgentById: string | null } | null>;
  /** The project's managers (its manager and members with the Manager role). */
  projectManagerIds(projectId: string): Promise<string[]>;
  person(userId: string): Promise<{ name: string; email: string | null; active: boolean } | null>;
  notify(n: { userId: string; title: string; taskId: string }): Promise<void>;
  /** The task's details for this person; null when they may no longer open it. */
  details?(taskId: string, userId: string): Promise<UrgentTaskDetails | null>;
  email: {
    isConfigured(): boolean;
    sendDetails?(to: string, params: { heading: string; task: UrgentTaskDetails; link: string }): Promise<void>;
    send(to: string, params: { heading: string; message: string; actionLabel?: string; actionLink?: string }): Promise<void>;
  };
  logger?: { info?(msg: string, meta?: Record<string, unknown>): void; warn?(msg: string, meta?: Record<string, unknown>): void };
  /**
   * Arabic version (Dec 2026): the person's language — the email's heading and button are in it (its message is the
   * SMS's own text, already theirs). The managers' bell stays the stored English sentence (drawn in each reader's
   * language from the catalog). Left out: English.
   */
  langOf?: (userId: string) => Promise<Lang>;
}

export function createSmsNotDeliveredAlerts(deps: SmsNotDeliveredDeps) {
  async function notDelivered({ row, reason }: { row: SmsRow; reason: string }): Promise<{ told: number; emailed: boolean }> {
    if (!row.taskId || !row.userId) return { told: 0, emailed: false };
    const task = await deps.task(row.taskId);
    if (!task) return { told: 0, emailed: false };
    const person = await deps.person(row.userId);
    const title = NOT_DELIVERED_WORDS.bell(person?.name ?? NOT_DELIVERED_WORDS.someone, task.key, reason);
    const managers = new Set(await deps.projectManagerIds(task.projectId));
    if (task.superUrgentById) managers.add(task.superUrgentById);
    managers.delete(row.userId);
    let told = 0;
    for (const userId of managers) {
      const m = await deps.person(userId);
      if (!m?.active) continue;
      await deps.notify({ userId, title, taskId: row.taskId });
      told++;
    }
    let emailed = false;
    if (person?.active && person.email) {
      if (!deps.email.isConfigured()) {
        deps.logger?.info?.('sms not delivered: email is not set up, no email sent', { id: row.id });
      } else {
        try {
          const link = `${deps.appUrl.replace(/\/+$/, '')}/tasks/${encodeURIComponent(row.taskId)}`;
          const details = await deps.details?.(row.taskId, row.userId).catch((err): null => {
            deps.logger?.warn?.('sms not delivered: the task details could not be read', { id: row.id, err: String(err) });
            return null;
          });
          if (details && deps.email.sendDetails) {
            await deps.email.sendDetails(person.email, { heading: NOT_DELIVERED_WORDS.emailHeading, task: details, link });
            return { told, emailed: true };
          }
          const tr = translator(deps.langOf ? await deps.langOf(row.userId).catch((): Lang => 'en') : 'en');
          await deps.email.send(person.email, { heading: tr.t(NOT_DELIVERED_WORDS.emailHeading), message: row.text, actionLabel: tr.t(NOT_DELIVERED_WORDS.openTask), actionLink: link });
          emailed = true;
        } catch (err) {
          deps.logger?.warn?.('sms not delivered: the email failed', { id: row.id, err: String(err) });
        }
      }
    }
    return { told, emailed };
  }
  return { notDelivered };
}
