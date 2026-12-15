import { z } from 'zod';

/**
 * Site-down alert (owner, Dec 2026: "Admins get an SMS or email if the site stops answering or new errors pile up in the
 * Error log"). Two halves:
 *
 * 1. Errors piling up — inside the app: a sweep looks at the Error log every 5 minutes and tells the administrators
 *    (SMS "System alerts" + email, the same delivery as the other system alerts) when, in the last 15 minutes,
 *    - at least `serverErrors` server errors happened, or
 *    - at least `anyErrors` errors of any kind happened (network and blocked — the person's own connection or browser —
 *      and update restarts left out), or
 *    - a server error first seen within the hour happened at least `newErrorRepeats` times.
 *    At most one alert per hour of each kind; several kinds at once make one alert.
 * 2. The site not answering — the app can't say so itself: scripts/site-watchdog.mjs, run by the host's cron every
 *    5 minutes, checks /api/v1/health and texts / emails the administrators itself; it writes its last check into
 *    `site_watch`, which the System Settings card shows (a warning when it hasn't run for 15 minutes).
 *
 * Kept in system_settings `siteAlerts` (thresholds) and `siteAlerts.state` (when each kind last went out); neither is
 * in the general settings API.
 */

export const SITE_ALERTS_KEY = 'siteAlerts';
export const SITE_ALERTS_STATE_KEY = 'siteAlerts.state';

/** "In the last 15 minutes". */
export const WINDOW_MS = 15 * 60 * 1000;
/** At most one alert per hour of each kind; a "new" server error is one first seen within this hour too. */
export const ALERT_EVERY_MS = 60 * 60 * 1000;
/** The site check runs every 5 minutes: none for 15 minutes means it isn't running. */
export const WATCHDOG_STALE_MS = 15 * 60 * 1000;
/** The Error log kinds that never count: the person's own network or browser, and the restart at each update. */
export const NOT_COUNTED_KINDS = ['NETWORK', 'BLOCKED', 'UPDATE'] as const;

export interface SiteAlertSettings {
  /** The error pile-up alerts (the site check has no switch here: it runs while its cron job does). */
  on: boolean;
  serverErrors: number;
  anyErrors: number;
  newErrorRepeats: number;
}

export const DEFAULT_SITE_ALERT_SETTINGS: SiteAlertSettings = { on: true, serverErrors: 10, anyErrors: 25, newErrorRepeats: 5 };

export const LIMITS = {
  serverErrors: { min: 3, max: 500 },
  anyErrors: { min: 5, max: 1000 },
  newErrorRepeats: { min: 2, max: 100 },
} as const;

export const SITE_ALERT_WORDS = {
  serverErrors: `Server errors: a whole number from ${LIMITS.serverErrors.min} to ${LIMITS.serverErrors.max}.`,
  anyErrors: `Errors of any kind: a whole number from ${LIMITS.anyErrors.min} to ${LIMITS.anyErrors.max}.`,
  newErrorRepeats: `A new server error: a whole number from ${LIMITS.newErrorRepeats.min} to ${LIMITS.newErrorRepeats.max}.`,
  invalid: 'Check the alert settings.',
  notRunning: 'The site check isn’t running — add the cron job.',
} as const;

/** "Send test alert" (one SMS, GSM characters only). */
export const SITE_ALERT_TEST_SMS = 'MICO360 test alert: site alerts reach this phone. Nothing is wrong.';
export const SITE_ALERT_TEST_EMAIL =
  'This is a test from System Settings → Site alerts. Real alerts come here (and by SMS, for administrators with System alerts on) when errors pile up in the Error log or the site stops answering. Nothing is wrong.';

const count = (k: keyof typeof LIMITS) =>
  z
    .number({ error: SITE_ALERT_WORDS[k] })
    .int({ error: SITE_ALERT_WORDS[k] })
    .min(LIMITS[k].min, { error: SITE_ALERT_WORDS[k] })
    .max(LIMITS[k].max, { error: SITE_ALERT_WORDS[k] });

const settingsSchema = z
  .object({ on: z.boolean({ error: SITE_ALERT_WORDS.invalid }), serverErrors: count('serverErrors'), anyErrors: count('anyErrors'), newErrorRepeats: count('newErrorRepeats') })
  .strict();

/** An administrator's save, checked (whole numbers in range); a plain sentence when it isn't. */
export function parseSiteAlertSettings(input: unknown): { ok: true; value: SiteAlertSettings } | { ok: false; message: string } {
  const r = settingsSchema.safeParse(input);
  if (r.success) return { ok: true, value: r.data };
  const issue = r.error.issues[0];
  const message = issue?.code === 'unrecognized_keys' || !issue?.message || !Object.values(SITE_ALERT_WORDS).includes(issue.message as never) ? SITE_ALERT_WORDS.invalid : issue.message;
  return { ok: false, message };
}

/** What is saved, read leniently: a missing or odd value takes its default (MariaDB may give JSON back as text). */
export function readSiteAlertSettings(raw: unknown): SiteAlertSettings {
  let v = raw;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      v = null;
    }
  }
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const num = (k: keyof typeof LIMITS) => {
    const n = o[k];
    return typeof n === 'number' && Number.isInteger(n) && n >= LIMITS[k].min && n <= LIMITS[k].max ? n : DEFAULT_SITE_ALERT_SETTINGS[k];
  };
  return { on: typeof o.on === 'boolean' ? o.on : DEFAULT_SITE_ALERT_SETTINGS.on, serverErrors: num('serverErrors'), anyErrors: num('anyErrors'), newErrorRepeats: num('newErrorRepeats') };
}

