import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import type { AiConfig } from '../../api/ai';
import { aiInsightsApi, type QualityDetail, type QualityMark, type QualityResult, type QualityRun } from '../../api/ai-insights';
import { useDateSettings } from '../../lib/useDatePrefs';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { FieldError, fieldClass } from '../ui/Field';
import { LoadError } from '../ui/LoadError';
import { Segmented } from '../ui/Segmented';
import { PartHeading, TOUCH, errMsg, inUseFor, isUsable } from './shared';
import { percent, seconds } from './insight-parts';
import { msg, t } from '../../lib/i18n';
import { fmtDate, fmtNumber } from '../../lib/i18n/format';

const RUNS_KEY = ['ai-quality', 'runs'] as const;
const MAX_MODELS = 3;
const MARK: Record<QualityMark, { label: string; tone: BadgeTone }> = {
  right: { label: msg('Right'), tone: 'success' },
  slow: { label: msg('Right, but slow'), tone: 'warning' },
  wrong: { label: msg('Wrong'), tone: 'danger' },
  failed: { label: msg('Failed'), tone: 'danger' },
};
const STATUS: Record<QualityRun['status'], string> = { RUNNING: msg('Running'), DONE: msg('Finished'), STOPPED: msg('Stopped'), FAILED: msg('Didn’t finish') };

/** Why an answer is wrong, in the page's language (the server keeps it in English). */
export function whyText(why: string): string {
  const list = /^(Missing|It should not have): (.+)\.$/.exec(why);
  if (list) return list[1] === 'Missing' ? t('Missing: {list}.', { list: list[2]! }) : t('It should not have: {list}.', { list: list[2]! });
  const field = /^The (due date|priority) should be (.+), not (.+)\.$/.exec(why);
  if (field) {
    const named: Record<string, string> = { LOW: t('Low'), NORMAL: t('Normal'), HIGH: t('High'), URGENT: t('Urgent') };
    const got = field[3] === 'empty' ? t('empty') : (named[field[3]!] ?? field[3]!);
    return field[1] === 'priority' ? t('The priority should be {want}, not {got}.', { want: t(field[2]!), got }) : t('The due date should be {want}, not {got}.', { want: field[2]!, got });
  }
  return t(why);
}

/** Said by the server word for word. */
export const FIXED_WHYS = [
  msg('It should have said that this isn’t known.'),
  msg('It asked a question back instead of answering.'),
  msg('It said the answer isn’t available.'),
  msg('It answered in the wrong language.'),
  msg('The project should be Contoso Warehouse.'),
  msg('It should repeat every month.'),
  msg('No answer within 2 minutes.'),
  msg('This model was switched off while the check was running.'),
  msg('The server restarted while it was running. Run it again.'),
  msg('Something went wrong. Run it again.'),
];

/**
 * The quality check: one button, 30 fixed questions in English and Arabic about a made-up company, up to three models
 * side by side. It runs in the background on the server; this page follows it.
 */
