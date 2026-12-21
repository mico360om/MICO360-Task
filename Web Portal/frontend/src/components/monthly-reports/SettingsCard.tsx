import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { MONTHLY_REPORT_KEYS, monthlyReportsApi, type ScopeSettings, type SettingsInput } from '../../api/monthly-reports';
import { ApiError } from '../../lib/api-client';
import { t } from '../../lib/i18n';
import { Button } from '../ui/Button';
import { FieldLabel, fieldClass } from '../ui/Field';
import { LoadError } from '../ui/LoadError';
import { Toggle } from '../ui/Toggle';
import { PeopleMultiPicker } from './PeopleMultiPicker';

const problemOf = (err: unknown) => (err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : err instanceof TypeError ? t('The server couldn’t be reached.') : t('Couldn’t save. Try again.'));
const inputOf = (s: ScopeSettings): SettingsInput => ({ consolidationDay: s.consolidationDay, autoBuild: s.autoBuild, autoSend: s.autoSend, autoAi: s.autoAi ?? false, distribution: { ...s.distribution, userIds: [...s.distribution.userIds] } });

/**
 * Who pays for automatic AI summaries (coordinator ruling 21 Dec): nobody while "Add the AI summary to automatic
 * builds" is off (the default: automatic builds are plain); the administrator who switched it on; you, once you save
 * it switched on.
 */
function aiText(on: boolean, saved: ScopeSettings | undefined): string {
  if (!on) return t('Off: automatic builds use the plain summary. An administrator can still press Write AI summary on a report.');
  const by = saved?.autoAi ? saved.aiBy : null;
  if (!by) return t('When you save, automatic AI summaries count against your AI limits.');
  if (!by.active) return t('Automatic summaries are plain: {name}, who switched this on, is no longer an administrator. Switch it off and on again to take it over.', { name: by.name });
  return t('Switched on by {name}: automatic AI summaries count against their AI limits.', { name: by.name });
}

/**
 * One consolidated report's settings (a company's, or All companies'): the day it is put together, automatic
 * building and sending (sending is off until an administrator turns it on), whether automatic builds also ask the AI
 * for the summary (off by default), and who it goes to — every administrator, the company's Managers (a company's
 * own report only) and named people. Saving replaces the list.
 */

