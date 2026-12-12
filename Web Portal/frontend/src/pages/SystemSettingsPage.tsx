import { useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Toggle } from '../components/ui/Toggle';
import { PageHeader } from '../components/ui/PageHeader';
import { Button } from '../components/ui/Button';
import { LoadError } from '../components/ui/LoadError';
import { apiClient } from '../api/client';
import { systemSettingsApi } from '../api/system-settings';
import { tasksApi } from '../api/tasks';
import { smsApi } from '../api/sms';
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
import { TourSettingsCard } from '../components/training/manage/TourSettingsCard';
import { RoomsSwitchSettings } from '../components/rooms-switch/RoomsSwitchSettings';
import { SETTINGS, SETTINGS_CATEGORIES, matchesSetting } from '../components/admin/settings-hub/catalog';
import { SettingCardTitle, type SettingChip } from '../components/admin/settings-hub/SettingCardTitle';
import { SettingLinkCard } from '../components/admin/settings-hub/SettingLinkCard';
import { SettingsCategoryNav, sectionId } from '../components/admin/settings-hub/SettingsCategoryNav';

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

/** System Settings → SMS's own query (the SMS page reads the same): the hub's chip shares its answer. */
const SMS_CONFIG_KEY = ['sms', 'config'] as const;

/** The SMS card's chip: set up and on, set up and off, or not set up. */
function smsChip(v: unknown): SettingChip | null {
  const c = v as { configured?: unknown; enabled?: unknown } | null | undefined;
  if (!c || typeof c !== 'object') return null;
  if (c.configured !== true) return { text: 'Not set up', tone: 'warning' };
  return c.enabled === true ? { text: 'On', tone: 'success' } : { text: 'Off', tone: 'neutral' };
}

/** The AI card's chip: Automatic picks the chat model, one was chosen by hand, or no model is switched on. */
function aiChip(v: unknown): SettingChip | null {
  const c = v as Partial<AiConfig> | null | undefined;
  if (!c || typeof c !== 'object' || !Array.isArray(c.providers)) return null;
  const chosen = c.defaults?.chat ?? null;
  const automatic = c.automatic?.chat ?? null;
  if (!chosen && !automatic) return { text: 'No model on', tone: 'warning' };
  return chosen ? { text: 'Chosen model', tone: 'info' } : { text: 'Automatic', tone: 'success' };
}