export default function QualitySection({ config, pollMs = 2000 }: { config: AiConfig; pollMs?: number }) {
  const api = aiInsightsApi(apiClient);
  const qc = useQueryClient();
  const { timeZone } = useDateSettings();
  const usable = config.models.filter((m) => m.capabilities.includes('chat') && isUsable(config, m.id));
  const [chosen, setChosen] = useState<string[] | null>(null);
  const picked = (chosen ?? [inUseFor(config, 'chat')]).filter((id): id is string => !!id && usable.some((m) => m.id === id));
  const [openId, setOpenId] = useState<string | null>(null);
  const runsQ = useQuery({ queryKey: RUNS_KEY, queryFn: () => api.qualityRuns(), refetchInterval: (query) => (query.state.data?.runs?.some((r) => r.status === 'RUNNING') ? pollMs * 2 : false) });
  const runs = Array.isArray(runsQ.data?.runs) ? runsQ.data.runs : [];
  const id = openId ?? runs[0]?.id ?? null;
  const runQ = useQuery({ queryKey: ['ai-quality', 'run', id], queryFn: () => api.qualityRun(id!), enabled: !!id, refetchInterval: (query) => (query.state.data?.status === 'RUNNING' ? pollMs : false) });
  const run = runQ.data?.id === id ? runQ.data : undefined;
  const running = run?.status === 'RUNNING' ? run : runs.find((r) => r.status === 'RUNNING');
  const took = (r: QualityDetail) => {
    qc.setQueryData(['ai-quality', 'run', r.id], r);
    setOpenId(r.id);
    void qc.invalidateQueries({ queryKey: RUNS_KEY });
  };
  const start = useMutation({ mutationFn: () => api.startQuality(picked), onSuccess: took });
  const stop = useMutation({ mutationFn: (runId: string) => api.stopQuality(runId), onSuccess: took });
  const status = run?.status;
  useEffect(() => {
    if (status && status !== 'RUNNING') void qc.invalidateQueries({ queryKey: RUNS_KEY });
  }, [status, qc]);
  const when = (iso: string) => fmtDate(iso, { timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const total = runsQ.data?.questions ?? 30;

  return (
    <section aria-labelledby="ai-quality-h">
      <PartHeading id="ai-quality-h" title={t('Quality check')}>
        {t('Asks your AI {count} fixed questions, half in English and half in Arabic, about a made-up company, and shows which answers are right, wrong or slow. Choose up to 3 models to compare them.', { count: total })}
      </PartHeading>
      <div className="card card-pad space-y-3">
        {usable.length === 0 ? (
          <p className="text-sm text-ink-2">{t('No chat model is ready to use. Switch one on in Models first.')}</p>
        ) : (
          <>
            <fieldset disabled={!!running}>
              <legend className="mb-2 text-sm font-semibold text-ink">{t('Models to check')}</legend>
              <div className="flex max-h-60 flex-wrap gap-2 overflow-y-auto p-0.5">
                {usable.map((m) => {
                  const on = picked.includes(m.id);
                  return (
                    <label key={m.id} className={`inline-flex min-h-9 max-w-full cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm transition-colors has-[:disabled]:cursor-not-allowed has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand/40 ${TOUCH} ${on ? 'border-brand bg-brand/5 text-ink' : 'border-line text-ink-2 hover:text-ink'}`}>
                      <input type="checkbox" checked={on} disabled={!on && picked.length >= MAX_MODELS} onChange={(e) => setChosen(e.target.checked ? [...picked, m.id] : picked.filter((x) => x !== m.id))} className="h-4 w-4 flex-none accent-brand" />
                      <bdi className="min-w-0 break-words">{m.displayName}</bdi>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {running ? (
                <Button size="sm" variant="secondary" className={TOUCH} loading={stop.isPending} onClick={() => stop.mutate(running.id)}>{t('Stop the check')}</Button>
              ) : (
                <Button size="sm" className={TOUCH} disabled={picked.length === 0} loading={start.isPending} onClick={() => start.mutate()} data-quality-start>{t('Run the quality check')}</Button>
              )}
              <p className="min-w-0 flex-1 basis-64 text-xs text-ink-2">{t('This uses some of your AI allowance: {count} questions for each model. No company data is read or sent. It can take several minutes; you can leave this page.', { count: total })}</p>
            </div>
            {start.isError ? <FieldError>{errMsg(start.error)}</FieldError> : null}
            {stop.isError ? <FieldError>{errMsg(stop.error)}</FieldError> : null}
          </>
        )}
      </div>

      {runsQ.isError || runQ.isError ? (
        <LoadError what={t('the quality check')} onRetry={() => void (runsQ.isError ? runsQ.refetch() : runQ.refetch())} className="card card-pad mt-4" />
      ) : runsQ.isLoading || (id && !run) ? (
        <div role="status" aria-label={t('Loading…')} className="skeleton mt-4 h-40 rounded-xl" />
      ) : !run ? (
        <div className="mt-4"><EmptyState title={t('No quality check yet')} description={t('Run it once now, and again after you change a model, to see whether the answers got better.')} /></div>
      ) : (
        <div className="mt-6">
          <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <h3 className="text-sm font-semibold text-ink">{t('Result')}</h3>
            <Badge tone={run.status === 'RUNNING' ? 'info' : run.status === 'DONE' ? 'success' : 'warning'} dot>{t(STATUS[run.status])}</Badge>
            {runs.length > 1 ? (
              <select aria-label={t('Which check to show')} value={run.id} onChange={(e) => setOpenId(e.target.value)} className={fieldClass(false, 'ms-auto w-auto max-w-full')}>
                {runs.map((r) => <option key={r.id} value={r.id}>{when(r.createdAt)} · {r.models.map((m) => m.name).join(', ')}</option>)}
              </select>
            ) : <span className="ms-auto text-xs text-ink-2">{when(run.createdAt)}</span>}
          </div>
          {run.error ? <p className="mb-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-ink">{whyText(run.error)}</p> : null}
          {run.status === 'RUNNING' ? (
            <div className="mb-4">
              <progress aria-label={t('Questions answered')} value={run.done} max={run.total} className="h-2 w-full overflow-hidden rounded-full accent-brand" />
              <p role="status" className="mt-1 text-xs text-ink-2">{t('{done} of {total} questions answered', { done: fmtNumber(run.done), total: fmtNumber(run.total) })}</p>
            </div>
          ) : null}
          <Compare run={run} />
          <Questions run={run} />
        </div>
      )}
    </section>
  );
}

function Compare({ run }: { run: QualityDetail }) {
  return (
    <ul aria-label={t('Models compared')} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {run.models.map((m) => {
        const good = m.right + m.slow;
        const line = (label: string, n: number, tone: string) => <li className="flex justify-between gap-2"><span>{label}</span><span className={`tabular-nums ${n ? `font-semibold ${tone}` : ''}`}>{fmtNumber(n)}</span></li>;
        return (
          <li key={m.id} data-quality-model={m.name} className="card card-pad">
            <p className="break-words text-sm font-semibold text-ink"><bdi>{m.name}</bdi></p>
            <p className="mt-1"><span className="text-2xl font-semibold tabular-nums text-ink">{percent(good, m.answered)}</span> <span className="text-sm text-ink-2">{t('right: {good} of {total}', { good: fmtNumber(good), total: fmtNumber(m.answered) })}</span></p>
            <div aria-hidden="true" className="mt-2 flex h-2 gap-0.5 overflow-hidden rounded-full bg-ground">
              {[[m.right, 'bg-success'], [m.slow, 'bg-warning'], [m.wrong + m.failed, 'bg-danger']].map(([n, c]) => (Number(n) ? <span key={String(c)} className={String(c)} style={{ flexGrow: Number(n) }} /> : null))}
            </div>
            <ul className="mt-3 space-y-1 text-sm text-ink-2">
              {line(t('Wrong'), m.wrong, 'text-danger')}
              {line(t('Failed'), m.failed, 'text-danger')}
              {line(t('Slow (over 30 s)'), m.slow, 'text-warning')}
              <li className="flex justify-between gap-2"><span>{t('Average time')}</span><span className="tabular-nums">{seconds(m.averageMs)}</span></li>
            </ul>
          </li>
        );
      })}
    </ul>
  );
}

function Questions({ run }: { run: QualityDetail }) {
  const [show, setShow] = useState<'problems' | 'all'>('problems');
  const by = (q: string) => run.models.map((m) => run.results.find((r) => r.question === q && r.model === m.id));
  const bad = (r?: QualityResult) => !!r && r.mark !== 'right';
  const asked = run.questions.filter((q) => by(q.id).some(Boolean));
  const rows = show === 'all' ? asked : asked.filter((q) => by(q.id).some(bad));
  if (!asked.length) return null;
  return (
    <div className="mt-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">{t('Question by question')}</h3>
        <Segmented label={t('Show')} value={show} onPick={setShow} options={[{ value: 'problems', label: t('Only problems') }, { value: 'all', label: t('All') }]} />
      </div>
      {rows.length === 0 ? <p className="card px-4 py-6 text-center text-sm text-ink-2">{t('Every answer so far is right.')}</p> : null}
      <ul data-quality-questions className={rows.length ? 'card divide-y divide-line' : 'hidden'}>
        {rows.map((q) => (
          <li key={q.id} data-quality-question={q.id} className="px-4 py-3 text-sm phone:px-3">
            <p dir="auto" className="break-words font-medium text-ink">{q.text}</p>
            <ul className="mt-1.5 space-y-1.5">
              {by(q.id).map((r) => {
                const m = r && run.models.find((x) => x.id === r.model);
                return r && m ? (
                  <li key={r.model}>
                    <details>
                      <summary className="flex cursor-pointer flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg py-0.5 touch-wide:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40">
                        <Badge tone={MARK[r.mark].tone}>{t(MARK[r.mark].label)}</Badge>
                        <bdi className="text-ink-2">{m.name}</bdi>
                        <span className="text-xs tabular-nums text-ink-2">{seconds(r.ms)}</span>
                        {r.why ? <span className="min-w-0 break-words text-ink-2">{whyText(r.why)}</span> : null}
                        <span className="text-xs font-semibold text-brand">{t('See the answer')}</span>
                      </summary>
                      <p dir="auto" className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-ground/60 px-3 py-2 text-ink-2">{r.answer || t('No answer.')}</p>
                    </details>
                  </li>
                ) : null;
              })}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}
