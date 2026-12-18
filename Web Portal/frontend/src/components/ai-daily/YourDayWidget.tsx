import { apiClient } from '../../api/client';
import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { aiDailyApi, BRIEF_KEY, type BriefAnswer, type BriefTask } from '../../api/ai-daily';
import { TaskKeyButton } from '../TaskKey';
import { LoadError } from '../ui/LoadError';
import { OVERDUE_CLASS, statusClass } from '../../lib/colour-classes';
import { t as tx } from '../../lib/i18n';

/** How often the card asks whether the AI sentence is written yet (the provider can take two minutes). */
const SENTENCE_POLL_MS = 15_000;

/**
 * Dec 2026 Morning brief — the "Your day" card: what is due, blocked, today's meetings (with each one's prep brief when
 * written) and what changed overnight on my projects. The facts are the server's (my own access) and always show; the
 * AI sentence is written early each morning and is added when ready. Nothing here changes anything.
 */
export function YourDayWidget({ onOpenTask, size }: { onOpenTask: (taskId: string) => void; size: 'small' | 'wide' }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: BRIEF_KEY, queryFn: () => aiDailyApi(apiClient).brief(), staleTime: 60_000 });
  const working = q.data?.state === 'working';
  // While the AI is writing, a small check every 15 s; the facts don't move.
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => {
      aiDailyApi(apiClient)
        .briefSentence()
        .then((s) => {
          if (s.state !== 'working') qc.setQueryData<BriefAnswer>(BRIEF_KEY, (old) => (old ? { ...old, ...s } : old));
        })
        .catch(() => {});
    }, SENTENCE_POLL_MS);
    return () => clearInterval(timer);
  }, [working, qc]);

  async function refresh() {
    try {
      qc.setQueryData(BRIEF_KEY, await aiDailyApi(apiClient).brief(true));
    } catch {
      void q.refetch();
    }
  }

  return (
    <section className="card card-pad" data-testid="your-day" aria-labelledby="your-day-title">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="your-day-title" className="eyebrow">{tx('Your day')}</h2>
        {q.data?.canRefresh ? (
          <button type="button" onClick={() => void refresh()} className="tap text-xs font-semibold text-brand hover:underline">{tx('Write again')}</button>
        ) : null}
      </div>
      {q.isLoading ? (
        <p className="py-4 text-center text-sm text-ink-2" role="status">{tx('Getting your day…')}</p>
      ) : q.isError || !q.data?.facts ? (
        <LoadError what={tx('your day')} onRetry={() => void q.refetch()} className="py-4 text-center" />
      ) : (
        <BriefBody brief={q.data} onOpenTask={onOpenTask} wide={size === 'wide'} />
      )}
    </section>
  );
}

function BriefBody({ brief, onOpenTask, wide }: { brief: BriefAnswer; onOpenTask: (taskId: string) => void; wide: boolean }) {
  const f = brief.facts;
  return (
    <div className="flex flex-col gap-3">
      <Sentence brief={brief} />
      {brief.state === 'empty' ? (
        <p className="text-sm text-ink-2">{tx('Nothing due, nothing blocked and no meetings today.')}</p>
      ) : (
        <div className={`grid gap-3 ${wide ? 'lg:grid-cols-2' : ''}`}>
          {f.overdue.length ? <TaskGroup title={tx('Late')} tone={OVERDUE_CLASS.text} tasks={f.overdue} onOpenTask={onOpenTask} /> : null}
          {f.dueToday.length ? <TaskGroup title={tx('Due today')} tone="text-ink" tasks={f.dueToday} onOpenTask={onOpenTask} /> : null}
          {f.blocked.length ? <TaskGroup title={tx('Blocked')} tone={statusClass('BLOCKED').text} tasks={f.blocked} onOpenTask={onOpenTask} /> : null}
          {f.meetings.length ? (
            <div>
              <h3 className="mb-1 text-xs font-semibold text-ink-2">{tx('Today’s meetings')}</h3>
              <ul className="flex flex-col gap-1.5">
                {f.meetings.map((m) => (
                  <li key={m.id} className="text-sm">
                    <Link to={`/meetings/${m.id}`} className="inline-block min-h-6 py-0.5 font-medium text-ink hover:underline">
                      <span className="tabular-nums text-ink-2">{m.time}</span> <bdi dir="auto">{m.title}</bdi>
                    </Link>
                    {m.location ? <span className="text-ink-2"> · <bdi dir="auto">{m.location}</bdi></span> : null}
                    {m.prep ? <p className="mt-0.5 text-xs text-ink-2" dir="auto"><span className="font-semibold">{tx('Prep:')}</span> {m.prep}</p> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {f.changes.total ? (
            <div>
              <h3 className="mb-1 text-xs font-semibold text-ink-2">{tx('Since yesterday evening ({count})', { count: f.changes.total })}</h3>
              <ul className="flex flex-col gap-1">
                {f.changes.items.map((c, i) => (
                  <li key={`${c.taskId}-${i}`} className="text-sm text-ink-2" dir="auto">
                    {c.taskId && c.key ? <TaskKeyButton value={c.key} title={c.title} onClick={() => onOpenTask(c.taskId!)} /> : null} <bdi dir="auto" className="text-ink">{c.who}</bdi> {c.what}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function Sentence({ brief }: { brief: BriefAnswer }) {
  if (brief.sentence) {
    return (
      <p className="rounded-lg bg-info-soft px-3 py-2 text-sm text-ink" dir="auto" data-testid="your-day-sentence">
        {brief.sentence} <span className="text-xs text-ink-2">{tx('· written by AI')}</span>
      </p>
    );
  }
  if (brief.state === 'working') return <p className="text-xs text-ink-2" role="status">{tx('AI is writing a short summary — the facts are below.')}</p>;
  if (brief.note && brief.state === 'failed') return <p className="text-xs text-ink-2">{brief.note}</p>;
  return null;
}

function TaskGroup({ title, tone, tasks, onOpenTask }: { title: string; tone: string; tasks: BriefTask[]; onOpenTask: (taskId: string) => void }) {
  return (
    <div>
      <h3 className={`mb-1 text-xs font-semibold ${tone}`}>{title} ({tasks.length})</h3>
      {/* Ease of use (Dec 2026): each row at least 24px tall, so a finger lands on the right one. */}
      <ul className="flex flex-col gap-1">
        {tasks.map((t) => (
          <li key={t.id} className="flex min-w-0 items-center gap-2 text-sm">
            <TaskKeyButton value={t.key} title={t.title} onClick={() => onOpenTask(t.id)} />
            <button type="button" onClick={() => onOpenTask(t.id)} className="min-h-6 min-w-0 truncate text-start text-ink hover:underline" dir="auto">{t.title}</button>
            {t.project ? <span dir="auto" className="shrink-0 text-xs text-ink-2">{t.project}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default YourDayWidget;
