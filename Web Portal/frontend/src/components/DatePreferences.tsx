import { useMemo, useState } from 'react';
import { Segmented } from './ui/Segmented';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { PREFERENCES_SCOPE, preferencesApi, type DatePreferences as Prefs } from '../api/preferences';
import { DATE_PREFS_KEY, useDateSettings } from '../lib/useDatePrefs';
import { SearchableSelect } from './ui/SearchableSelect';
import { msg, t } from '../lib/i18n';
import { zoneName } from '../lib/time-zone-name';

const WEEK_STARTS: { value: 0 | 1 | 6; label: string }[] = [
  { value: 6, label: msg('Saturday') },
  { value: 0, label: msg('Sunday') },
  { value: 1, label: msg('Monday') },
];

/** Every IANA time zone the browser knows (a short list where it can't say). */
function timeZones(): string[] {
  const all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone');
  return all?.length ? all : ['UTC', 'Asia/Muscat', 'Asia/Dubai', 'Asia/Riyadh', 'Asia/Karachi', 'Asia/Kolkata', 'Europe/London', 'Europe/Paris', 'America/New_York', 'America/Los_Angeles'];
}

/**
 * Settings → Calendar & dates: the first day of the week and, if wanted, an own time zone for the
 * calendar (otherwise the company's, which an administrator sets). Saved for the person, so it
 * follows them to any device.
 */
export function DatePreferences() {
  const qc = useQueryClient();
  const { companyTimeZone, ownTimeZone, weekStart, ownWeekStart, companyWeekStart } = useDateSettings();
  const companyDay = t(WEEK_STARTS.find((w) => w.value === companyWeekStart)!.label);
  const weekOptions = WEEK_STARTS.map((w) => ({ ...w, label: t(w.label) }));
  const [problem, setProblem] = useState<string | null>(null);
  const zones = useMemo(() => timeZones().map((z) => ({ value: z, label: z.replace(/_/g, ' '), hint: z === companyTimeZone ? t('company') : undefined })), [companyTimeZone]);
  const save = useMutation({
    // In order with the other changes to these settings (lib/density's rows, too).
    scope: PREFERENCES_SCOPE,
    mutationFn: (patch: Partial<Prefs>) => preferencesApi(apiClient).set(patch),
    onMutate: async (patch) => {
      setProblem(null);
      await qc.cancelQueries({ queryKey: DATE_PREFS_KEY });
      const prev = qc.getQueryData<Prefs>(DATE_PREFS_KEY);
      qc.setQueryData<Prefs>(DATE_PREFS_KEY, { ...prev, timeZone: prev?.timeZone ?? null, weekStart: prev?.weekStart ?? null, ...patch });
      return { prev };
    },
    onError: (_e, patch, ctx) => {
      // Only what this change touched goes back: another setting changed meanwhile (compact rows) stays.
      qc.setQueryData<Prefs>(DATE_PREFS_KEY, (cur) => {
        if (!cur || !ctx?.prev) return ctx?.prev;
        const back: Prefs = { ...cur };
        if ('timeZone' in patch) back.timeZone = ctx.prev.timeZone ?? null;
        if ('weekStart' in patch) back.weekStart = ctx.prev.weekStart ?? null;
        return back;
      });
      setProblem(t('Couldn’t save that change. Please try again.'));
    },
    onSuccess: (saved) => {
      qc.setQueryData(DATE_PREFS_KEY, saved);
      void qc.invalidateQueries({ queryKey: ['calendar'] });
      void qc.invalidateQueries({ queryKey: ['workload'] });
      void qc.invalidateQueries({ queryKey: ['projects', 'timeline'] });
    },
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-sm font-medium text-ink">{t('Week starts on')}</div>
          <div className="text-xs text-ink-2">
            {t('The first day of your Calendar, Workload and Timeline weeks.')}{' '}
            {ownWeekStart === null ? t('The company’s: {day}.', { day: companyDay }) : t('Your own choice. The company’s week starts on {day}.', { day: companyDay })}
          </div>
          {ownWeekStart !== null && ownWeekStart !== companyWeekStart ? (
            <button type="button" onClick={() => save.mutate({ weekStart: null })} className="tap mt-1 text-xs font-semibold text-brand hover:underline touch-wide:!min-h-11">
              {t('Use the company’s ({day})', { day: companyDay })}
            </button>
          ) : null}
        </div>
        <Segmented label={t('Week starts on')} value={weekStart} options={weekOptions} onPick={(v) => save.mutate({ weekStart: v })} />
      </div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-md">
          <div className="text-sm font-medium text-ink">{t('Time zone for the calendar')}</div>
          <div className="text-xs text-ink-2">
            {ownTimeZone ? t('Your own: {zone}.', { zone: zoneName(ownTimeZone) }) : t('Dates use the company time zone ({zone}).', { zone: zoneName(companyTimeZone) })}{' '}
            {t('Due dates without a time always stay on their day.')}</div>
        </div>
        <div className="flex w-full flex-col items-end gap-1.5 sm:w-72">
          <div className="w-full">
            <SearchableSelect
              ariaLabel={t('Time zone')}
              value={ownTimeZone ?? ''}
              placeholder={t('Company default')}
              options={zones}
              onChange={(v) => v && save.mutate({ timeZone: v })}
            />
          </div>
          {ownTimeZone ? (
            <button type="button" onClick={() => save.mutate({ timeZone: null })} className="tap text-xs font-semibold text-brand hover:underline touch-wide:!min-h-11">
              {t('Use the company time zone')}</button>
          ) : null}
        </div>
      </div>
      {problem ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
    </div>
  );
}
