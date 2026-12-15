import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { systemSettingsApi } from '../../api/system-settings';
import { Toggle } from '../ui/Toggle';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { AI_FILES_STATUS_KEY } from './ai-files';

const SWITCHES = [
  {
    key: 'aiFeature.translate',
    label: 'Translate with AI',
    hint: 'A “Translate” button under comments, task descriptions and meeting notes, and a translation in the minutes PDF — for people whose language is Arabic.',
  },
  {
    key: 'aiFeature.readFiles',
    label: 'Read files with AI',
    hint: 'A “Read this file” button on a task’s PDFs and photos: amounts, invoice and PO numbers, dates and the supplier, and the task fields they could fill.',
  },
] as const;

/**
 * AI lane D (16 Dec 2026): System Settings → AI — the two AI buttons on or off for everyone (on by default). Both run
 * only when someone presses them, and need a chat model in AI Management.
 */
export function AiFileFeaturesSettings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['system-settings'], queryFn: () => systemSettingsApi(apiClient).list() });
  const settings = Array.isArray(q.data) ? q.data : [];
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: ({ key, value }: { key: string; value: boolean }) => systemSettingsApi(apiClient).set(key, value),
    onSuccess: () => {
      setProblem(null);
      void qc.invalidateQueries({ queryKey: ['system-settings'] });
      void qc.invalidateQueries({ queryKey: AI_FILES_STATUS_KEY });
    },
    onError: () => setProblem('Couldn’t save the setting. Please try again.'),
  });
  return (
    <section className="card card-pad h-full" aria-labelledby="ai-file-features-heading">
      <SettingCardTitle id="ai-file-features-heading" icon="ai">AI buttons</SettingCardTitle>
      <p className="mb-2 text-sm text-ink-2">Each runs only when someone presses it. They need a chat model in AI Management.</p>
      {problem ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
      {SWITCHES.map((s) => {
        const on = settings.find((x) => x.key === s.key)?.value !== false;
        return (
          <div key={s.key} className="flex items-center justify-between gap-3 border-t border-line py-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-ink">{s.label}</div>
              <p id={`${s.key}-hint`} className="text-xs text-ink-2">{s.hint}</p>
            </div>
            <Toggle on={on} disabled={q.isLoading || save.isPending} onChange={() => save.mutate({ key: s.key, value: !on })} label={s.label} describedBy={`${s.key}-hint`} />
          </div>
        );
      })}
    </section>
  );
}