/** The Error log over the last 15 minutes (open rows only — "Mark as fixed" ones are the administrator's call). */
export interface ErrorWindowFacts {
  /** Server errors that happened in the window. */
  server: number;
  /** Errors of every counted kind (all but NOT_COUNTED_KINDS). */
  any: number;
  /** Server errors first seen within the hour, with how many times each happened (most first). */
  newServer: { id: string; title: string; count: number }[];
}

export type PileUpKind = 'new' | 'server' | 'any';
/** When each kind last went out (ISO). */
export type LastAlerts = Partial<Record<PileUpKind, string>>;

export interface PileUpAlert {
  kinds: PileUpKind[];
  /** The SMS's words, after "MICO360 alert: ". */
  what: string;
  /** The email. */
  title: string;
  message: string;
  path: string;
}

const short = (title: string, max = 50) => {
  const clean = title.replace(/\s+/g, ' ').trim().replace(/"/g, '”');
  const chars = [...clean];
  return chars.length <= max ? clean : `${chars.slice(0, max - 3).join('').trimEnd()}...`;
};
const times = (n: number) => (n === 1 ? '1 time' : `${n} times`);

/** Errors piling up: one alert (or null) for what is over its limit and hasn't gone out in the last hour. */
export function errorPileUp(s: SiteAlertSettings, f: ErrorWindowFacts, last: LastAlerts, now: Date): PileUpAlert | null {
  if (!s.on) return null;
  const quiet = (k: PileUpKind) => {
    const at = last[k] ? Date.parse(last[k]!) : NaN;
    return Number.isFinite(at) && now.getTime() - at < ALERT_EVERY_MS;
  };
  const fresh = f.newServer.filter((g) => g.count >= s.newErrorRepeats).sort((a, b) => b.count - a.count)[0];
  const fired: PileUpKind[] = [];
  if (fresh && !quiet('new')) fired.push('new');
  if (f.server >= s.serverErrors && !quiet('server')) fired.push('server');
  if (f.any >= s.anyErrors && !quiet('any')) fired.push('any');
  if (fired.length === 0) return null;

  const parts: string[] = [];
  let newPart: string | null = null;
  const lines: string[] = [];
  if (fired.includes('new') && fresh) {
    newPart = `a new server error happened ${times(fresh.count)}: "${short(fresh.title)}".`;
    lines.push(`A new server error happened ${times(fresh.count)} within the hour: “${short(fresh.title, 200)}”.`);
  }
  const server = fired.includes('server');
  const any = fired.includes('any');
  if (server && any) parts.push(`${f.server} server errors and ${f.any} errors in all in the last 15 minutes.`);
  else if (server) parts.push(`${f.server} server errors in the last 15 minutes.`);
  else if (any) parts.push(`${f.any} errors in the last 15 minutes.`);
  if (server) lines.push(`${f.server} server errors in the last 15 minutes (the limit is ${s.serverErrors}).`);
  if (any) lines.push(`${f.any} errors in the last 15 minutes, server and browser (the limit is ${s.anyErrors}).`);

  const title = fired.length > 1 ? 'Errors are piling up' : fired[0] === 'new' ? 'A new server error keeps happening' : fired[0] === 'server' ? 'Server errors are piling up' : 'Errors are piling up';
  return {
    kinds: fired,
    // The counts first: a long error title is what gets cut when it is all too long for one SMS.
    what: [...parts, ...(newPart ? [parts.length ? newPart.replace(/^a/, 'A') : newPart] : [])].join(' '),
    title,
    message: `${lines.join(' ')} Open the Error log to see what is happening. (You get this at most once an hour for each kind; change the limits in System Settings → Site alerts.)`,
    path: '/admin/error-log',
  };
}

/** The site check's last run (`site_watch`), as the script wrote it. */
export interface SiteWatchRow {
  checkedAt: Date;
  ok: boolean;
  detail: string | null;
  downSince: Date | null;
  lastAlertAt: Date | null;
  lastAlert: string | null;
}

export interface WatchdogView {
  /** never: no check yet; ok / down: the last check's answer; stale: no check for 15 minutes. */
  state: 'never' | 'ok' | 'down' | 'stale';
  checkedAt: string | null;
  detail: string | null;
  downSince: string | null;
  lastAlertAt: string | null;
  lastAlert: string | null;
  warning: string | null;
}

export function watchdogView(row: SiteWatchRow | null, now: Date): WatchdogView {
  if (!row) return { state: 'never', checkedAt: null, detail: null, downSince: null, lastAlertAt: null, lastAlert: null, warning: SITE_ALERT_WORDS.notRunning };
  const stale = now.getTime() - row.checkedAt.getTime() > WATCHDOG_STALE_MS;
  return {
    state: stale ? 'stale' : row.ok ? 'ok' : 'down',
    checkedAt: row.checkedAt.toISOString(),
    detail: row.detail,
    downSince: row.downSince ? row.downSince.toISOString() : null,
    lastAlertAt: row.lastAlertAt ? row.lastAlertAt.toISOString() : null,
    lastAlert: row.lastAlert,
    warning: stale ? SITE_ALERT_WORDS.notRunning : null,
  };
}
