import { Link } from 'react-router-dom';
import { useState } from 'react';
import { Toggle } from '../components/ui/Toggle';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../components/ui/PageHeader';
import { COMPANIES_PAGE } from '../components/Sidebar';
import { Button } from '../components/ui/Button';
import { apiClient } from '../api/client';
import { systemSettingsApi } from '../api/system-settings';
import { tasksApi } from '../api/tasks';
import { LoadError } from '../components/ui/LoadError';
import { DailyEmailLog } from '../components/admin/DailyEmailLog';
import { workingHoursText } from '../components/admin/MeetingHoursSettings';
import { MovedSettingCard, NotificationCentreCard } from '../components/admin/NotificationCentreLinks';
import { isMeetingReminders, reminderSummary } from '../components/admin/meeting-reminder-words';
import { BackupSettings } from '../components/admin/BackupSettings';
import { AccountSettings } from '../components/admin/AccountSettings';
import { ErrorLogSettings } from '../components/admin/ErrorLogSettings';
import { TourSettingsCard } from '../components/training/manage/TourSettingsCard';
import { RoomsSwitchSettings } from '../components/rooms-switch/RoomsSwitchSettings';

const CARRY_STATUSES: { value: string; label: string }[] = [
  { value: 'BACKLOG', label: 'Backlog' },
  { value: 'TODO', label: 'To do' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'BLOCKED', label: 'Blocked' },
  { value: 'REVIEW', label: 'Review' },
];
const DEFAULT_STATUSES = CARRY_STATUSES.map((s) => s.value);
const STATUS_LABEL = new Map(CARRY_STATUSES.map((s) => [s.value, s.label] as const));
/** Sorts statuses the way the chips are laid out (unknown ones last). */
const byChipOrder = (a: string, b: string) => chipIndex(a) - chipIndex(b);
const chipIndex = (value: string) => { const i = DEFAULT_STATUSES.indexOf(value); return i < 0 ? DEFAULT_STATUSES.length : i; };

/**
 * The settings this page knows how to show, each with a formatter that returns plain text (or null
 * when the stored value isn't the expected shape). Anything else stored in system settings — AI
 * provider config, keys, tokens, internal documents — is never printed here: raw values can hold
 * secrets, and they belong on their own admin pages.
 */
const KNOWN_SETTINGS: { key: string; label: string; format: (v: unknown) => string | null }[] = [
  { key: 'companyName', label: 'Company name', format: (v) => (typeof v === 'string' && v.length <= 200 ? v : null) },
  { key: 'carryForward.enabled', label: 'Automatic carry-forward', format: (v) => (typeof v === 'boolean' ? (v ? 'On' : 'Off') : null) },
  {
    key: 'carryForward.statuses',
    label: 'Statuses that carry forward',
    format: (v) =>
      Array.isArray(v) && v.every((x) => typeof x === 'string')
        ? [...(v as string[])].sort(byChipOrder).map((x) => STATUS_LABEL.get(x) ?? x).join(', ') || 'None'
        : null,
  },
  { key: 'weeklySummary.enabled', label: 'Weekly management summary', format: (v) => (typeof v === 'boolean' ? (v ? 'On' : 'Off') : null) },
  { key: 'company.weekStart', label: 'Company week starts on', format: (v) => WEEK_START_LABEL[v as number] ?? null },
  {
    key: 'meetings.workingHours',
    label: 'Meeting hours',
    format: (v) => {
      const h = v as { days?: unknown; start?: unknown; end?: unknown } | null;
      return h && Array.isArray(h.days) && h.days.length && typeof h.start === 'string' && typeof h.end === 'string'
        ? workingHoursText({ days: h.days as number[], start: h.start, end: h.end })
        : null;
    },
  },
  { key: 'meetings.reminders', label: 'Meeting reminders', format: (v) => (isMeetingReminders(v) ? reminderSummary(v) : null) },
  { key: 'accounts.invitationDays', label: 'Invitation links last', format: (v) => (typeof v === 'number' && [1, 3, 7, 14].includes(v) ? (v === 1 ? '1 day' : `${v} days`) : null) },
  { key: 'errorLog.collectBrowserErrors', label: 'Collect browser errors', format: (v) => (typeof v === 'boolean' ? (v ? 'On' : 'Off') : null) },
  { key: 'rooms.enabled', label: 'Meeting rooms', format: (v) => (typeof v === 'boolean' ? (v ? 'On' : 'Off') : null) },
  { key: 'offline.enabled', label: 'Allow offline use in the installed app', format: (v) => (typeof v === 'boolean' ? (v ? 'On' : 'Off') : null) },
  { key: 'offline.maxDays', label: 'Offline copy may be used for', format: (v) => (v === 0 ? 'No limit' : v === 1 ? '1 day' : typeof v === 'number' && [7, 14, 30].includes(v) ? `${v} days` : null) },
];
/** The company week (the Management page's weeks and the weekly summary's day). */
const WEEK_STARTS: { value: 0 | 1 | 6; label: string }[] = [
  { value: 6, label: 'Saturday' },
  { value: 0, label: 'Sunday' },
  { value: 1, label: 'Monday' },
];
const WEEK_START_LABEL: Record<number, string> = { 0: 'Sunday', 1: 'Monday', 6: 'Saturday' };

