import { apiClient } from '../../api/client';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { aiDailyApi, BRIEF_KEY, type BriefAnswer, type BriefTask } from '../../api/ai-daily';
import { TaskKeyButton } from '../TaskKey';
import { LoadError } from '../ui/LoadError';
import { OVERDUE_CLASS, statusClass } from '../../lib/colour-classes';
import { plural, t as tx } from '../../lib/i18n';
import { KEY_COLUMN, WIDE_LIST } from '../../lib/wide-row';
import { rememberYourDayHeight, YOUR_DAY_FOLD_PX, yourDayReservedHeight } from '../../lib/your-day-height';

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
  // Layout jumps (Dec 2026): the height kept while the card loaded stays for this visit (a shorter day leaves room
  // rather than pulling the widgets below it up); the next visit keeps the height drawn this time.
  const [reserved] = useState(() => (q.isLoading ? yourDayReservedHeight() : 0));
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
      {/* The heading row of every other widget; the 44px “Write again” button doesn't make it taller (no jump when it appears). */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="your-day-title" className="eyebrow">{tx('Your day')}</h2>
        {q.data?.canRefresh ? (
          <button type="button" onClick={() => void refresh()} className="tap -my-3.5 text-xs font-semibold text-brand hover:underline">{tx('Write again')}</button>
        ) : null}
      </div>
      {q.isLoading ? (
        // Layout jumps (Dec 2026): the list area keeps last time's height while it loads, so nothing below moves.
        <div data-testid="your-day-body" style={{ minHeight: reserved || yourDayReservedHeight() }}>
          <p className="py-4 text-center text-sm text-ink-2" role="status">{tx('Getting your day…')}</p>
        </div>
      ) : q.isError || !q.data?.facts ? (
        <LoadError what={tx('your day')} onRetry={() => void q.refetch()} className="py-4 text-center" />
      ) : (
        <FoldedBody keep={reserved}>
          <BriefBody brief={q.data} onOpenTask={onOpenTask} wide={size === 'wide'} />
        </FoldedBody>
      )}
    </section>
  );
}

/**
 * Layout jumps (Dec 2026): a long day is folded at YOUR_DAY_FOLD_PX with "Show all"; the drawn height is remembered
 * for the next load (lib/your-day-height).
 */
function FoldedBody({ children, keep }: { children: ReactNode; keep: number }) {
  const natural = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const measure = () => {
      setLong(el.scrollHeight > YOUR_DAY_FOLD_PX + 8);
      if (!open && natural.current) rememberYourDayHeight(natural.current.getBoundingClientRect().height);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);
  const folded = long && !open;
  return (
    <div data-testid="your-day-body" style={keep ? { minHeight: keep } : undefined}>
      <div ref={natural}>
      <div ref={list} data-testid="your-day-list" className={folded ? 'overflow-hidden [mask-image:linear-gradient(to_bottom,black_85%,transparent)]' : undefined} style={folded ? { maxHeight: YOUR_DAY_FOLD_PX } : undefined}>
        {children}
      </div>
      {long ? (
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="tap text-xs font-semibold text-brand hover:underline">
          {open ? tx('Show fewer') : tx('Show all')}
        </button>
      ) : null}
      </div>
    </div>
  );
}

/**
 * The groups in their order, cut once into two columns of about the same height (so a long Late list doesn't leave the
 * other half of the card empty). Never reordered: the eye, the keyboard and a phone read the same order.
 */
export function twoColumns<T extends { lines: number }>(groups: T[]): [T[], T[]] {
  let at = groups.length;
  let best = Infinity;
  for (let i = 1; i < groups.length; i++) {
    const tallest = Math.max(sum(groups.slice(0, i)), sum(groups.slice(i)));
    if (tallest < best) {
      best = tallest;
      at = i;
    }
  }
  return [groups.slice(0, at), groups.slice(at)];
}
const sum = (groups: { lines: number }[]) => groups.reduce((n, g) => n + g.lines + 1.5, 0);

