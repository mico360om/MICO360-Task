import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Toggle } from '../components/ui/Toggle';
import { Button } from '../components/ui/Button';
import { LoadError } from '../components/ui/LoadError';
import { apiClient } from '../api/client';
import { systemSettingsApi } from '../api/system-settings';
import { tasksApi } from '../api/tasks';
import { smsApi } from '../api/sms';
import { whatsappApi } from '../api/whatsapp';
import { WHATSAPP_CONFIG_KEY, whatsappChip } from '../lib/whatsapp-status';
import { aiApi, type AiConfig } from '../api/ai';
import { TWO_STEP_KEY, twoStepApi, type TwoStepStatus } from '../api/two-step';
import { AI_CONFIG_KEY } from '../components/ai-settings/shared';
import { TOUCH_TALL } from '../lib/touch';
import { DailyEmailLog } from '../components/admin/DailyEmailLog';
import { workingHoursText } from '../components/admin/MeetingHoursSettings';
import { isMeetingReminders, reminderSummary } from '../components/admin/meeting-reminder-words';
import { BackupSettings } from '../components/admin/BackupSettings';
import { AccountSettings, InstalledAppSettings } from '../components/admin/AccountSettings';
import { ErrorLogSettings } from '../components/admin/ErrorLogSettings';
import { SiteAlertSettings } from '../components/admin/SiteAlertSettings';
import { LearningDefaultsCard } from '../components/training/manage/LearningDefaultsCard';
import { TourSettingsCard } from '../components/training/manage/TourSettingsCard';
import { RoomsSwitchSettings } from '../components/rooms-switch/RoomsSwitchSettings';
import { SETTINGS, SETTINGS_CATEGORIES, matchesSetting } from '../components/admin/settings-hub/catalog';
import { SettingCardTitle, type SettingChip } from '../components/settings-hub/SettingCardTitle';
import { SettingLinkCard } from '../components/admin/settings-hub/SettingLinkCard';
import { SettingsHub } from '../components/settings-hub/SettingsHub';
import { msg, plural, t } from '../lib/i18n';

const CARRY_STATUSES: { value: string; label: string }[] = [
  { value: 'BACKLOG', label: msg('Backlog') },
  { value: 'TODO', label: msg('To do') },
  { value: 'IN_PROGRESS', label: msg('In progress') },
  { value: 'BLOCKED', label: msg('Blocked') },
  { value: 'REVIEW', label: msg('Review') },
];
const DEFAULT_STATUSES = CARRY_STATUSES.map((s) => s.value);
const STATUS_LABEL = new Map(CARRY_STATUSES.map((s) => [s.value, s.label] as const));
/** Sorts statuses the way the chips are laid out (unknown ones last). */
const byChipOrder = (a: string, b: string) => chipIndex(a) - chipIndex(b);
const chipIndex = (value: string) => { const i = DEFAULT_STATUSES.indexOf(value); return i < 0 ? DEFAULT_STATUSES.length : i; };

const onOff = (v: unknown): string | null => (typeof v === 'boolean' ? (v ? t('On') : t('Off')) : null);
const daysText = (n: number) => plural(n, { one: '{count} day', other: '{count} days' });

/**
 * The settings this page knows how to show, each with a formatter that returns plain text (or null
 * when the stored value isn't the expected shape). Anything else stored in system settings — AI
 * provider config, keys, tokens, internal documents — is never printed here: raw values can hold
 * secrets, and they belong on their own admin pages.
 */
