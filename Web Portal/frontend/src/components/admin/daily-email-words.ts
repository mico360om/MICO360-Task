import type {
  DailyEmailKind,
  DailyEmailOverviewEmail,
  DailyEmailSendNowCounts,
  DailyEmailSendNowRun,
  DailyEmailSendResult,
  DailyEmailState } from '../../api/daily-emails';
import { zonedDayKey } from '../../lib/due-date';
import { msg, plural, t } from '../../lib/i18n';
import { intlLocale } from '../../lib/i18n/format';
import { dayTextL } from '../../lib/i18n/day-words-l10n';

/** The plain words for the daily emails on the admins' page (System Settings → Daily task emails). */

/**
 * 1.22: one daily email (the PENDING record). COMPLETED was the "Completed yesterday" email: no longer
 * sent, its records of earlier days still shown. KIND_LABEL heads an email's box; KIND_NAME is the
 * email in a sentence ("Send Bo’s daily email", "Sent the daily email to Bo").
 */
export const KIND_LABEL: Record<DailyEmailKind, string> = { PENDING: msg('Daily email'), COMPLETED: msg('Completed yesterday (old email)') };
export const KIND_NAME: Record<DailyEmailKind, string> = { PENDING: msg('daily'), COMPLETED: msg('“Completed yesterday”') };
/** The old email's record of a day: shown, never sent again (it is part of the daily email now). */
export const RETIRED_WHY = msg('Part of the daily email now, so it isn’t sent by itself.');

const tasksText = (n: number) => plural(n, { one: '{count} task', other: '{count} tasks' });
const attemptsText = (n: number) => plural(n, { one: '{count} attempt', other: '{count} attempts' });

