import type { Lang } from '../../lib/i18n-core';
import { expectsDailyCopies, type BackupSettings } from '../backups/backup-settings';
import type { KeyValue } from '../backups/drive-connection';
import type { PlannedExtra, SmsExtraSource } from './sms-kinds';
import { systemSmsText } from './sms-text';

/**
 * More SMS, kind 5 (owner, 12 Dec 2026): system alerts to administrators (every active administrator with an SMS number,
 * their own "System alerts" switch on; at most 5 a day each — sms-service SYSTEM_PER_DAY):
 * - the nightly backup failed (raised from the backups' admin alert), or no backup worked in 26 hours (checked each sweep);
 * - a background job failed 3 runs in a row (one per job per 6 hours);
 * - the server restarted after a crash (a marker set at start, cleared by a clean stop);
 * - the SMS phone offline over 30 minutes — only while another phone can carry the SMS; else it is only logged.
 * The site being completely down can't text anyone: that needs an outside uptime monitor (said on the settings card).
 */

export const SYSTEM_WORDS = {
  backupFailed: 'the nightly backup failed.',
  noBackup: 'no backup has worked in the last 26 hours.',
  jobFailed: (what: string) => `the ${what} failed 3 times in a row.`,
  crashed: 'the server restarted after a crash.',
  phoneOffline: 'the SMS phone has been offline for over 30 minutes.',
  phoneOfflineLog: 'The SMS phone has been offline for over 30 minutes and no other phone is online to tell the administrators.',
} as const;

export const NO_BACKUP_MS = 26 * 60 * 60 * 1000;
export const PHONE_OFFLINE_MS = 30 * 60 * 1000;
export const JOB_FAILS_IN_A_ROW = 3;
export const JOB_ALERT_EVERY_MS = 6 * 60 * 60 * 1000;

export interface SystemEvent {
  /** One SMS per administrator per key (the dedupe key). */
  key: string;
  what: string;
  /** Where the link goes (default: System Settings). */
  path?: string;
}

/**
 * No backup worked in 26 hours (lastOk: the newest successful backup; null: none yet — nothing to compare). Only while
 * Admin → Backups makes at least one copy a day: switched off, weekly or monthly, a day without one is as chosen.
 */
export function noBackupEvent(lastOk: Date | null, now: Date, settings: Pick<BackupSettings, 'automatic' | 'frequency'>): SystemEvent | null {
  if (!settings.automatic || !expectsDailyCopies(settings.frequency)) return null;
  if (!lastOk || now.getTime() - lastOk.getTime() <= NO_BACKUP_MS) return null;
  return { key: `nobackup:${lastOk.getTime()}`, what: SYSTEM_WORDS.noBackup, path: '/admin/backups' };
}

/** A phone offline over 30 minutes: an alert while another phone is online to carry it; 'log' when none is. */
export function phoneOfflineEvent(input: { offlineSince: string | null; otherOnline: boolean; name?: string }, now: Date): SystemEvent | 'log' | null {
  if (!input.offlineSince || now.getTime() - Date.parse(input.offlineSince) <= PHONE_OFFLINE_MS) return null;
  if (!input.otherOnline) return 'log';
  const what = input.name ? `the SMS phone '${input.name}' has been offline for over 30 minutes.` : SYSTEM_WORDS.phoneOffline;
  return { key: `phone:${input.name ? `${input.name}:` : ''}${input.offlineSince}`, what, path: '/admin/sms' };
}

export function createSystemSource(deps: {
  /** Active administrators (the sweep then keeps those with an SMS number and their switch on). */
  admins(): Promise<string[]>;
  appUrl: string;
  /** Checked at each sweep. */
  conditions?(at: Date): Promise<SystemEvent[]>;
}): SmsExtraSource & { raise(e: SystemEvent): void } {
  const queue: SystemEvent[] = [];
  const base = deps.appUrl.replace(/\/+$/, '');
  return {
    kind: 'SYSTEM',
    raise(e) {
      if (queue.length < 50) queue.push(e);
    },
    async plan(at) {
      const events = queue.splice(0, queue.length);
      if (deps.conditions) events.push(...(await deps.conditions(at)));
      if (events.length === 0) return [];
      const admins = await deps.admins();
      const out: PlannedExtra[] = [];
      for (const e of events) {
        const textIn = (lang: Lang) => systemSmsText(e.what, `${base}${e.path ?? '/admin/settings'}`, lang);
        const text = textIn('en');
        for (const userId of admins) out.push({ dedupeKey: `sys:${e.key}:${userId}`.slice(0, 191), kind: 'SYSTEM', userId, taskId: null, refId: null, refAt: null, dueDay: null, text, textIn });
      }
      return out;
    },
    async stop() {
      return new Map();
    },
  };
}

/** Background jobs' runs: 3 failures in a row raise one alert per job per 6 hours; a good run starts again. */
export function createJobStreaks(deps: { now: () => Date; raise(e: SystemEvent): void; words?: (job: string) => string }) {
  const fails = new Map<string, number>();
  const told = new Map<string, number>();
  return {
    record(job: string, ok: boolean) {
      if (ok) {
        fails.delete(job);
        return;
      }
      const n = (fails.get(job) ?? 0) + 1;
      fails.set(job, n);
      if (n < JOB_FAILS_IN_A_ROW) return;
      const t = deps.now().getTime();
      const last = told.get(job);
      if (last !== undefined && t - last < JOB_ALERT_EVERY_MS) return;
      told.set(job, t);
      deps.raise({ key: `job:${job}:${Math.floor(t / JOB_ALERT_EVERY_MS)}`, what: SYSTEM_WORDS.jobFailed(deps.words?.(job) ?? `background job "${job}"`), path: '/admin/error-log' });
    },
  };
}

/** Set while the server runs, cleared by a clean stop: found at start, the last run crashed. */
export function createCrashMarker(deps: { kv: KeyValue; now: () => Date }) {
  return {
    /** True: the last run didn't stop cleanly. */
    async start(): Promise<boolean> {
      const before = await deps.kv.read().catch(() => undefined);
      await deps.kv.write({ startedAt: deps.now().toISOString() }).catch(() => undefined);
      return !!before && typeof before === 'object' && 'startedAt' in (before as object);
    },
    async clear(): Promise<void> {
      await deps.kv.erase().catch(() => undefined);
    },
  };
}