function BriefBody({ brief, onOpenTask, wide }: { brief: BriefAnswer; onOpenTask: (taskId: string) => void; wide: boolean }) {
  const f = brief.facts;
  const groups: { id: string; lines: number; node: ReactNode }[] = [];
  if (f.overdue.length) groups.push({ id: 'late', lines: f.overdue.length, node: <TaskGroup title={tx('Late')} tone={OVERDUE_CLASS.text} tasks={f.overdue} onOpenTask={onOpenTask} /> });
  if (f.dueToday.length) groups.push({ id: 'today', lines: f.dueToday.length, node: <TaskGroup title={tx('Due today')} tone="text-ink" tasks={f.dueToday} onOpenTask={onOpenTask} /> });
  if (f.blocked.length) groups.push({ id: 'blocked', lines: f.blocked.length, node: <TaskGroup title={tx('Blocked')} tone={statusClass('BLOCKED').text} tasks={f.blocked} onOpenTask={onOpenTask} /> });
  if (f.meetings.length) {
    groups.push({
      id: 'meetings',
      lines: f.meetings.reduce((n, m) => n + (m.prep ? 1.7 : 1), 0),
      node: (
        <Group title={tx('Today’s meetings')}>
          {f.meetings.map((m) => (
            <li key={m.id} className="px-2 py-1 text-sm">
              {/* The time takes the task numbers' column, so meetings and tasks line up. */}
              <Link to={`/meetings/${m.id}`} className="inline-flex min-h-6 max-w-full items-baseline gap-3 font-medium text-ink hover:underline">
                <span className={`${KEY_COLUMN} tabular-nums text-ink-2`}>{m.time}</span> <bdi dir="auto" className="min-w-0">{m.title}</bdi>
              </Link>
              {m.location ? <span className="text-ink-2"> · <bdi dir="auto">{m.location}</bdi></span> : null}
              {m.prep ? <p className="mt-0.5 ps-[5.75rem] text-xs text-ink-2"><span className="font-semibold">{tx('Prep:')}</span> <bdi dir="auto">{m.prep}</bdi></p> : null}
            </li>
          ))}
        </Group>
      ),
    });
  }
  if (f.changes.total) {
    groups.push({
      id: 'changes',
      lines: f.changes.items.length,
      node: (
        <Group title={tx('Since yesterday evening ({count})', { count: f.changes.total })}>
          {f.changes.items.map((c, i) => (
            <li key={`${c.taskId}-${i}`} className="flex min-w-0 items-center gap-3 px-2 py-1 text-sm text-ink-2">
              <span className={KEY_COLUMN}>{c.taskId && c.key ? <TaskKeyButton value={c.key} title={c.title} onClick={() => onOpenTask(c.taskId!)} /> : null}</span>
              <span className="min-w-0"><bdi dir="auto" className="text-ink">{c.who}</bdi> {c.what}</span>
            </li>
          ))}
        </Group>
      ),
    });
  }
  const [first, second] = wide ? twoColumns(groups) : [groups, []];
  return (
    <div className="flex flex-col gap-3">
      <Sentence brief={brief} />
      {brief.state === 'empty' ? (
        <p className="text-sm text-ink-2">{tx('Nothing due, nothing blocked and no meetings today.')}</p>
      ) : (
        <div className={`grid gap-x-8 gap-y-4 ${second.length ? 'lg:grid-cols-2' : ''}`}>
          {[first, second].map((column, i) =>
            column.length ? (
              <div key={i} className="flex min-w-0 flex-col gap-4">
                {column.map((g) => <Fragment key={g.id}>{g.node}</Fragment>)}
              </div>
            ) : null,
          )}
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

/** One group of the day: its heading over a line, its rows below. */
function Group({ title, tone = 'text-ink-2', children }: { title: string; tone?: string; children: ReactNode }) {
  return (
    <div className={WIDE_LIST}>
      <h3 className={`mb-1 border-b border-line px-2 pb-1.5 text-xs font-semibold ${tone}`}>{title}</h3>
      {/* Ease of use (Dec 2026): each row at least 24px tall, so a finger lands on the right one. */}
      <ul className="flex flex-col">{children}</ul>
    </div>
  );
}

/**
 * A task: its number, its title, its project, how late it is — in columns that line up down the card. In a narrow
 * column (a phone, a Small widget) the project goes under the title, so neither is squeezed.
 */
function TaskGroup({ title, tone, tasks, onOpenTask }: { title: string; tone: string; tasks: BriefTask[]; onOpenTask: (taskId: string) => void }) {
  const late = tasks.some((t) => t.late);
  return (
    <Group title={`${title} (${tasks.length})`} tone={tone}>
      {tasks.map((t) => (
        <li
          key={t.id}
          className={`grid grid-cols-[minmax(5rem,auto)_minmax(0,1fr)_auto] items-center gap-x-3 rounded-lg px-2 py-0.5 text-sm hover:bg-ground/60 ${
            late ? '[@container(min-width:34rem)]:grid-cols-[minmax(5rem,auto)_minmax(0,3fr)_minmax(0,2fr)_6.5rem]' : '[@container(min-width:34rem)]:grid-cols-[minmax(5rem,auto)_minmax(0,3fr)_minmax(0,2fr)]'
          }`}
        >
          <TaskKeyButton value={t.key} title={t.title} onClick={() => onOpenTask(t.id)} className="justify-self-start" />
          <button type="button" onClick={() => onOpenTask(t.id)} title={t.title} className="min-h-6 max-w-full justify-self-start truncate text-start text-ink hover:underline" dir="auto">{t.title}</button>
          {t.project ? (
            <bdi title={t.project} className="col-start-2 row-start-2 min-w-0 truncate text-xs text-ink-2 [@container(min-width:34rem)]:col-start-3 [@container(min-width:34rem)]:row-start-1">{t.project}</bdi>
          ) : null}
          {t.late ? (
            <span className={`col-start-3 row-start-1 whitespace-nowrap text-xs font-semibold [@container(min-width:34rem)]:col-start-4 ${OVERDUE_CLASS.text}`}>
              {plural(t.late, { one: '{count} day late', other: '{count} days late' })}
            </span>
          ) : null}
        </li>
      ))}
    </Group>
  );
}

export default YourDayWidget;
