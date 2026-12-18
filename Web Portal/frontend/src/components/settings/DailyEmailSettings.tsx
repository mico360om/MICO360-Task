import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { configApi } from '../../api/config';
import { notificationsApi, type DailyEmailPart, type DailyEmailPrefs, type DailyEmailTestResult, type NotificationPreferences } from '../../api/notifications';
import { ApiError } from '../../lib/api-client';
import { useDateSettings } from '../../lib/useDatePrefs';
import { SearchableSelect } from '../ui/SearchableSelect';
import { timeOptions } from '../ui/DateTimeField';
import { Toggle } from '../ui/Toggle';
import { DailyEmailPreviewDialog } from './DailyEmailPreviewDialog';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { msg, t as tx } from '../../lib/i18n';
import { zoneName } from '../../lib/time-zone-name';

const DEFAULTS: DailyEmailPrefs = { pending: true, completed: true, time: '06:00', schedule: true, urgent: true, managed: true, glance: true, week: true, priority: true, comingUp: true, projects: true };
const PREFS_KEY = ['notification-prefs'];
/** The section's address: the email's "Daily email settings" link opens it (/settings#daily-email; the Settings page scrolls to it). */
export const DAILY_EMAIL_ANCHOR = 'daily-email';

/** The parts of the email, in its order, with what each one holds (the redesign of Nov 2026). */
const PARTS: Array<{ key: DailyEmailPart; label: string; hint: string }> = [
  { key: 'glance', label: msg('Today at a glance'), hint: msg('Your open, in progress, not started and overdue tasks, and those done this week, as numbers.') },
  { key: 'week', label: msg('This week'), hint: msg('How many of this week’s tasks are done, and what you completed on each of the last 7 days.') },
  { key: 'priority', label: msg('By priority'), hint: msg('Your open tasks by priority: urgent, high, normal and low.') },
  { key: 'urgent', label: msg('Overdue and due today'), hint: msg('Your overdue tasks (most days late first) and those due today.') },
  { key: 'comingUp', label: msg('Coming up'), hint: msg('Your tasks due in the next 7 days, and those that start on a later day.') },
  { key: 'pending', label: msg('Other open tasks'), hint: msg('The rest of your open tasks — no due date, or due later — by project.') },
  { key: 'schedule', label: msg('Today’s meetings'), hint: msg('Your meetings today, by time.') },
  { key: 'completed', label: msg('Completed yesterday'), hint: msg('Your tasks completed since the last email.') },
  { key: 'projects', label: msg('Your projects'), hint: msg('If you run a project: how complete it is, what is overdue and what waits for your approval.') },
  { key: 'managed', label: msg('Others’ overdue and waiting tasks'), hint: msg('If you run a project: tasks assigned to others there that are overdue or wait for approval.') },
];
const anyOn = (d: DailyEmailPrefs) => PARTS.some((p) => d[p.key]);
const allParts = (on: boolean) => Object.fromEntries(PARTS.map((p) => [p.key, on])) as Record<DailyEmailPart, boolean>;

const BLOCKED = msg('Not sent: your email address is blocked after a bounce or spam complaint. Ask an administrator to check it.');

/** How "Send me a test" went (a server before 1.22 answered for its two emails). */
function testOutcome(r: DailyEmailTestResult): 'sent' | 'empty' | 'blocked' {
  if (r.daily) return r.daily;
  if (r.pending === 'blocked' || r.completed === 'blocked') return 'blocked';
  return r.pending === 'sent' || r.completed === 'sent' ? 'sent' : 'empty';
}

/** 44 px on a touch screen (`!`: the site's global touch rule gives buttons 32 px and would win otherwise). */
const touch = 'touch-wide:!min-h-11';
const linkClass = `inline-flex items-center font-semibold text-brand hover:underline ${touch}`;

/**
 * Settings → Daily email (1.22: one email each morning, in parts): on or off, the time it goes (in the
 * person's own time zone), each part on or off, and "Send me a test" (the real email, now). Only these
 * settings are saved here; the server keeps the rest as they are.
 */