const KNOWN_SETTINGS: { key: string; label: string; format: (v: unknown) => string | null }[] = [
  { key: 'companyName', label: msg('Company name'), format: (v) => (typeof v === 'string' && v.length <= 200 ? v : null) },
  { key: 'carryForward.enabled', label: msg('Automatic carry-forward'), format: onOff },
  {
    key: 'carryForward.statuses',
    label: msg('Statuses that carry forward'),
    format: (v) =>
      Array.isArray(v) && v.every((x) => typeof x === 'string')
        ? [...(v as string[])].sort(byChipOrder).map((x) => { const l = STATUS_LABEL.get(x); return l ? t(l) : x; }).join(t(', ')) || t('None')
        : null,
  },
  { key: 'weeklySummary.enabled', label: msg('Weekly management summary'), format: onOff },
  { key: 'company.weekStart', label: msg('Company week starts on'), format: (v) => { const l = WEEK_START_LABEL[v as number]; return l ? t(l) : null; } },
  {
    key: 'meetings.workingHours',
    label: msg('Meeting hours'),
    format: (v) => {
      const h = v as { days?: unknown; start?: unknown; end?: unknown } | null;
      return h && Array.isArray(h.days) && h.days.length && typeof h.start === 'string' && typeof h.end === 'string'
        ? workingHoursText({ days: h.days as number[], start: h.start, end: h.end })
        : null;
    },
  },
  { key: 'meetings.reminders', label: msg('Meeting reminders'), format: (v) => (isMeetingReminders(v) ? reminderSummary(v) : null) },
  { key: 'accounts.invitationDays', label: msg('Invitation links last'), format: (v) => (typeof v === 'number' && [1, 3, 7, 14].includes(v) ? daysText(v) : null) },
  { key: 'errorLog.collectBrowserErrors', label: msg('Collect browser errors'), format: onOff },
  { key: 'rooms.enabled', label: msg('Meeting rooms'), format: onOff },
  // Retired in 1.41 (everyone may choose Arabic): kept so its old changes still read right in the history.
  { key: 'language.arabicPreview', label: msg('Arabic (preview)'), format: (v) => (v === 'off' ? t('Nobody') : v === 'admins' ? t('Administrators') : v === 'everyone' ? t('Everyone') : null) },
  { key: 'offline.enabled', label: msg('Allow offline use in the installed app'), format: onOff },
  { key: 'offline.maxDays', label: msg('Offline copy may be used for'), format: (v) => (v === 0 ? t('No limit') : v === 1 ? daysText(1) : typeof v === 'number' && [7, 14, 30].includes(v) ? daysText(v) : null) },
];
/** The company week (the Management page's weeks and the weekly summary's day). */
const WEEK_STARTS: { value: 0 | 1 | 6; label: string }[] = [
  { value: 6, label: msg('Saturday') },
  { value: 0, label: msg('Sunday') },
  { value: 1, label: msg('Monday') },
];
const WEEK_START_LABEL: Record<number, string> = { 0: msg('Sunday'), 1: msg('Monday'), 6: msg('Saturday') };

/** Belt and braces: never show a key that looks secret, even if it were ever added above. */
const SECRET_KEY = /(^ai\.)|secret|token|password|api[-_.]?key|credential|private/i;

/** Known, safe settings as label/value rows; a count of everything else that's hidden. */
export function displayableSettings(settings: { key: string; value: unknown }[]): { rows: { key: string; label: string; value: string }[]; hidden: number } {
  const byKey = new Map(settings.map((s) => [s.key, s.value] as const));
  const rows: { key: string; label: string; value: string }[] = [];
  for (const def of KNOWN_SETTINGS) {
    if (!byKey.has(def.key) || SECRET_KEY.test(def.key)) continue;
    const value = def.format(byKey.get(def.key));
    if (value !== null) rows.push({ key: def.key, label: t(def.label), value });
  }
  return { rows, hidden: settings.length - rows.length };
}

/** System Settings → SMS's own query (the SMS page reads the same): the hub's chip shares its answer. */
const SMS_CONFIG_KEY = ['sms', 'config'] as const;

/** The SMS card's chip: set up and on, set up and off, or not set up. */
function smsChip(v: unknown): SettingChip | null {
  const c = v as { configured?: unknown; enabled?: unknown } | null | undefined;
  if (!c || typeof c !== 'object') return null;
  if (c.configured !== true) return { text: t('Not set up'), tone: 'warning' };
  return c.enabled === true ? { text: t('On'), tone: 'success' } : { text: t('Off'), tone: 'neutral' };
}

/** The AI card's chip: Automatic picks the chat model, one was chosen by hand, or no model is switched on. */
function aiChip(v: unknown): SettingChip | null {
  const c = v as Partial<AiConfig> | null | undefined;
  if (!c || typeof c !== 'object' || !Array.isArray(c.providers)) return null;
  const chosen = c.defaults?.chat ?? null;
  const automatic = c.automatic?.chat ?? null;
  if (!chosen && !automatic) return { text: t('No model on'), tone: 'warning' };
  return chosen ? { text: t('Chosen model'), tone: 'info' } : { text: t('Automatic'), tone: 'success' };
}

/** The two-step card's chip. */
function twoStepChip(v: unknown): SettingChip | null {
  const s = v as Partial<TwoStepStatus> | null | undefined;
  if (!s || typeof s !== 'object' || typeof s.on !== 'boolean') return null;
  return s.on ? { text: t('On'), tone: 'success' } : { text: t('Off'), tone: 'danger' };
}

