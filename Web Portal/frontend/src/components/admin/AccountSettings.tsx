import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { systemSettingsApi } from '../../api/system-settings';
import { DEFAULT_INVITATION_DAYS, INVITATION_DAY_CHOICES } from '../../lib/onboarding';
import { DEFAULT_MAX_DAYS, MAX_DAY_CHOICES } from '../../lib/offline/lock';
import { useAuthStore } from '../../stores/auth-store';
import { Toggle } from '../ui/Toggle';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { plural, t } from '../../lib/i18n';

export const INVITATION_DAYS_KEY = 'accounts.invitationDays';
export const OFFLINE_ENABLED_KEY = 'offline.enabled';
export const OFFLINE_MAX_DAYS_KEY = 'offline.maxDays';

const daysText = (d: number) => plural(d, { one: '{count} day', other: '{count} days' });
const maxDaysText = (d: number) => (d === 0 ? t('No limit') : daysText(d));

/**
 * System Settings → Accounts (1.23.6): how long an invitation link lasts — and an unused temporary
 * password with it. Each invitation can still pick its own lifetime in the form. The change is in the
 * audit log (as every setting).
 */
export function AccountSettings({ installedApp = true }: { installedApp?: boolean } = {}) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['system-settings'], queryFn: () => systemSettingsApi(apiClient).list() });
  const stored = Array.isArray(q.data) ? q.data.find((s) => s.key === INVITATION_DAYS_KEY)?.value : undefined;
  const days = typeof stored === 'number' && (INVITATION_DAY_CHOICES as readonly number[]).includes(stored) ? stored : DEFAULT_INVITATION_DAYS;
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (value: number) => systemSettingsApi(apiClient).set(INVITATION_DAYS_KEY, value),
    onSuccess: () => {
      setProblem(null);
      void qc.invalidateQueries({ queryKey: ['system-settings'] });
    },
    onError: () => setProblem(t('Couldn’t save the setting. Please try again.')),
  });
  return (
    <>
    <section className="card card-pad h-full" aria-labelledby="accounts-admin-heading">
      <SettingCardTitle id="accounts-admin-heading" icon="invite">{t('Accounts')}</SettingCardTitle>
      <p className="mb-4 text-sm text-ink-2">
        {t('New people get in with an emailed invitation link, or a temporary password you give them yourself (never by email) that they change at their first sign-in.')}</p>
      {problem ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
      <fieldset className="border-t border-line pt-3" aria-describedby="invitation-days-hint">
        <legend className="float-start mb-2 w-full text-sm font-medium text-ink">{t('Invitation links last')}</legend>
        <div className="clear-both flex flex-wrap gap-2">
          {INVITATION_DAY_CHOICES.map((d) => (
            <label
              key={d}
              className={`relative flex min-h-11 cursor-pointer select-none items-center rounded-full border px-3 py-1.5 text-sm transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[rgb(var(--c-brand-text))] sm:min-h-0 touch-wide:min-h-11 ${
                days === d ? 'border-brand bg-brand/10 text-brand' : 'border-line bg-surface text-ink-2 hover:border-brand/30'
              }`}
            >
              <input type="radio" name="invitation-days" className="sr-only" checked={days === d} disabled={q.isLoading || save.isPending} onChange={() => save.mutate(d)} />
              {daysText(d)}
            </label>
          ))}
        </div>
        <p id="invitation-days-hint" className="mt-2 text-xs text-ink-2">
          {t('An unused temporary password stops working after the same time. Each invitation can choose its own in the form.')}</p>
      </fieldset>
    </section>
    {installedApp ? <InstalledAppSettings /> : null}
    </>
  );
}

/**
 * System Settings → Installed app (offline app, Dec 2026): may the installed app keep an offline copy, and how
 * long it may be used without reaching the server before it locks itself (1 / 7 / 14 / 30 days or no limit).
 * Off: every copy is removed from people's devices the next time their app opens online. Administrators only.
 */
export function InstalledAppSettings() {
  const qc = useQueryClient();
  const isAdmin = useAuthStore((s) => (s.user?.roles ?? []).includes('ADMIN'));
  const q = useQuery({ queryKey: ['system-settings'], queryFn: () => systemSettingsApi(apiClient).list() });
  const settings = Array.isArray(q.data) ? q.data : [];
  const on = settings.find((s) => s.key === OFFLINE_ENABLED_KEY)?.value !== false;
  const storedDays = settings.find((s) => s.key === OFFLINE_MAX_DAYS_KEY)?.value;
  const days = typeof storedDays === 'number' && (MAX_DAY_CHOICES as readonly number[]).includes(storedDays) ? storedDays : DEFAULT_MAX_DAYS;
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: ({ key, value }: { key: string; value: unknown }) => systemSettingsApi(apiClient).set(key, value),
    onSuccess: () => {
      setProblem(null);
      void qc.invalidateQueries({ queryKey: ['system-settings'] });
      void qc.invalidateQueries({ queryKey: ['app-config'] });
    },
    onError: () => setProblem(t('Couldn’t save the setting. Please try again.')),
  });
  const locked = !isAdmin || q.isLoading || save.isPending;
  return (
    <section className="card card-pad h-full" aria-labelledby="installed-app-heading">
      <SettingCardTitle id="installed-app-heading" icon="phone">{t('Installed app')}</SettingCardTitle>
      <p className="mb-4 text-sm text-ink-2">
        {t('The installed app keeps a copy of what each person can see, so it works without internet. Signing out removes the copy from the device.')}</p>
      {problem ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
      <div className="flex items-center justify-between gap-3 border-t border-line py-3">
        <div>
          <div className="text-sm font-medium text-ink">{t('Allow offline use in the installed app')}</div>
          <div id="offline-enabled-hint" className="text-xs text-ink-2">{t('Off: every offline copy is removed the next time the app opens online.')}</div>
        </div>
        <Toggle on={on} disabled={locked} onChange={() => save.mutate({ key: OFFLINE_ENABLED_KEY, value: !on })} label={t('Allow offline use in the installed app')} describedBy="offline-enabled-hint" />
      </div>
      <div className="border-t border-line pt-3">
        <label htmlFor="offline-max-days" className="mb-1 block text-sm font-medium text-ink">{t('Offline copy may be used for')}</label>
        <select
          id="offline-max-days"
          className="w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink outline-none focus:border-brand disabled:opacity-60 sm:w-56 touch-wide:!min-h-11"
          value={String(days)}
          disabled={locked}
          aria-describedby="offline-max-days-hint"
          onChange={(e) => save.mutate({ key: OFFLINE_MAX_DAYS_KEY, value: Number(e.target.value) })}
        >
          {MAX_DAY_CHOICES.map((d) => (
            <option key={d} value={String(d)}>
              {maxDaysText(d)}
            </option>
          ))}
        </select>
        <p id="offline-max-days-hint" className="mt-2 text-xs text-ink-2">
          {t('After this long without reaching the server, the copy locks until the app is back online. Changes waiting to be sent are kept.')}</p>
      </div>
    </section>
  );
}
