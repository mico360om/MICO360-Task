import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { systemSettingsApi } from '../../api/system-settings';
import { companiesApi } from '../../api/companies';
import { Toggle } from '../ui/Toggle';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { msg, t } from '../../lib/i18n';

export const MEETING_AI_KEY = 'meetings.ai';

interface MeetingAiValue {
  actionItems: boolean;
  prepBrief: boolean;
  smartScheduling: boolean;
  prepBriefOffCompanies: string[];
}
const DEFAULTS: MeetingAiValue = { actionItems: true, prepBrief: true, smartScheduling: true, prepBriefOffCompanies: [] };

const read = (v: unknown): MeetingAiValue => {
  const o = v && typeof v === 'object' ? (v as Partial<MeetingAiValue>) : {};
  return {
    actionItems: o.actionItems !== false,
    prepBrief: o.prepBrief !== false,
    smartScheduling: o.smartScheduling !== false,
    prepBriefOffCompanies: Array.isArray(o.prepBriefOffCompanies) ? o.prepBriefOffCompanies.filter((x): x is string => typeof x === 'string') : [],
  };
};

const ROWS: Array<{ key: 'actionItems' | 'prepBrief' | 'smartScheduling'; label: string; hint: string }> = [
  { key: 'actionItems', label: msg('Action items from notes'), hint: msg('Suggests action items (who and when) from meeting notes. Nothing is made until someone clicks Create.') },
  { key: 'prepBrief', label: msg('Meeting prep brief'), hint: msg('Open items from the last meeting, overdue tasks and past decisions — on the meeting page and in the morning email.') },
  { key: 'smartScheduling', label: msg('Smart scheduling'), hint: msg('“Find a time” in the meeting form: the best 3 times with a free room that fits.') },
];

/** System Settings → AI → "AI for meetings" (16 Dec 2026): each feature on or off, and the prep brief per company. */
export function MeetingAiSettings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['system-settings'], queryFn: () => systemSettingsApi(apiClient).list() });
  const companiesQ = useQuery({ queryKey: ['companies'], queryFn: () => companiesApi(apiClient).list(), staleTime: 60_000 });
  const settings = Array.isArray(q.data) ? q.data : [];
  const value = read(settings.find((s) => s.key === MEETING_AI_KEY)?.value ?? DEFAULTS);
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
      <SettingCardTitle id="meeting-ai-heading" icon="ai">{t('Meetings')}</SettingCardTitle>
      <p className="mb-2 text-sm text-ink-2">{t('Each works without AI too (simpler rules); with AI it reads more. Text is written in each person’s language.')}</p>
      {problem ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
      {ROWS.map((row) => (
        <div key={row.key} className="flex items-center justify-between gap-3 border-t border-line py-3">
          <div className="min-w-0">
            <div className="text-sm font-medium text-ink">{t(row.label)}</div>
            <p id={`meeting-ai-${row.key}-hint`} className="text-xs text-ink-2">{t(row.hint)}</p>
          </div>
          <Toggle on={value[row.key]} disabled={busy} onChange={() => save.mutate({ ...value, [row.key]: !value[row.key] })} label={t(row.label)} describedBy={`meeting-ai-${row.key}-hint`} />
        </div>
      ))}
      {value.prepBrief && companies.length > 1 ? (
        <fieldset className="border-t border-line pt-3">
          <legend className="text-sm font-medium text-ink">{t('Prep brief by company')}</legend>
          <div className="mt-2 flex flex-col gap-1">
            {companies.map((c) => {
              const on = !value.prepBriefOffCompanies.includes(c.id);
              return (
                <label key={c.id} className="flex min-h-9 items-center gap-2 text-sm text-ink">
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