export function DailyEmailSettings() {
  const qc = useQueryClient();
  const prefsQ = useQuery({ queryKey: PREFS_KEY, queryFn: () => notificationsApi(apiClient).getPreferences() });
  const configQ = useQuery({ queryKey: ['app-config'], queryFn: () => configApi(apiClient).get(), staleTime: Infinity, refetchOnWindowFocus: false });
  const { timeZone } = useDateSettings();
  // The server fills in every part; the defaults cover an answer without them.
  const daily: DailyEmailPrefs = { ...DEFAULTS, ...prefsQ.data?.dailyEmails };
  const on = anyOn(daily);
  const emailEnabled = configQ.data?.emailEnabled !== false;
  const [problem, setProblem] = useState<string | null>(null);
  const [testNote, setTestNote] = useState<{ ok: boolean; text: string } | null>(null);
  // "Preview my email" (owner, 10 Nov): your own email as it is now, here in the browser — before email is set up too.
  const [previewing, setPreviewing] = useState(false);

  const save = useMutation({
    // `knowsAllParts`: this page knows every part, so the server saves them as they are (an older app's
    // saves move the new parts with their old ones).
    mutationFn: (next: DailyEmailPrefs) => notificationsApi(apiClient).setPreferences({ dailyEmails: { ...next, knowsAllParts: true } }),
    onMutate: async (next) => {
      setProblem(null);
      await qc.cancelQueries({ queryKey: PREFS_KEY });
      const prev = qc.getQueryData<NotificationPreferences>(PREFS_KEY);
      qc.setQueryData<NotificationPreferences>(PREFS_KEY, { muted: [], ...prev, dailyEmails: next });
      return { prev };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(PREFS_KEY, ctx.prev);
      setProblem(e instanceof ApiError && e.status === 400 && e.message ? e.message : tx('Couldn’t save that change. Please try again.'));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: PREFS_KEY }),
  });

  const test = useMutation({
    mutationFn: () => notificationsApi(apiClient).sendDailyTest(),
    onMutate: () => setTestNote(null),
    onSuccess: (r) => {
      const outcome = testOutcome(r);
      // A blocked address gets nothing, so it is a problem, not a "sent".
      if (outcome === 'blocked') setTestNote({ ok: false, text: tx(BLOCKED) });
      else if (outcome === 'sent') setTestNote({ ok: true, text: tx('Sent your daily email as it is now. Check your inbox.') });
      else setTestNote({ ok: true, text: tx('There’s nothing in your daily email right now, so no test was sent.') });
    },
    onError: (e) => setTestNote({ ok: false, text: e instanceof ApiError && e.message ? e.message : tx('Couldn’t send the test. Check your connection and try again.') }),
  });

  return (
    <section id={DAILY_EMAIL_ANCHOR} className="card card-pad h-full scroll-mt-32 xl:scroll-mt-20" aria-labelledby="daily-emails-heading">
      <SettingCardTitle id="daily-emails-heading" icon="mail" chip={prefsQ.isSuccess ? (on ? { text: tx('On at {time}', { time: daily.time }), tone: 'success' } : { text: tx('Off'), tone: 'neutral' }) : null}>
        {tx('Daily email')}</SettingCardTitle>
      <p className="mb-4 text-sm text-ink-2">
        {tx('One email each morning with your day: your numbers and this week’s progress, what’s overdue, due today and coming up, your meetings and what was completed — and, if you run a project, how it is going. A part with nothing in it is left out, and with nothing in any part no email is sent.')}</p>
      {!emailEnabled ? (
        <p className="mb-4 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
          {tx('Email isn’t set up on this server yet, so this email can’t be sent. You can still choose what’s in it; it starts once an administrator sets up email.')}</p>
      ) : null}
      {problem ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
      <ul className="flex flex-col divide-y divide-line">
        <li className="flex items-center justify-between gap-4 py-3 first:pt-0">
          <div className="min-w-0">
            <div className="text-sm font-medium text-ink">{tx('Send me the daily email')}</div>
            <div className="text-xs text-ink-2">{on ? tx('Every morning, with the parts turned on below.') : tx('You get no daily email. Turn on any part to get it again.')}</div>
          </div>
          <Toggle on={on} onChange={() => save.mutate({ ...daily, ...allParts(!on) })} label={tx('Send me the daily email')} disabled={prefsQ.isLoading} />
        </li>
        <li className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0">
            <label htmlFor="daily-email-time" className="text-sm font-medium text-ink">{tx('Send it at')}</label>
            <div className="text-xs text-ink-2">
              {tx('In your time zone, {zone}.', { zone: zoneName(timeZone) })}{' '}
              <a href="#time-zone" className={linkClass}>{tx('Change the time zone')}</a>
            </div>
          </div>
          {/* The site's own 24-hour list ("06:00"), as in the task and meeting forms — not the browser's "06:00 AM". */}
          <SearchableSelect
            id="daily-email-time"
            size="lg"
            className="w-[6.5rem] flex-none"
            ariaLabel={tx('Send it at: {time}', { time: daily.time })}
            options={timeOptions(daily.time)}
            value={daily.time}
            disabled={prefsQ.isLoading}
            onChange={(t) => t !== daily.time && save.mutate({ ...daily, time: t })}
            emptyText={tx('No such time')}
          />
        </li>
      </ul>
      <fieldset className="mt-2 border-t border-line pt-3">
        <legend className="sr-only">{tx('What’s in the daily email')}</legend>
        <div aria-hidden="true" className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-2">{tx('What’s in it')}</div>
        <ul className="flex flex-col divide-y divide-line">
          {PARTS.map((p) => (
            <li key={p.key} className="flex items-center justify-between gap-4 py-3 last:pb-0">
              <div className="min-w-0">
                <div className="text-sm font-medium text-ink">{tx(p.label)}</div>
                <div className="text-xs text-ink-2">{tx(p.hint)}</div>
              </div>
              <Toggle on={daily[p.key]} onChange={() => save.mutate({ ...daily, [p.key]: !daily[p.key] })} label={tx(p.label)} disabled={prefsQ.isLoading} />
            </li>
          ))}
        </ul>
      </fieldset>
      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
        {emailEnabled ? (
          <button
            type="button"
            onClick={() => test.mutate()}
            disabled={test.isPending}
            className={`rounded-lg border border-line px-3 py-1.5 text-sm font-medium text-ink transition-colors hover:border-brand/30 hover:bg-ground disabled:opacity-60 ${touch}`}
          >
            {test.isPending ? tx('Sending…') : tx('Send me a test')}
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setPreviewing(true)}
          className={`rounded-lg border border-line px-3 py-1.5 text-sm font-medium text-ink transition-colors hover:border-brand/30 hover:bg-ground ${touch}`}
        >
          {tx('Preview my email')}</button>
        <a href="#notifications" className={`text-sm ${linkClass}`}>{tx('Notification settings')}</a>
        {testNote ? (
          <p role={testNote.ok ? 'status' : 'alert'} className={`w-full text-sm ${testNote.ok ? 'text-ink-2' : 'text-danger'}`}>
            {testNote.text}
          </p>
        ) : null}
      </div>
      {previewing ? (
        <DailyEmailPreviewDialog onClose={() => setPreviewing(false)} load={() => notificationsApi(apiClient).previewDailyEmail()} queryKey="daily-email-own-preview" />
      ) : null}
    </section>
  );
}