/**
 * System Settings (owner, 12 Dec 2026 redesign): every company-wide setting, grouped by area, with a search box (the
 * page's `/` shortcut) and a menu of the areas. Settings changed right here keep their own cards and save as before;
 * the rest are cards that open their own pages, with a status chip where the state is already known.
 */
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
  // Manage rooms opens only while meeting rooms are on (its page says so otherwise): no card while they're off.
  const roomsOn = byKey.get('rooms.enabled') !== false;

  // The chips: answers other pages already ask for (the same queries, so they share them).
  const sms = useQuery({ queryKey: SMS_CONFIG_KEY, queryFn: () => smsApi(apiClient).config() });
  const whatsapp = useQuery({ queryKey: WHATSAPP_CONFIG_KEY, queryFn: () => whatsappApi(apiClient).config() });
  const ai = useQuery({ queryKey: AI_CONFIG_KEY, queryFn: () => aiApi(apiClient).getConfig() });
  const twoStep = useQuery({ queryKey: TWO_STEP_KEY, queryFn: () => twoStepApi(apiClient).status(), staleTime: 5 * 60_000 });
  const chips: Record<string, SettingChip | null> = { sms: smsChip(sms.data), whatsapp: whatsappChip(whatsapp.data), ai: aiChip(ai.data), 'two-step': twoStepChip(twoStep.data) };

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
    onError: () => setSaveError(t('Couldn’t save the setting. Please try again.')),
  });
  const runMut = useMutation({
    mutationFn: () => tasksApi(apiClient).runCarryForward(),
    onSuccess: (res) => {
      setRanMsg(plural(res.carried, { one: 'Carried {count} task forward.', other: 'Carried {count} tasks forward.' }));
      qc.invalidateQueries({ queryKey: ['board'] });
    },
    onError: () => setRanMsg(t('Couldn’t run carry-forward.')),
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

  const entries = SETTINGS.filter((e) => e.id !== 'manage-rooms' || roomsOn);

  const inline: Record<string, ReactNode> = {
    accounts: <AccountSettings installedApp={false} />,
    'installed-app': <InstalledAppSettings />,
    'rooms-switch': <RoomsSwitchSettings />,
    'daily-email': <DailyEmailLog />,
    backups: <BackupSettings />,
    'error-log': <ErrorLogSettings />,
    'site-alerts': <SiteAlertSettings />,
    'learning-hub': <TourSettingsCard />,
    'learning-goals': <LearningDefaultsCard />,
    'carry-forward': (
      <section className="card card-pad h-full" aria-labelledby="carry-forward-heading">
        <SettingCardTitle id="carry-forward-heading" icon="carry">
          {t('Task carry-forward')}</SettingCardTitle>
        <p className="mb-4 text-sm text-ink-2">
          {t('At the start of each day, still-open tasks left on past days move onto today’s board. Completed tasks stay on their day.')}</p>
        {saveError ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{saveError}</p> : null}

        <div className="flex items-center justify-between gap-3 border-t border-line py-3">
          <div>
            <div className="text-sm font-medium text-ink">{t('Automatic carry-forward')}</div>
            <div className="text-xs text-ink-2">{t('Runs nightly in the company time zone.')}</div>
          </div>
          <Toggle on={enabled} onChange={() => setMut.mutate({ key: 'carryForward.enabled', value: !enabled })} label={t('Automatic carry-forward')} disabled={carryLocked} />
        </div>

        <div className="border-t border-line py-3">
          <div className="mb-2 text-sm font-medium text-ink">{t('Statuses that carry forward')}</div>
          <div className="flex flex-wrap gap-2">
            {CARRY_STATUSES.map((s) => {
              const on = statuses.includes(s.value);
              return (
                <label
                  key={s.value}
                  className={`flex cursor-pointer select-none items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[rgb(var(--c-brand-text))] touch-wide:min-h-11 ${
                    on ? 'border-brand bg-brand/10 text-brand' : 'border-line bg-surface text-ink-2 hover:border-brand/30'
                  } ${enabled && !carryLocked ? '' : 'pointer-events-none opacity-50'}`}
                >
                  <input type="checkbox" className="sr-only" checked={on} onChange={() => toggleStatus(s.value)} disabled={!enabled || carryLocked} />
                  {t(s.label)}
                </label>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
          <Button size="sm" variant="secondary" className={TOUCH_TALL} loading={runMut.isPending} disabled={!enabled} onClick={() => runMut.mutate()}>
            {t('Run carry-forward now')}</Button>
          {!enabled ? (
            <span className="text-sm text-ink-2">{t('Switch carry-forward on to run it.')}</span>
          ) : ranMsg ? (
            <span role="status" className="text-sm text-ink-2">{ranMsg}</span>
          ) : null}
        </div>
      </section>
    ),
    'weekly-summary': (
      <section className="card card-pad h-full" aria-labelledby="weekly-summary-admin-heading">
        <SettingCardTitle id="weekly-summary-admin-heading" icon="week">
          {t('Weekly management summary')}</SettingCardTitle>
        <p className="mb-4 text-sm text-ink-2">
          {t('On the first working morning of each week, everyone who can see the Management page gets a short summary of their projects. Each person can also turn theirs off in Settings.')}</p>
        <div className="flex items-center justify-between gap-3 border-t border-line py-3">
          <div>
            <div className="text-sm font-medium text-ink">{t('Send the weekly summary')}</div>
            <div className="text-xs text-ink-2">{t('For everyone, at each person’s daily email time.')}</div>
          </div>
          <Toggle on={weeklyOn} onChange={() => setMut.mutate({ key: 'weeklySummary.enabled', value: !weeklyOn })} label={t('Weekly management summary')} />
        </div>
        <fieldset className="border-t border-line pt-3">
          <legend className="float-start mb-2 w-full text-sm font-medium text-ink">{t('The company week starts on')}</legend>
          <div className="clear-both flex flex-wrap gap-2">
            {WEEK_STARTS.map((w) => (
              <label
                key={w.value}
                className={`relative flex cursor-pointer select-none items-center rounded-full border px-3 py-1.5 text-sm transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[rgb(var(--c-brand-text))] touch-wide:min-h-11 ${
                  weekStart === w.value ? 'border-brand bg-brand/10 text-brand' : 'border-line bg-surface text-ink-2 hover:border-brand/30'
                }`}
              >
                <input type="radio" name="company-week-start" className="sr-only" checked={weekStart === w.value} onChange={() => setMut.mutate({ key: 'company.weekStart', value: w.value })} />
                {t(w.label)}
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-ink-2">
            {t('The Management page’s weeks and the weekly summary’s day follow it (a company can have its own in Notification & Scheduling → Working time).')}</p>
        </fieldset>
      </section>
    ),
    // Data policy (owner, 12 Dec 2026): how long the logs and notifications are kept (docs/DATA-POLICY.md). Read-only.
    'data-keeping': (
      <section className="card card-pad h-full" aria-labelledby="data-keeping-heading">
        <SettingCardTitle id="data-keeping-heading" icon="keep">
          {t('Data keeping')}</SettingCardTitle>
        <p className="text-sm font-medium text-ink">{t('Audit log: 1 year · Email log: 90 days · Notifications: 90 days after read')}</p>
        <p className="mt-1 text-xs text-ink-2">{t('Older entries are removed automatically once a day. Unread notifications go after 180 days. SMS records are kept.')}{' '}{t('Who was told about a birthday, by name: 12 months.')}</p>
      </section>
    ),
    // Current settings — known, safe values only (never raw JSON).
    'current-settings': (
      <section className="card card-pad h-full" aria-labelledby="current-settings-heading">
        <SettingCardTitle id="current-settings-heading" icon="list">
          {t('Current settings')}</SettingCardTitle>
        {q.isLoading ? (
          <p className="text-sm text-ink-2">{t('Loading…')}</p>
        ) : q.isError ? (
          <LoadError what={t('the settings')} onRetry={() => void q.refetch()} />
        ) : shown.rows.length === 0 ? (
          <p className="text-sm text-ink-2">{t('Everything is on its default setting.')}</p>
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
            {plural(shown.hidden, {
              one: '{count} other setting is managed on its own page (for example AI Management) and isn’t shown here.',
              other: '{count} other settings are managed on their own page (for example AI Management) and aren’t shown here.',
            })}
          </p>
        ) : null}
      </section>
    ),
  };

  return (
    <SettingsHub
      header={{ eyebrow: t('Admin'), title: t('System Settings'), subtitle: t('Company-wide settings, grouped by area.'), learn: 'admin' }}
      categories={SETTINGS_CATEGORIES}
      entries={entries}
      matches={matchesSetting}
      render={(e) => (e.kind === 'link' ? <SettingLinkCard entry={e} chip={chips[e.id]} /> : inline[e.id])}
    />
  );
}
