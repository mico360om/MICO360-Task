/**
 * Complete your profile: the reminder check (design “6) Reminders”). Run every 15 minutes under the `profile-reminders`
 * job lock, and safe if two servers run it at once: each notice is claimed in reminder_logs first (one a person a day),
 * and the person's row says when the last one went.
 *
 *   1. People who signed in for the first time since the last check get their row (their three days start). Nobody
 *      else is written to: the update itself gave a row to everyone who had signed in before it.
 *   2. A new person whose profile is already complete never gets the window later (a photo removed in March must not
 *      open it).
 *   3. Whoever is due (reminder-rules) and may be told now gets ONE bell notice naming what is missing. An unread
 *      earlier one is reworded and moved to the top instead of piling up (notifyOnce).
 */
import { zonedDay } from '../../lib/working-days';
import type { CreateNotificationData } from '../notifications/notification-repository';
import type { DeliveryContext, PersonDeliveryPrefs } from '../notify-policy/delivery';
import { missingDetails, REMINDER_TITLE, reminderText, type DetailFacts } from './missing-details';
import { mayRemindNow, PROFILE_REMINDER, reminderDue } from './reminder-rules';

/** The notice's entity: clicking it opens the guide (notification-links, policy-wiring linkOf). */
export const PROFILE_ENTITY = 'profile-setup';
const BATCH = 50;

export interface SweepRow extends DetailFacts {
  userId: string;
  startedAt: Date;
  guideShownAt: Date | null;
  lastReminderAt: Date | null;
  /** When an administrator last pressed “Ask for it” about their birthday. */
  askedAt: Date | null;
}

export interface ProfileSweepStore {
  /** A row for every active staff member who has signed in and has none (started now); how many. */
  adopt(now: Date): Promise<number>;
  /** Every active staff member with a row. */
  rows(): Promise<SweepRow[]>;
  closeGuide(userIds: string[], at: Date): Promise<void>;
  /** Claim a reminder key (false: another server has it). */
  claim(key: string): Promise<boolean>;
  reminded(userId: string, at: Date): Promise<void>;
}

export interface ProfileSweepDeps {
  store: ProfileSweepStore;
  /** The person's company's rules and their own notification choices. */
  person(userId: string, now: Date): Promise<{ ctx: DeliveryContext; prefs: PersonDeliveryPrefs }>;
  notify(n: CreateNotificationData): Promise<unknown>;
  /** The company time zone (the site's). */
  zone: string;
  now(): Date;
  sleep(ms: number): Promise<void>;
  /** About how long a large run is spread over (ms). */
  spreadMs: number;
  stopping?(): boolean;
  logger?: { error(msg: string, ctx?: Record<string, unknown>): void; info?(msg: string, ctx?: Record<string, unknown>): void };
}

export function createProfileSweep(d: ProfileSweepDeps) {
  async function run(): Promise<{ started: number; reminded: number }> {
    const now = d.now();
    const today = zonedDay(now, d.zone);
    const started = await d.store.adopt(now);
    const rows = (await d.store.rows()).map((r) => ({ ...r, missing: missingDetails(r) }));

    const complete = rows.filter((r) => !r.guideShownAt && r.missing.length === 0).map((r) => r.userId);
    if (complete.length) await d.store.closeGuide(complete, now);

    const day = (t: Date | null) => (t ? zonedDay(t, d.zone) : null);
    const due = rows.filter((r) => reminderDue({ missing: r.missing, startedDay: day(r.startedAt)!, lastDay: day(r.lastReminderAt), askedDay: day(r.askedAt) }, today));
    const pause = due.length > BATCH ? d.spreadMs / Math.ceil(due.length / BATCH) : 0;
    let reminded = 0;
    for (const [i, r] of due.entries()) {
      if (d.stopping?.()) break;
      if (reminded > 0 && i % BATCH === 0 && pause) await d.sleep(pause);
      try {
        const { ctx, prefs } = await d.person(r.userId, now);
        if (!mayRemindNow(ctx, prefs)) continue;
        if (!(await d.store.claim(`np:profile:${r.userId}:${today}`))) continue;
        const sent = await d.notify({ userId: r.userId, type: PROFILE_REMINDER, title: REMINDER_TITLE, body: reminderText(r.missing), entityType: PROFILE_ENTITY, entityId: r.userId });
        if (!sent) continue;
        await d.store.reminded(r.userId, now);
        reminded++;
      } catch (err) {
        d.logger?.error('profile reminders: one person failed', { err, userId: r.userId });
      }
    }
    if (started || reminded) d.logger?.info?.('Profile reminders checked', { day: today, started, reminded });
    return { started, reminded };
  }
  return { run };
}