export function SettingsCard({ scopeKey, scopeName, people }: { scopeKey: string; scopeName: string; people: Array<{ id: string; name: string }> }) {
  const qc = useQueryClient();
  const api = monthlyReportsApi(apiClient);
  const ids = { day: useId(), build: useId(), send: useId(), ai: useId() };
  const company = scopeKey !== 'all';
  const q = useQuery({ queryKey: MONTHLY_REPORT_KEYS.settings(scopeKey), queryFn: () => api.settings(scopeKey) });
  const [form, setForm] = useState<SettingsInput | null>(null);
  const [day, setDay] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (q.data) {
      setForm(inputOf(q.data));
      setDay(String(q.data.consolidationDay));
    }
  }, [q.data]);
  const save = useMutation({
    mutationFn: (input: SettingsInput) => api.saveSettings(scopeKey, input),
    onSuccess: (s) => {
      qc.setQueryData(MONTHLY_REPORT_KEYS.settings(scopeKey), s);
      void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.access });
      setNotice(t('Saved.'));
    },
    onError: (err) => setProblem(problemOf(err)),
  });
  const onSave = () => {
    if (!form) return;
    setNotice(null);
    const n = Number(day);
    if (!Number.isInteger(n) || n < 1 || n > 28) return setProblem(t('The day the report is put together must be from 1 to 28.'));
    setProblem(null);
    save.mutate({ ...form, consolidationDay: n, distribution: { ...form.distribution, managers: company && form.distribution.managers } });
  };
  const setDist = (patch: Partial<SettingsInput['distribution']>) => setForm((f) => (f ? { ...f, distribution: { ...f.distribution, ...patch } } : f));
  // Named people who no longer have access (the server's rule): greyed, never sent it, one click to take off the list.
  const lostIds = new Set((q.data?.noAccess ?? []).map((p) => p.id).filter((x) => form?.distribution.userIds.includes(x)));
  const lost = (q.data?.noAccess ?? [])
    .filter((p) => lostIds.has(p.id))
    .map((p) => ({ id: p.id, name: people.find((x) => x.id === p.id)?.name ?? (p.name === 'Removed person' ? t('Removed person') : p.name) }));

  return (
    <section className="card card-pad flex flex-col gap-4" data-settings-card={scopeKey} aria-label={t('Settings for {name}', { name: scopeName })}>
      {q.isError ? <LoadError what={t('the settings')} onRetry={() => void q.refetch()} /> : null}
      {q.isLoading ? <div className="skeleton h-40 rounded-xl" aria-hidden="true" /> : null}
      {form ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <div className="flex flex-col gap-1.5 sm:col-span-2 xl:col-span-1">
              <FieldLabel htmlFor={ids.day}>{t('Put together on day')}</FieldLabel>
              <input id={ids.day} type="number" min={1} max={28} dir="ltr" value={day} onChange={(e) => setDay(e.target.value)} className={fieldClass(false, 'w-28')} />
              <span className="text-xs text-ink-2">{t('of the next month, with whatever is approved by then (1–28).')}</span>
            </div>
            <div className="flex items-start justify-between gap-3 rounded-lg border border-line bg-ground/60 px-3 py-2.5">
              <span id={ids.build} className="text-sm font-medium text-ink">
                {t('Build automatically')}
                <span className="mt-0.5 block text-xs font-normal text-ink-2">{t('As soon as every report of the month is approved, or on the day above.')}</span>
              </span>
              <Toggle on={form.autoBuild} onChange={() => setForm({ ...form, autoBuild: !form.autoBuild })} label={t('Build automatically')} describedBy={ids.build} />
            </div>
            <div className="flex items-start justify-between gap-3 rounded-lg border border-line bg-ground/60 px-3 py-2.5">
              <span id={ids.send} className="text-sm font-medium text-ink">
                {t('Send automatically')}
                <span className="mt-0.5 block text-xs font-normal text-ink-2">{t('On the day above, to the list below. Off: an administrator presses Send to management.')}</span>
              </span>
              <Toggle on={form.autoSend} onChange={() => setForm({ ...form, autoSend: !form.autoSend })} label={t('Send automatically')} describedBy={ids.send} />
            </div>
          </div>
          <div className="flex items-start justify-between gap-3 rounded-lg border border-line bg-ground/60 px-3 py-2.5">
            <span id={ids.ai} className="text-sm font-medium text-ink">
              {t('Add the AI summary to automatic builds')}
              <span className="mt-0.5 block text-xs font-normal text-ink-2" data-auto-ai>{aiText(form.autoAi, q.data)}</span>
            </span>
            <Toggle on={form.autoAi} onChange={() => setForm({ ...form, autoAi: !form.autoAi })} label={t('Add the AI summary to automatic builds')} describedBy={ids.ai} />
          </div>
          <fieldset className="flex flex-col gap-1.5 border-t border-line pt-4">
            <legend className="mb-1 text-sm font-semibold text-ink">{t('Who gets it')}</legend>
            <p className="mb-1 text-xs text-ink-2">{t('Each person gets an email with a link to sign in and read it — never the file itself.')}</p>
            <label className="inline-flex min-h-10 items-center gap-2 text-sm text-ink">
              <input type="checkbox" className="h-4 w-4 accent-brand" checked={form.distribution.admins} onChange={(e) => setDist({ admins: e.target.checked })} />
              {t('Every administrator')}
            </label>
            {company ? (
              <label className="inline-flex min-h-10 items-center gap-2 text-sm text-ink">
                <input type="checkbox" className="h-4 w-4 accent-brand" checked={form.distribution.managers} onChange={(e) => setDist({ managers: e.target.checked })} />
                {t('The company’s Managers')}
              </label>
            ) : null}
            {lost.length ? (
              <ul aria-label={t('No longer has access')} className="mt-2 flex flex-col gap-1.5" data-no-access>
                {lost.map((p) => (
                  <li key={p.id} data-no-access-row={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-dashed border-line bg-ground/60 px-3 py-1.5 text-sm text-ink-2">
                    <span dir="auto" className="min-w-0 truncate font-medium line-through decoration-ink-3">{p.name}</span>
                    <span className="min-w-0 flex-1">{t('No longer has access — remove?')}</span>
                    <Button size="sm" variant="secondary" onClick={() => setDist({ userIds: form.distribution.userIds.filter((x) => x !== p.id) })} aria-label={t('Remove {name}', { name: p.name })}>
                      {t('Remove')}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="mt-2">
              <PeopleMultiPicker
                legend={t('Named people')}
                items={people}
                value={form.distribution.userIds.filter((x) => !lostIds.has(x))}
                max={200 - lost.length}
                onChange={(userIds) => setDist({ userIds: [...userIds, ...form.distribution.userIds.filter((x) => lostIds.has(x))] })}
              />
            </div>
          </fieldset>
          {problem ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
          {notice ? <p role="status" className="rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-sm text-ink">{notice}</p> : null}
          <div className="flex justify-end">
            <Button onClick={onSave} loading={save.isPending}>{t('Save settings')}</Button>
          </div>
        </>
      ) : null}
    </section>
  );
}
