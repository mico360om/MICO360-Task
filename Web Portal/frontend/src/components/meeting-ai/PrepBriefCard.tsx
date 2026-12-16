import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { aiMeetingsApi } from '../../api/ai-meetings';
import { ApiError } from '../../lib/api-client';
import { t as tx } from '../../lib/i18n';

/**
 * The meeting's prep brief (16 Dec 2026): what's still open from the previous meeting, the project's overdue tasks and
 * the decisions last time — facts the person may see, always there; an AI summary in their own language when one
 * has been written (each morning for the day's meetings, or "Summarize with AI" here).
 */
export function PrepBriefCard({ meetingId, aiOn }: { meetingId: string; aiOn: boolean }) {
  const api = aiMeetingsApi(apiClient);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['meeting', meetingId, 'prep-brief'],
    queryFn: () => api.prepBrief(meetingId),
    enabled: open,
    refetchInterval: (query) => (query.state.data?.ai && (query.state.data.ai.status === 'QUEUED' || query.state.data.ai.status === 'RUNNING') && !query.state.data.summary ? 2000 : false),
  });
  const summarize = useMutation({
    mutationFn: () => api.summarizeBrief(meetingId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['meeting', meetingId, 'prep-brief'] }),
    onError: (e) => setError(e instanceof ApiError ? e.message : tx('Couldn’t ask the AI. Please try again.')),
  });
  const b = q.data;
  const running = !!b?.ai && (b.ai.status === 'QUEUED' || b.ai.status === 'RUNNING') && !b.summary;
  const dir = b?.locale === 'ar' ? 'rtl' : 'ltr';

  return (
    <section aria-labelledby="prep-brief-title" className="card card-pad" data-testid="prep-brief">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="prep-brief-title" className="font-display text-base font-semibold text-ink">{tx('Prep brief')}</h2>
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="min-h-9 touch-wide:!min-h-11 rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-brand hover:border-brand/40">
          {open ? tx('Hide') : tx('Prep brief')}
        </button>
      </div>
      {open ? (
        <div className="mt-3 flex flex-col gap-3">
          {q.isLoading ? <p className="text-sm text-ink-2">{tx('Gathering the facts…')}</p> : null}
          {q.isError ? <p role="alert" className="text-sm text-danger">{q.error instanceof ApiError ? q.error.message : tx('Couldn’t load the prep brief.')}</p> : null}
          {b ? (
            <>
              {b.summary ? (
                <div dir={dir} className="rounded-xl bg-brand/10 px-3 py-2 text-start text-sm text-ink">
                  <p className="mb-1 text-xs font-semibold text-brand">{b.locale === 'ar' ? 'ملخص الذكاء الاصطناعي' : tx('AI summary')}</p>
                  <p className="whitespace-pre-wrap">{b.summary}</p>
                </div>
              ) : null}
              <div dir={dir} className="flex flex-col gap-2 text-start text-sm text-ink" data-testid="prep-brief-facts">
                <p className="whitespace-pre-wrap">{b.text}</p>
                <FactList title={words(b.locale).open} items={b.facts.openActions.map((a) => `${a.text}${a.owner ? ` — ${a.owner}` : ''}${a.due ? ` · ${a.due}${a.overdue ? ` (${words(b.locale).late})` : ''}` : ''}`)} more={b.facts.moreActions} />
                <FactList title={words(b.locale).decisions} items={b.facts.decisions} more={0} />
                <FactList title={words(b.locale).overdue} items={b.facts.overdueTasks.map((t) => `${t.key} ${t.title} · ${t.due}${t.owners.length ? ` — ${t.owners.join(', ')}` : ''}`)} more={b.facts.moreTasks} />
              </div>
              {!b.summary && !b.empty && aiOn ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => { setError(null); summarize.mutate(); }} disabled={summarize.isPending || running} className="min-h-9 touch-wide:!min-h-11 rounded-lg bg-brand-gradient px-3 text-sm font-semibold text-white shadow-brand disabled:opacity-60">
                    {running || summarize.isPending ? tx('Writing the summary…') : tx('Summarize with AI')}
                  </button>
                  {b.ai?.status === 'FAILED' ? <span role="status" className="text-sm text-warning">{b.ai.error}</span> : null}
                </div>
              ) : null}
              {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
            </>
          ) : null}
        </div>
      ) : (
        <p className="mt-1 text-xs text-ink-3">{tx('Open items from the last meeting, overdue tasks and past decisions. Also in your morning email on the day.')}</p>
      )}
    </section>
  );
}

export default PrepBriefCard;

const words = (locale: 'en' | 'ar') =>
  locale === 'ar'
    ? { open: 'بنود العمل المفتوحة', decisions: 'القرارات', overdue: 'المهام المتأخرة', late: 'متأخر' }
    : { open: 'Open action items', decisions: 'Decisions last time', overdue: 'Overdue tasks', late: 'overdue' };

function FactList({ title, items, more }: { title: string; items: string[]; more: number }) {
  if (!items.length) return null;
  return (
    <div>
      <h3 className="text-xs font-semibold text-ink-2">{title}</h3>
      <ul className="ms-4 list-disc">
        {items.map((t, i) => (
          <li key={i}><bdi>{t}</bdi></li>
        ))}
        {more ? <li className="text-ink-3">+{more}</li> : null}
      </ul>
    </div>
  );
}