/** The two-step card's chip. */
function twoStepChip(v: unknown): SettingChip | null {
  const s = v as Partial<TwoStepStatus> | null | undefined;
  if (!s || typeof s !== 'object' || typeof s.on !== 'boolean') return null;
  return s.on ? { text: 'On', tone: 'success' } : { text: 'Off', tone: 'danger' };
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
  const ai = useQuery({ queryKey: AI_CONFIG_KEY, queryFn: () => aiApi(apiClient).getConfig() });
  const twoStep = useQuery({ queryKey: TWO_STEP_KEY, queryFn: () => twoStepApi(apiClient).status(), staleTime: 5 * 60_000 });
  const chips: Record<string, SettingChip | null> = { sms: smsChip(sms.data), ai: aiChip(ai.data), 'two-step': twoStepChip(twoStep.data) };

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

  // Search: instant, on this page only. A card that doesn't match is hidden, not removed (what it was doing goes on).
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const entries = SETTINGS.filter((e) => e.id !== 'manage-rooms' || roomsOn);
  const matching = new Set(entries.filter((e) => matchesSetting(e, query)).map((e) => e.id));
  const categories = SETTINGS_CATEGORIES.filter((c) => entries.some((e) => e.category === c.id));
  const shownCategories = categories.filter((c) => entries.some((e) => e.category === c.id && matching.has(e.id)));
  const searching = query.trim() !== '';
  const clearSearch = () => {
    setQuery('');
    searchRef.current?.focus();
  };

  const inline: Record<string, ReactNode> = {
    accounts: <AccountSettings installedApp={false} />,
    'installed-app': <InstalledAppSettings />,
    'rooms-switch': <RoomsSwitchSettings />,
    'daily-email': <DailyEmailLog />,
    backups: <BackupSettings />,
    'error-log': <ErrorLogSettings />,
    'learning-hub': <TourSettingsCard />,
    'carry-forward': (
      <section className="card card-pad h-full" aria-labelledby="carry-forward-heading">
        <SettingCardTitle id="carry-forward-heading" icon="carry">
          Task carry-forward
        </SettingCardTitle>
        <p className="mb-4 text-sm text-ink-2">
          At the start of each day, still-open tasks left on past days move onto today’s board. Completed tasks stay on their day.
        </p>
        {saveError ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{saveError}</p> : null}

        <div className="flex items-center justify-between gap-3 border-t border-line py-3">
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
                  className={`flex cursor-pointer select-none items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[rgb(var(--c-brand-text))] [@media(pointer:coarse)]:min-h-11 ${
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

        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
          <Button size="sm" variant="secondary" className={TOUCH_TALL} loading={runMut.isPending} disabled={!enabled} onClick={() => runMut.mutate()}>
            Run carry-forward now
          </Button>
          {!enabled ? (
            <span className="text-sm text-ink-2">Switch carry-forward on to run it.</span>
          ) : ranMsg ? (
            <span role="status" className="text-sm text-ink-2">{ranMsg}</span>
          ) : null}
        </div>
      </section>
    ),
    'weekly-summary': (
      <section className="card card-pad h-full" aria-labelledby="weekly-summary-admin-heading">
        <SettingCardTitle id="weekly-summary-admin-heading" icon="week">
          Weekly management summary
        </SettingCardTitle>
        <p className="mb-4 text-sm text-ink-2">
          On the first working morning of each week, everyone who can see the Management page gets a short summary of their projects. Each
          person can also turn theirs off in Settings.
        </p>
        <div className="flex items-center justify-between gap-3 border-t border-line py-3">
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
                className={`relative flex cursor-pointer select-none items-center rounded-full border px-3 py-1.5 text-sm transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[rgb(var(--c-brand-text))] [@media(pointer:coarse)]:min-h-11 ${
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
    ),
    // Data policy (owner, 12 Dec 2026): how long the logs and notifications are kept (docs/DATA-POLICY.md). Read-only.
    'data-keeping': (
      <section className="card card-pad h-full" aria-labelledby="data-keeping-heading">
        <SettingCardTitle id="data-keeping-heading" icon="keep">
          Data keeping
        </SettingCardTitle>
        <p className="text-sm font-medium text-ink">Audit log: 1 year · Email log: 90 days · Notifications: 90 days after read</p>
        <p className="mt-1 text-xs text-ink-2">Older entries are removed automatically once a day. Unread notifications go after 180 days. SMS records are kept.</p>
      </section>
    ),
    // Current settings — known, safe values only (never raw JSON).
    'current-settings': (
      <section className="card card-pad h-full" aria-labelledby="current-settings-heading">
        <SettingCardTitle id="current-settings-heading" icon="list">
          Current settings
        </SettingCardTitle>
        {q.isLoading ? (
          <p className="text-sm text-ink-2">Loading…</p>
        ) : q.isError ? (
          <LoadError what="the settings" onRetry={() => void q.refetch()} />
        ) : shown.rows.length === 0 ? (
          <p className="text-sm text-ink-2">Everything is on its default setting.</p>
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
    ),
  };

  const found = matching.size;
  return (
    <div data-settings-hub>
      <PageHeader
        eyebrow="Admin"
        title="System Settings"
        subtitle="Company-wide settings, grouped by area."
        learn="admin"
        actions={
          <div role="search" className="relative w-full min-w-0 sm:w-72">
            <label htmlFor="settings-search" className="sr-only">
              Find a setting
            </label>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-3">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              ref={searchRef}
              id="settings-search"
              type="search"
              data-page-search
              dir="auto"
              autoComplete="off"
              placeholder="Find a setting…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                // Escape empties the box first; an empty box lets it through.
                if (e.key === 'Escape' && query) {
                  e.preventDefault();
                  e.stopPropagation();
                  setQuery('');
                }
              }}
              aria-describedby="settings-search-result"
              className="h-10 w-full rounded-lg border border-line bg-surface pe-3 ps-9 text-sm text-ink outline-none placeholder:text-ink-3 focus:border-brand focus:ring-2 focus:ring-brand/20 [@media(pointer:coarse)]:h-11"
            />
          </div>
        }
      />
      <p id="settings-search-result" role="status" className="sr-only">
        {searching ? (found === 0 ? `No settings match “${query.trim()}”.` : `${found} setting${found === 1 ? '' : 's'} found.`) : ''}
      </p>

      <div className="xl:grid xl:grid-cols-[13rem_minmax(0,1fr)] xl:items-start xl:gap-6">
        <SettingsCategoryNav categories={shownCategories} />

        <div className="min-w-0 space-y-8">
          {searching && found === 0 ? (
            <div className="card card-pad flex flex-col items-center gap-3 text-center">
              <p className="text-sm text-ink">No settings match “{query.trim()}”.</p>
              <Button size="sm" variant="secondary" className={TOUCH_TALL} onClick={clearSearch}>
                Clear search
              </Button>
            </div>
          ) : null}
          {categories.map((c) => {
            const id = sectionId(c.id);
            const visible = shownCategories.includes(c);
            return (
              <section key={c.id} id={id} aria-labelledby={`${id}-heading`} hidden={!visible} className="scroll-mt-32 xl:scroll-mt-20">
                <h2 id={`${id}-heading`} tabIndex={-1} className="mb-3 font-display text-lg font-bold text-ink outline-none">
                  {c.label}
                </h2>
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {entries
                    .filter((e) => e.category === c.id)
                    .map((e) => {
                      const on = matching.has(e.id);
                      return (
                        <div key={e.id} data-setting={e.id} hidden={!on} className={on ? `min-w-0 ${e.wide ? 'md:col-span-2 xl:col-span-3' : ''}` : undefined}>
                          {e.kind === 'link' ? <SettingLinkCard entry={e} chip={chips[e.id]} /> : inline[e.id]}
                        </div>
                      );
                    })}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