/** Belt and braces: never show a key that looks secret, even if it were ever added above. */
const SECRET_KEY = /(^ai\.)|secret|token|password|api[-_.]?key|credential|private/i;

/** Known, safe settings as label/value rows; a count of everything else that's hidden. */
export function displayableSettings(settings: { key: string; value: unknown }[]): { rows: { key: string; label: string; value: string }[]; hidden: number } {
  const byKey = new Map(settings.map((s) => [s.key, s.value] as const));
  const rows: { key: string; label: string; value: string }[] = [];
  for (const def of KNOWN_SETTINGS) {
    if (!byKey.has(def.key) || SECRET_KEY.test(def.key)) continue;
    const value = def.format(byKey.get(def.key));
    if (value !== null) rows.push({ key: def.key, label: def.label, value });
  }
  return { rows, hidden: settings.length - rows.length };
}

export function SystemSettingsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['system-settings'], queryFn: () => systemSettingsApi(apiClient).list() });
  const settings = Array.isArray(q.data) ? q.data : [];
  const shown = displayableSettings(settings);
  const byKey = new Map(settings.map((s) => [s.key, s.value] as const));

  const enabled = byKey.has('carryForward.enabled') ? Boolean(byKey.get('carryForward.enabled')) : true;
  const statuses = Array.isArray(byKey.get('carryForward.statuses')) ? (byKey.get('carryForward.statuses') as string[]) : DEFAULT_STATUSES;
  // The weekly management summary is on, and the company week starts on Sunday, until an administrator changes them.
  const weeklyOn = byKey.get('weeklySummary.enabled') !== false;
  const storedWeekStart = byKey.get('company.weekStart');
  const weekStart = storedWeekStart === 1 || storedWeekStart === 6 ? storedWeekStart : 0;

  const [ranMsg, setRanMsg] = useState<string | null>(null);

  const [saveError, setSaveError] = useState<string | null>(null);
  const setMut = useMutation({
    mutationFn: ({ key, value }: { key: string; value: unknown }) => systemSettingsApi(apiClient).set(key, value),
    onSuccess: () => {
      setSaveError(null);
      void qc.invalidateQueries({ queryKey: ['system-settings'] });
      // The Workload page reads the daily limit and the working hours; the Management page the week start too;
      // /config says the company week start (everyone's default) and the weekly summary switch.
      void qc.invalidateQueries({ queryKey: ['workload'] });
      void qc.invalidateQueries({ queryKey: ['management'] });
      void qc.invalidateQueries({ queryKey: ['app-config'] });
    },
    onError: () => setSaveError('Couldn’t save the setting. Please try again.'),
  });
  const runMut = useMutation({
    mutationFn: () => tasksApi(apiClient).runCarryForward(),
    onSuccess: (res) => {
      setRanMsg(`Carried ${res.carried} task${res.carried === 1 ? '' : 's'} forward.`);
      qc.invalidateQueries({ queryKey: ['board'] });
    },
    onError: () => setRanMsg('Couldn’t run carry-forward.'),
  });

  // 1.34.1 (review 7 Dec 2026, row 27): the carry-forward controls wait for the stored settings. A change is worked
  // out from the settings on screen: a second quick click (before the first was saved and read back) undid the first,
  // and a click while they had failed to load saved the defaults over what was stored.
  const carryLocked = !q.isSuccess || q.isFetching || setMut.isPending;
  function toggleStatus(value: string) {
    if (carryLocked) return;
    const next = statuses.includes(value) ? statuses.filter((s) => s !== value) : [...statuses, value];
    setMut.mutate({ key: 'carryForward.statuses', value: next });
  }

  return (
    <div>
      <PageHeader eyebrow="Admin" title="System Settings" subtitle="Company-wide configuration." learn="admin" />

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Notification & Scheduling: working time, holidays, reminders and notification rules, per company. */}
        <NotificationCentreCard />
        {/* Project KPIs and User KPIs: each company's default targets (projects can set their own). */}
        <section className="card card-pad lg:col-span-2" aria-labelledby="kpi-targets-heading">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 id="kpi-targets-heading" className="eyebrow mb-1">
                KPI targets
              </h2>
              <p className="text-sm text-ink-2">On-time completion, days late, overdue, workload and the other KPIs’ default targets — for each company. A project’s manager can set the project’s own.</p>
            </div>
            <Link to="/admin/settings/kpis" className="inline-flex items-center rounded-lg border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-ground [@media(pointer:coarse)]:!min-h-11">
              Open KPI targets
            </Link>
          </div>
        </section>
        {/* Owner, 13 Nov: Companies lives here now (no longer in the left menu); the page and its address are unchanged. */}
        <section className="card card-pad lg:col-span-2" aria-labelledby="companies-heading">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 id="companies-heading" className="eyebrow mb-1">
                Companies
              </h2>
              <p className="text-sm text-ink-2">Each company’s name, logo, week and working hours, its people and its projects.</p>
            </div>
            <Link to={COMPANIES_PAGE.to} className="inline-flex items-center rounded-lg border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-ground [@media(pointer:coarse)]:!min-h-11">
              Open Companies
            </Link>
          </div>
        </section>

        {/* SMS alerts (11 Dec 2026): Super Urgent tasks by text message (Android SMS Gateway). */}
        <section className="card card-pad lg:col-span-2" aria-labelledby="sms-heading">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 id="sms-heading" className="eyebrow mb-1">
                SMS
              </h2>
              <p className="text-sm text-ink-2">Text messages for Super Urgent tasks, sent from an Android phone with the SMS Gateway app: the gateway, a test, reminder times and the SMS log.</p>
            </div>
            <Link to="/admin/settings/sms" className="inline-flex items-center rounded-lg border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-ground [@media(pointer:coarse)]:!min-h-11">
              Open SMS
            </Link>
          </div>
        </section>

        {/* Failed emails tried again (owner, 12 Dec 2026): every email of the last 90 days, with Send again. */}
        <section className="card card-pad lg:col-span-2" aria-labelledby="email-log-heading">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 id="email-log-heading" className="eyebrow mb-1">
                Email log
              </h2>
              <p className="text-sm text-ink-2">Every email of the last 90 days: sent, waiting to retry or failed, with the reason. Failed emails can be sent again.</p>
            </div>
            <Link to="/admin/settings/email-log" className="inline-flex items-center rounded-lg border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-ground [@media(pointer:coarse)]:!min-h-11">
              Open Email log
            </Link>
          </div>
        </section>

        {/* Door screen templates (Dec 2026): how the meeting room door screens look. */}
        <section className="card card-pad lg:col-span-2" aria-labelledby="door-screens-heading">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 id="door-screens-heading" className="eyebrow mb-1">
                Door screens
              </h2>
              <p className="text-sm text-ink-2">How the meeting room door screens look: 11 templates to preview and choose — for every room, or room by room.</p>
            </div>
            <Link to="/admin/settings/door-screens" className="inline-flex items-center rounded-lg border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-ground [@media(pointer:coarse)]:!min-h-11">
              Open Door screens
            </Link>
          </div>
        </section>

        {/* Carry-forward */}
        <section className="card card-pad">
          <h2 className="eyebrow mb-1">Task carry-forward</h2>
          <p className="mb-4 text-sm text-ink-2">
            At the start of each day, still-open tasks left on past days move onto today’s board. Completed tasks stay on their day.
          </p>
          {saveError ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{saveError}</p> : null}

          <div className="flex items-center justify-between border-t border-line py-3">
            <div>
              <div className="text-sm font-medium text-ink">Automatic carry-forward</div>
              <div className="text-xs text-ink-2">Runs nightly in the company time zone.</div>
            </div>
            <Toggle on={enabled} onChange={() => setMut.mutate({ key: 'carryForward.enabled', value: !enabled })} label="Automatic carry-forward" disabled={carryLocked} />
          </div>

          <div className="border-t border-line py-3">
            <div className="mb-2 text-sm font-medium text-ink">Statuses that carry forward</div>
            <div className="flex flex-wrap gap-2">
              {CARRY_STATUSES.map((s) => {
                const on = statuses.includes(s.value);
                return (
                  <label
                    key={s.value}
                    className={`flex cursor-pointer select-none items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[rgb(var(--c-brand-text))] ${
                      on ? 'border-brand bg-brand/10 text-brand' : 'border-line bg-surface text-ink-2 hover:border-brand/30'
                    } ${enabled && !carryLocked ? '' : 'pointer-events-none opacity-50'}`}
                  >
                    <input type="checkbox" className="sr-only" checked={on} onChange={() => toggleStatus(s.value)} disabled={!enabled || carryLocked} />
                    {s.label}
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-3 border-t border-line pt-3">
            <Button size="sm" variant="secondary" loading={runMut.isPending} disabled={!enabled} onClick={() => runMut.mutate()}>
              Run carry-forward now
            </Button>
            {!enabled ? (
              <span className="text-sm text-ink-2">Switch carry-forward on to run it.</span>
            ) : ranMsg ? (
              <span role="status" className="text-sm text-ink-2">{ranMsg}</span>
            ) : null}
          </div>
        </section>

        {/* Current settings — known, safe values only (never raw JSON). As tall as its content: often
            one line, which looked empty stretched to the carry-forward card beside it. */}
        <section className="card self-start p-5">
          <h2 className="eyebrow mb-3">Current settings</h2>
          {q.isLoading ? (
            <p className="text-ink-2">Loading…</p>
          ) : q.isError ? (
            <LoadError what="the settings" onRetry={() => void q.refetch()} />
          ) : shown.rows.length === 0 ? (
            <p className="text-ink-2">Everything is on its default setting.</p>
          ) : (
            <dl className="divide-y divide-line">
              {shown.rows.map((r) => (
                <div key={r.key} className="flex items-start justify-between gap-4 py-3">
                  <dt className="min-w-0 max-w-[60%] flex-none">
                    <span className="block text-sm text-ink">{r.label}</span>
                    <span className="block font-mono text-[11px] text-ink-3">{r.key}</span>
                  </dt>
                  <dd dir="auto" className="min-w-0 text-end text-sm font-medium text-ink">{r.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {!q.isLoading && !q.isError && shown.hidden > 0 ? (
            <p className="mt-3 text-xs text-ink-3">
              {shown.hidden} other setting{shown.hidden === 1 ? ' is' : 's are'} managed on {shown.hidden === 1 ? 'its' : 'their'} own page (for example AI Management) and {shown.hidden === 1 ? 'isn’t' : 'aren’t'} shown here.
            </p>
          ) : null}
        </section>

        {/* The weekly management summary email, and the company week it follows. */}
        <section className="card card-pad" aria-labelledby="weekly-summary-admin-heading">
          <h2 id="weekly-summary-admin-heading" className="eyebrow mb-1">Weekly management summary</h2>
          <p className="mb-4 text-sm text-ink-2">
            On the first working morning of each week, everyone who can see the Management page gets a short summary of their projects. Each
            person can also turn theirs off in Settings.
          </p>
          <div className="flex items-center justify-between border-t border-line py-3">
            <div>
              <div className="text-sm font-medium text-ink">Send the weekly summary</div>
              <div className="text-xs text-ink-2">For everyone, at each person’s daily email time.</div>
            </div>
            <Toggle on={weeklyOn} onChange={() => setMut.mutate({ key: 'weeklySummary.enabled', value: !weeklyOn })} label="Weekly management summary" />
          </div>
          <fieldset className="border-t border-line pt-3">
            <legend className="mb-2 text-sm font-medium text-ink">The company week starts on</legend>
            <div className="flex flex-wrap gap-2">
              {WEEK_STARTS.map((w) => (
                <label
                  key={w.value}
                  className={`relative flex cursor-pointer select-none items-center rounded-full border px-3 py-1.5 text-sm transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[rgb(var(--c-brand-text))] ${
                    weekStart === w.value ? 'border-brand bg-brand/10 text-brand' : 'border-line bg-surface text-ink-2 hover:border-brand/30'
                  }`}
                >
                  <input type="radio" name="company-week-start" className="sr-only" checked={weekStart === w.value} onChange={() => setMut.mutate({ key: 'company.weekStart', value: w.value })} />
                  {w.label}
                </label>
              ))}
            </div>
            <p className="mt-2 text-xs text-ink-2">
              The Management page’s weeks and the weekly summary’s day follow it (a company can have its own in Notification &amp; Scheduling → Working time).
            </p>
          </fieldset>
        </section>

        {/* 1.23.6: how long invitation links (and unused temporary passwords) last. */}
        <AccountSettings />

        {/* Dec 2026: Meeting rooms on or off for everyone (always shown here: the only way back). */}
        <RoomsSwitchSettings />

        {/* 12 Nov: the Learning Hub's first-time tour, on or off per company (moved here from the Learning Hub). */}
        <TourSettingsCard />

        {/* Meeting hours and meeting reminders moved into Notification & Scheduling (their cards link there). */}
        <MovedSettingCard heading="Meeting hours" headingId="meeting-hours-heading" text="The working days and hours meeting free times are suggested in — the company’s working time." tab="working-time" tabLabel="Working time" />
        <MovedSettingCard heading="Meeting reminders" headingId="meeting-reminders-heading" text="When meetings are reminded of, and whether by email too." tab="channels" tabLabel="Channels" />

        {/* The morning task emails: who got which, and how it went. */}
        <DailyEmailLog />

        {/* Data policy (owner, 12 Dec 2026): how long the logs and notifications are kept (docs/DATA-POLICY.md). Read-only. */}
        <section className="card card-pad self-start" aria-labelledby="data-keeping-heading">
          <h2 id="data-keeping-heading" className="eyebrow mb-1">
            Data keeping
          </h2>
          <p className="text-sm font-medium text-ink">Audit log: 1 year · Email log: 90 days · Notifications: 90 days after read</p>
          <p className="mt-1 text-xs text-ink-2">Older entries are removed automatically once a day. Unread notifications go after 180 days. SMS records are kept.</p>
        </section>

        {/* Nightly backups: the copies, Back up now, downloads and Google Drive. */}
        <BackupSettings />

        {/* 1.22.4: the Error log — browsers' errors, blocked files, slow pages and the server's own errors. */}
        <ErrorLogSettings />
      </div>
    </div>
  );
}
