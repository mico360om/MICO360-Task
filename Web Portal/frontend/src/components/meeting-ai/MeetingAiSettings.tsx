import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { systemSettingsApi } from '../../api/system-settings';
import { companiesApi } from '../../api/companies';
import { Toggle } from '../ui/Toggle';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { t } from '../../lib/i18n';
import { MEETING_AI_KEY, MEETING_AI_ROWS, readMeetingAi, type MeetingAiValue } from './meeting-ai-value';

/**
 * AI Management → AI features → Meetings (16 Dec 2026): each feature on or off, and the prep brief per company.
 * `keys`: only these switches (the features search); `count`: how many are on, at the title row's end.
 */
export function MeetingAiSettings({ keys, count }: { keys?: readonly string[]; count?: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['system-settings'], queryFn: () => systemSettingsApi(apiClient).list() });
  const companiesQ = useQuery({ queryKey: ['companies'], queryFn: () => companiesApi(apiClient).list(), staleTime: 60_000 });
  const settings = Array.isArray(q.data) ? q.data : [];
  const value = readMeetingAi(settings.find((s) => s.key === MEETING_AI_KEY)?.value);
  const rows = keys ? MEETING_AI_ROWS.filter((r) => keys.includes(r.key)) : MEETING_AI_ROWS;
  const companies = Array.isArray(companiesQ.data) ? companiesQ.data : [];
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (next: MeetingAiValue) => systemSettingsApi(apiClient).set(MEETING_AI_KEY, next),
    onSuccess: () => {
      setProblem(null);
      void qc.invalidateQueries({ queryKey: ['system-settings'] });
      void qc.invalidateQueries({ queryKey: ['meetings', 'ai-features'] });
    },
    onError: () => setProblem(t('Couldn’t save the setting. Please try again.')),
  });
  const busy = q.isLoading || save.isPending;

  return (
    <section className="card card-pad h-full" aria-labelledby="meeting-ai-heading" data-testid="meeting-ai-settings">
      <SettingCardTitle id="meeting-ai-heading" icon="video" action={count}>{t('Meetings')}</SettingCardTitle>
      <p className="mb-2 text-sm text-ink-2">{t('Each works without AI too (simpler rules); with AI it reads more. Text is written in each person’s language.')}</p>
      {problem ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
      {rows.map((row) => (
        <div key={row.key} className="flex items-start justify-between gap-4 border-t border-line py-3">
          <div className="min-w-0">
            <div className="text-sm font-medium text-ink">{t(row.label)}</div>
            <p id={`meeting-ai-${row.key}-hint`} className="text-xs text-ink-2">{t(row.hint)}</p>
          </div>
          <Toggle on={value[row.key]} disabled={busy} onChange={() => save.mutate({ ...value, [row.key]: !value[row.key] })} label={t(row.label)} describedBy={`meeting-ai-${row.key}-hint`} />
        </div>
      ))}
      {value.prepBrief && companies.length > 1 && rows.some((r) => r.key === 'prepBrief') ? (
        <fieldset className="border-t border-line pt-3">
          <legend className="text-sm font-medium text-ink">{t('Prep brief by company')}</legend>
          <div className="mt-2 flex flex-col gap-1">
            {companies.map((c) => {
              const on = !value.prepBriefOffCompanies.includes(c.id);
              return (
                <label key={c.id} className="flex min-h-9 items-center gap-2 text-sm touch-wide:min-h-11 text-ink">
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={busy}
                    onChange={() =>
                      save.mutate({ ...value, prepBriefOffCompanies: on ? [...value.prepBriefOffCompanies, c.id] : value.prepBriefOffCompanies.filter((x) => x !== c.id) })
                    }
                    className="h-4 w-4 accent-brand"
                  />
                  <bdi>{c.name}</bdi>
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : null}
    </section>
  );
}

export default MeetingAiSettings;