/** "07:01" in a time zone. */
export function clock(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat(intlLocale(), { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
}
/** "Sat 24 Oct" for a 'YYYY-MM-DD' day ("Wed 30 Sep", never "Sept"). */
export function dayLabel(key: string): string {
  return dayTextL(key, { weekday: 'short', year: false });
}
/** "07:01" today (in that time zone), else "Sat 24 Oct, 07:01". */
export function when(iso: string, timeZone: string, now: Date = new Date()): string {
  const day = zonedDayKey(new Date(iso), timeZone);
  return day === zonedDayKey(now, timeZone) ? clock(iso, timeZone) : t('{day}, {time}', { day: dayLabel(day), time: clock(iso, timeZone) });
}

/** The next send: "due now", "today at 06:00", "tomorrow at 06:00" or "Sat 24 Oct at 06:00". */
export function nextSendText(iso: string | null, timeZone: string, now: Date = new Date()): string {
  if (!iso) return t('nothing planned (no one gets these emails)');
  if (new Date(iso).getTime() <= now.getTime()) return t('due now');
  const day = zonedDayKey(new Date(iso), timeZone);
  const today = zonedDayKey(now, timeZone);
  const tomorrow = zonedDayKey(new Date(Date.parse(`${today}T12:00:00Z`) + 864e5), 'UTC');
  const at = clock(iso, timeZone);
  return day === today ? t('today at {time}', { time: at }) : day === tomorrow ? t('tomorrow at {time}', { time: at }) : t('{day} at {time}', { day: dayLabel(day), time: at });
}

/** The server isn't checking although emails are due: when it last did, said plainly. */
export function checkLateText(lastCheckedAt: string | null, timeZone: string, now: Date = new Date()): string {
  return lastCheckedAt
    ? t('The server hasn’t checked since {when} — emails due since then haven’t gone.', { when: when(lastCheckedAt, timeZone, now) })
    : t('The server hasn’t checked yet — emails that are due haven’t gone.');
}

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';
export const STATE_TONE: Record<DailyEmailState, Tone> = {
  SENT: 'success', SKIPPED: 'neutral', DUE: 'info', LATE: 'warning', SENDING: 'info', RETRY: 'warning', FAILED: 'danger', OFF: 'neutral', NONE: 'neutral',
};

/** One email's state on the day shown, in the person's own time zone. */
export function stateText(e: DailyEmailOverviewEmail, timeZone: string, now: Date = new Date()): string {
  switch (e.state) {
    case 'SENT': {
      const parts = [e.sentAt ? t('Sent at {when}', { when: when(e.sentAt, timeZone, now) }) : t('Sent'), tasksText(e.taskCount)];
      if (e.attempts > 1) parts.push(attemptsText(e.attempts));
      if (e.lastError) parts.push(t('the last resend didn’t go: {error}', { error: e.lastError }));
      return parts.join(' · ');
    }
    case 'SKIPPED':
      // Why, when there was another reason than an empty email (a blocked address, no longer active).
      return e.lastError ? t('Skipped — {reason}', { reason: e.lastError }) : t('Skipped — nothing to send');
    case 'DUE':
      if (!e.dueAt) return t('Still to come');
      return new Date(e.dueAt).getTime() > now.getTime() ? t('Still to come at {when}', { when: when(e.dueAt, timeZone, now) }) : t('Due since {when} — not sent yet', { when: when(e.dueAt, timeZone, now) });
    case 'LATE':
      return e.dueAt ? t('Due since {when} — not sent yet', { when: when(e.dueAt, timeZone, now) }) : t('Due — not sent yet');
    case 'SENDING':
      return t('Being sent now…');
    case 'RETRY':
    {
      const vars = { attempts: attemptsText(e.attempts), error: e.lastError ?? '', when: e.nextAttemptAt ? when(e.nextAttemptAt, timeZone, now) : '' };
      if (e.nextAttemptAt) return e.lastError ? t('Retrying at {when} ({attempts} so far): {error}', vars) : t('Retrying at {when} ({attempts} so far)', vars);
      return e.lastError ? t('Retrying ({attempts} so far): {error}', vars) : t('Retrying ({attempts} so far)', vars);
    }
    case 'FAILED':
      return e.lastError ? t('Failed after {attempts}: {error}', { attempts: attemptsText(e.attempts), error: e.lastError }) : t('Failed after {attempts}', { attempts: attemptsText(e.attempts) });
    case 'OFF':
      return t('Turned off');
    case 'NONE':
      return t('No email that day');
    default:
      return String(e.state); // a state this page doesn't know yet (a newer server), as it is
  }
}

/**
 * How many people match the search and filters: "3 people match". `keptShown`: cards kept in view after
 * a send are shown though they no longer match, so none matching isn't "no one" above them.
 */
export function matchCountText(n: number, keptShown = false): string {
  if (n === 0) return keptShown ? t('No one else matches now') : t('No one matches');
  return plural(n, { one: '{count} person matches', other: '{count} people match' });
}

/**
 * Who a page of the list shows (counting from 1): "Showing 21–40 of 63 people", or "Showing all 63
 * people". `spoken`: "21 to 40" (screen readers often skip the dash).
 */
export function showingText(from: number, to: number, total: number, spoken = false): string {
  if (total === 1) return t('Showing 1 person');
  if (from <= 1 && to >= total) return plural(total, { one: 'Showing all {count} people', other: 'Showing all {count} people' });
  if (from === to) return t('Showing person {from} of {total}', { from, total });
  return spoken
    ? plural(total, { one: 'Showing {from} to {to} of {count} people', other: 'Showing {from} to {to} of {count} people' }, { from, to })
    : plural(total, { one: 'Showing {from}–{to} of {count} people', other: 'Showing {from}–{to} of {count} people' }, { from, to });
}

/** "Page 2 of 4". */
export function pageText(page: number, pages: number): string {
  return t('Page {page} of {pages}', { page, pages });
}

/**
 * What is read out when the list changes (another page, a search, a filter): how many match a search
 * or filter, and who the page shows. "25 people match. Showing 1 to 20 of 25 people. Page 1 of 2."
 */
export function listShownText(s: { from: number; to: number; total: number; page: number; pages: number; filtered: boolean; matching: number }): string {
  if (s.total === 0) return s.filtered ? t('No one matches these filters.') : '';
  const parts: string[] = [];
  if (s.filtered) parts.push(matchCountText(s.matching, s.matching < s.total));
  // With a filter on one page, the count says it all (unless someone kept in view no longer matches).
  if (!s.filtered || s.pages > 1 || s.matching !== s.total) parts.push(showingText(s.from, s.to, s.total, true));
  if (s.pages > 1) parts.push(pageText(s.page, s.pages));
  return parts.map((p) => `${p}.`).join(' ');
}

/** How "Send today's emails now" went, in a sentence or a few. */
export function sendNowText(r: Partial<DailyEmailSendNowCounts>): string {
  const n = (k: keyof DailyEmailSendNowCounts) => r[k] ?? 0;
  const parts = [n('sent') ? plural(n('sent'), { one: 'Sent {count} email.', other: 'Sent {count} emails.' }) : t('No emails were sent.')];
  if (n('skipped')) parts.push(plural(n('skipped'), { one: '{count} had nothing to send.', other: '{count} had nothing to send.' }));
  if (n('blocked')) parts.push(plural(n('blocked'), { one: '{count} was not sent: the address is blocked after a bounce or spam complaint.', other: '{count} were not sent: the address is blocked after a bounce or spam complaint.' }));
  const failed = n('failed');
  const retrying = n('retrying');
  if (failed) {
    if (retrying === failed) parts.push(plural(failed, { one: '{count} couldn’t be sent; it will be tried again.', other: '{count} couldn’t be sent; they will be tried again.' }));
    else if (retrying) parts.push(plural(failed, { one: '{count} couldn’t be sent ({retrying} will be tried again).', other: '{count} couldn’t be sent ({retrying} will be tried again).' }, { retrying }));
    else parts.push(plural(failed, { one: '{count} couldn’t be sent.', other: '{count} couldn’t be sent.' }));
  }
  if (n('errors')) parts.push(plural(n('errors'), { one: '{count} ran into a problem on the server; the server tries it again by itself.', other: '{count} ran into a problem on the server; the server tries them again by itself.' }));
  if (n('sending')) parts.push(plural(n('sending'), { one: '{count} was already being sent.', other: '{count} were already being sent.' }));
  if (n('alreadyDone')) parts.push(plural(n('alreadyDone'), { one: '{count} was already done today.', other: '{count} were already done today.' }));
  if (n('notYet')) parts.push(plural(n('notYet'), { one: '{count} isn’t due yet and will go at the person’s own time.', other: '{count} aren’t due yet and will go at the person’s own time.' }));
  return parts.join(' ');
}

/** How far "Send today's emails now" has got: "Sending today's emails… 34 of 120 people done." */
export function runProgressText(run: DailyEmailSendNowRun): string {
  return run.total === null
    ? t('Sending today’s emails…')
    : plural(run.total, { one: 'Sending today’s emails… {done} of {count} person done.', other: 'Sending today’s emails… {done} of {count} people done.' }, { done: run.done });
}

/** A finished "Send today's emails now", read out when it ends: "Today's emails: sent 9 emails. …". */
export function runDoneText(run: DailyEmailSendNowRun): string {
  const text = sendNowText(run.counts);
  const said = t('Today’s emails: {result}', { result: `${text.charAt(0).toLowerCase()}${text.slice(1)}` });
  return run.error ? t('{done} It stopped early: {error}', { done: said, error: run.error }) : said;
}

/** How one person's email went: the words, and whether it is a problem. */
export function sendResultText(r: DailyEmailSendResult, resend: boolean, timeZone: string): { ok: boolean; text: string } {
  const one = r.results[0];
  if (!one) return { ok: true, text: t('Nothing was sent.') };
  const known = KIND_NAME[one.kind];
  const label = known ? t(known) : one.kind;
  const name = r.name;
  switch (one.outcome) {
    case 'sent':
      return { ok: true, text: resend ? t('Sent the {label} email to {name} again.', { label, name }) : t('Sent the {label} email to {name}.', { label, name }) };
    case 'empty':
      return resend
        ? { ok: true, text: t('There’s nothing in the {label} email now, so it wasn’t sent again. The one they got earlier still counts.', { label }) }
        : { ok: true, text: t('There’s nothing in the {label} email for {name} right now, so it wasn’t sent.', { label, name }) };
    case 'blocked':
      return resend
        ? { ok: false, text: t('Not sent again: {name}’s address is blocked after a bounce or spam complaint. The one they got earlier still counts.', { name }) }
        : { ok: false, text: t('Not sent: {name}’s address is blocked after a bounce or spam complaint.', { name }) };
    case 'already-sent':
      return {
        ok: true,
        text: one.sentAt
          ? t('{name} already got today’s {label} email at {time}.', { name, label, time: when(one.sentAt, timeZone) })
          : t('{name} already got today’s {label} email.', { name, label }),
      };
    case 'already-done':
      return { ok: true, text: t('Today’s {label} email for {name} is already done.', { label, name }) };
    case 'busy':
      return { ok: true, text: t('The {label} email to {name} is being sent right now.', { label, name }) };
    case 'not-yet':
      return {
        ok: true,
        text: r.time
          ? t('It isn’t {name}’s time yet ({time}, their time), so it wasn’t sent.', { name, time: r.time })
          : t('It isn’t {name}’s time yet, so it wasn’t sent.', { name }),
      };
    case 'retry':
      return {
        ok: false,
        text: one.error
          ? t('Couldn’t send the {label} email ({error}). It will be tried again in a few minutes.', { label, error: one.error })
          : t('Couldn’t send the {label} email. It will be tried again in a few minutes.', { label }),
      };
    case 'failed':
      if (resend) {
        return {
          ok: false,
          text: one.error
            ? t('Couldn’t send the {label} email again ({error}). The one they got earlier still counts.', { label, error: one.error })
            : t('Couldn’t send the {label} email again. The one they got earlier still counts.', { label }),
        };
      }
      return { ok: false, text: one.error ? t('Couldn’t send the {label} email ({error}).', { label, error: one.error }) : t('Couldn’t send the {label} email.', { label }) };
    case 'off':
      return { ok: false, text: t('{name} turned this email off.', { name }) };
    default:
      return { ok: true, text: String(one.outcome) };
  }
}
