import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { automationRulesApi, type RunFilter, type RunResult } from '../../api/automation-rules';
import { RUN_RESULT_WORDS } from '../../lib/automation-rule-words';
import { downloadBlob, fileNameOf } from '../../lib/download';
import { t } from '../../lib/i18n';
import { useCompanyTimeZone } from '../../lib/useCompanyTimeZone';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { Button } from '../ui/Button';
import { fieldClass } from '../ui/Field';
import { LoadError } from '../ui/LoadError';
import { dateTimeTextL } from '../../lib/i18n/day-words-l10n';

export const RUNS_KEY = ['automation-rules', 'runs'] as const;

/**
 * A rule's run history (16 Dec 2026): newest first, up to 200 shown; filtered by result, words (a task number or what
 * it did) and dates (company days); "Export to Excel" downloads every run kept that matches (up to 1,000).
 */
export function RuleRunHistory({ ruleId, ruleName }: { ruleId: string; ruleName: string }) {
  const api = automationRulesApi(apiClient);
  const zone = useCompanyTimeZone();
  const [filter, setFilter] = useState<RunFilter>({ result: '', q: '', from: '', to: '' });
  const q = useDebouncedValue(filter.q ?? '', 300);
  const applied: RunFilter = { ...filter, q };
  const runs = useQuery({ queryKey: [...RUNS_KEY, ruleId, applied], queryFn: () => api.runs(ruleId, applied), placeholderData: (prev) => prev });
  const exporting = useMutation({
    mutationFn: () => api.runsExport(ruleId, applied),
    onSuccess: (blob) => downloadBlob(fileNameOf(blob) ?? t('Rule runs {name}.xlsx', { name: ruleName }), blob),
  });
  const set = (p: Partial<RunFilter>) => setFilter((f) => ({ ...f, ...p }));
  const filtered = !!(filter.result || filter.q || filter.from || filter.to);

  return (
    <div className="mt-3 grid gap-3" data-rule-runs>
      <div className="flex flex-wrap items-end gap-2" role="group" aria-label={t('Filter the run history')}>
        <label className="grid gap-1 text-xs">
          <span className="font-medium text-ink-2">{t('Result')}</span>
          <select className={fieldClass(false, 'py-1')} value={filter.result} onChange={(e) => set({ result: e.target.value as RunResult | '' })} data-runs-result>
            <option value="">{t('Any')}</option>
            {(Object.keys(RUN_RESULT_WORDS) as RunResult[]).map((r) => (
              <option key={r} value={r}>{t(RUN_RESULT_WORDS[r].label)}</option>
            ))}
          </select>
        </label>
        <label className="grid min-w-36 flex-1 gap-1 text-xs">
          <span className="font-medium text-ink-2">{t('Task or words')}</span>
          <input type="search" className={fieldClass(false, 'py-1')} value={filter.q} maxLength={60} onChange={(e) => set({ q: e.target.value })} placeholder={t('ACME-12')} data-runs-search />
        </label>
        <label className="grid gap-1 text-xs">
          <span className="font-medium text-ink-2">{t('From')}</span>
          <input type="date" className={fieldClass(false, 'py-1')} value={filter.from} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label className="grid gap-1 text-xs">
          <span className="font-medium text-ink-2">{t('To')}</span>
          <input type="date" className={fieldClass(false, 'py-1')} value={filter.to} onChange={(e) => set({ to: e.target.value })} />
        </label>
        {filtered ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => setFilter({ result: '', q: '', from: '', to: '' })}>
            {t('Clear')}
          </Button>
        ) : null}
        <Button type="button" variant="secondary" size="sm" onClick={() => exporting.mutate()} loading={exporting.isPending} disabled={!runs.data?.length} data-runs-export>
          {t('Export to Excel')}
        </Button>
      </div>
      {exporting.isError ? <p role="alert" className="text-sm text-danger">{t('Couldn’t make the Excel file. Please try again.')}</p> : null}
      {runs.isError ? (
        <LoadError what={t('the run history')} onRetry={() => void runs.refetch()} />
      ) : !runs.data ? (
        <p className="text-sm text-ink-2">{t('Loading…')}</p>
      ) : runs.data.length === 0 ? (
        <p className="text-sm text-ink-2">{filtered ? t('No runs match these filters.') : t('It hasn’t run yet.')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <caption className="sr-only">{t('The last {count} runs, newest first', { count: runs.data.length })}</caption>
            <thead className="text-xs text-ink-2">
              <tr>
                <th scope="col" className="py-1 pe-3 font-medium">{t('When')}</th>
                <th scope="col" className="py-1 pe-3 font-medium">{t('Task')}</th>
                <th scope="col" className="py-1 pe-3 font-medium">{t('Result')}</th>
                <th scope="col" className="py-1 font-medium">{t('What it did')}</th>
              </tr>
            </thead>
            <tbody>
              {runs.data.map((r) => (
                <tr key={r.id} className="border-t border-line align-top">
                  <td className="py-1.5 pe-3 whitespace-nowrap text-ink-2">{dateTimeTextL(r.createdAt, zone)}</td>
                  <td className="py-1.5 pe-3 whitespace-nowrap">{r.taskKey ?? '—'}</td>
                  <td className={`py-1.5 pe-3 whitespace-nowrap font-medium ${RUN_RESULT_WORDS[r.result].tone}`}>{t(RUN_RESULT_WORDS[r.result].label)}</td>
                  <td className="py-1.5 text-ink">{r.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {runs.data.length >= 200 ? <p className="mt-2 text-xs text-ink-2">{t('Showing the newest 200. Export to Excel for all of them, or filter.')}</p> : null}
        </div>
      )}
    </div>
  );
}
