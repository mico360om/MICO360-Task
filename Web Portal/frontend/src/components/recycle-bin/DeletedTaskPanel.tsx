import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { BIN_KEY, binApi, type BinDetail } from '../../api/recycle-bin';
import { ApiError } from '../../lib/api-client';
import { binBannerLead, binCountdown, eraseText, restoredNotice, restoreText } from '../../lib/recycle-bin';
import { buildTaskTimeline } from '../../lib/task-history-extra';
import { invalidateTaskQueries } from '../../lib/task-cache';
import { showTaskNotice } from '../../lib/task-notice';
import { useCompanyTimeZone } from '../../lib/useCompanyTimeZone';
import { dueDayKey, todayKey } from '../../lib/due-date';
import { dayText, instantDayText } from '../../lib/i18n/day-words-l10n';
import { formatSize } from '../task-drawer/attachments';
import { TaskKey } from '../TaskKey';
import { CategoryChips } from '../CategoryChip';
import { GUEST_WORDS } from '../../lib/guest-contacts';
import { ProjectAvatar } from '../ProjectAvatar';
import { PriorityBadge } from '../ui/PriorityBadge';
import { StatusPill } from '../ui/StatusPill';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { TOUCH_TALL } from '../../lib/touch';
import type { Priority } from '../../api/tasks';
import { plural, t as tx } from '../../lib/i18n';
import { fill } from '../i18n/fill';

/** A section of the read-only view: its heading and what it holds (nothing when it is empty). */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-5" aria-label={title}>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-3">{title}</h3>
      <div className="mt-1.5 text-sm text-ink">{children}</div>
    </section>
  );
}

/**
 * Recycle Bin: a deleted task opened (from the bin, an old notification, an email link): for someone who
 * may restore it, the task as it was, read-only, under a banner — "In the Recycle Bin — deleted by Ali on
 * 3 Nov · 53 days left" — with Restore (a copy of a series deleted as a whole: this task, or all of
 * them) and, for an administrator, Delete forever. Anyone else: "This task was deleted".
 */
export function DeletedTaskPanel({ taskId, onClose, closeButton }: { taskId: string; onClose: () => void; closeButton: ReactNode }) {
  const queryClient = useQueryClient();
  const timeZone = useCompanyTimeZone();
  const today = todayKey(timeZone);
  const q = useQuery({ queryKey: [...BIN_KEY, 'task', taskId], queryFn: () => binApi(apiClient).detail(taskId), retry: false });
  const [problem, setProblem] = useState<string | null>(null);
  const [erasing, setErasing] = useState(false);
  const failed = (e: unknown) => setProblem(e instanceof ApiError && e.message ? e.message : tx('Couldn’t do that. Check your connection and try again.'));

  const restoreM = useMutation({
    mutationFn: (whole: boolean) => binApi(apiClient).restore([taskId], whole),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: BIN_KEY });
      if (!r.restored.length) return setProblem(restoreText(r));
      showTaskNotice({ ...restoredNotice(r), taskId: null });
      // The panel reads the task again: it is back, so the task itself shows.
      void invalidateTaskQueries(queryClient);
      void queryClient.invalidateQueries({ queryKey: ['task', taskId] });
    },
    onError: failed,
  });
  const eraseM = useMutation({
    mutationFn: () => binApi(apiClient).erase([taskId]),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: BIN_KEY });
      setErasing(false);
      showTaskNotice({ text: eraseText(r).replace(/\.$/, ''), taskId: null, key: null });
      onClose();
    },
    onError: (e) => {
      setErasing(false);
      failed(e);
    },
  });

  if (q.isLoading) {
    return (
      <div role="dialog" aria-modal="true" aria-label={tx('Loading task')} aria-busy="true" className="flex h-full w-full flex-col gap-3 border-s border-line bg-surface p-5 text-ink-2">
        <p role="status">{tx('Loading…')}</p>
        {closeButton}
      </div>
    );
  }
  if (!q.data) {
    return (
      <div role="dialog" aria-modal="true" aria-label={tx('Task deleted')} className="flex h-full w-full flex-col gap-3 border-s border-line bg-surface p-5">
        <p role="alert" className="text-sm text-ink">{tx('This task was deleted.')}</p>
        <div className="flex gap-2">{closeButton}</div>
      </div>
    );
  }

  const d: BinDetail = q.data;
  const t = d.task;
  const countdown = binCountdown(d.bin.daysLeft);
  const busy = restoreM.isPending || eraseM.isPending;
  // 1.24: the task panel's timeline (guest and category lines worded as there).
  const history = buildTaskTimeline(d.history.map((h) => ({ id: h.id, action: h.action, actorName: h.actor?.name ?? tx('Someone'), createdAt: h.createdAt, meta: h.meta })));
  // A date-only value keeps its day; an instant (a repeat copy's start: "now") is read in company time.
  const day = (iso: string | null) => (iso ? dayText(dueDayKey(iso, timeZone) ?? iso.slice(0, 10)) : '—');

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="deleted-task-title" className="flex h-full w-full flex-col border-s border-line bg-surface">
      <div className="flex-none border-b border-line px-4 py-3 sm:px-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <TaskKey value={t.key} size="lg" />
              <StatusPill category={t.status.category} label={t.status.name} />
            </div>
            <h2 id="deleted-task-title" dir="auto" className="mt-1.5 break-words font-display text-xl font-bold text-ink line-through decoration-ink-3/60">
              {t.title}
            </h2>
            <p className="mt-1 flex items-center gap-1.5 text-sm text-ink-2">
              <ProjectAvatar project={t.project} size="xs" />
              <bdi>{t.project.name}</bdi>
            </p>
          </div>
          <div className="flex-none">{closeButton}</div>
        </div>
        {/* The banner: in the bin, who deleted it, when, how long is left — and what this person may do. */}
        <div role="status" className="mt-3 rounded-xl border border-warning/40 bg-warning-soft px-3 py-2.5 text-sm text-ink">
          <p className="font-medium">
            {binBannerLead(d.bin, timeZone, today)}
            <span aria-hidden="true"> · </span>
            <span data-tone={countdown.tone} className={`font-semibold ${countdown.tone === 'danger' ? 'text-danger' : countdown.tone === 'warning' ? 'text-warning' : 'text-ink'}`}>
              {countdown.text}
            </span>
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {d.bin.batch ? (
              <>
                <Button size="sm" onClick={() => restoreM.mutate(false)} loading={restoreM.isPending && restoreM.variables === false} disabled={busy} className={TOUCH_TALL}>
                  {tx('Restore this task')}</Button>
                <Button size="sm" variant="secondary" onClick={() => restoreM.mutate(true)} loading={restoreM.isPending && restoreM.variables === true} disabled={busy} className={TOUCH_TALL}>
                  {plural(d.bin.batch.size, { one: 'Restore all {count}', other: 'Restore all {count}' })}
                </Button>
              </>
            ) : (
              <Button size="sm" onClick={() => restoreM.mutate(false)} loading={restoreM.isPending} disabled={busy} className={TOUCH_TALL}>
                {tx('Restore')}</Button>
            )}
            {d.bin.canErase ? (
              <Button size="sm" variant="ghost" onClick={() => setErasing(true)} disabled={busy} className={`!text-danger hover:!bg-danger-soft ${TOUCH_TALL}`}>
                {tx('Delete forever')}</Button>
            ) : null}
          </div>
          {d.bin.batch ? <p className="mt-1.5 text-xs text-ink-2">{plural(d.bin.batch.size, { one: 'Deleted with its repeating series ({count} tasks).', other: 'Deleted with its repeating series ({count} tasks).' })}</p> : null}
          {problem ? (
            <p role="alert" className="mt-2 text-sm font-medium text-danger">
              {problem}
            </p>
          ) : null}
        </div>
      </div>

      {/* It scrolls and holds no buttons or links of its own: focusable, so a keyboard can scroll it too. */}
      <div role="region" aria-label={tx('The deleted task, read-only')} tabIndex={0} className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40 sm:px-6">
        <p className="sr-only">{tx('This task is in the Recycle Bin. It can’t be changed until it is restored.')}</p>
        <Section title={tx('Details')}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-ink-2">{tx('Priority')}</dt>
            <dd>
              <PriorityBadge priority={t.priority as Priority} />
            </dd>
            <dt className="text-ink-2">{tx('Start')}</dt>
            <dd>{day(t.startDate)}</dd>
            <dt className="text-ink-2">{tx('Due')}</dt>
            <dd>{day(t.dueDate)}</dd>
            {t.isMilestone ? (
              <>
                <dt className="text-ink-2">{tx('Milestone')}</dt>
                <dd>{tx('Yes')}</dd>
              </>
            ) : null}
            {t.repeats ? (
              <>
                <dt className="text-ink-2">{tx('Repeats')}</dt>
                <dd>{tx('Part of a repeating series')}</dd>
              </>
            ) : null}
            <dt className="text-ink-2">{tx('Created', undefined, 'date')}</dt>
            <dd>
              {t.createdBy
                ? fill(tx('{day} by {name}'), { day: instantDayText(t.createdAt, timeZone), name: <bdi>{t.createdBy.name}</bdi> })
                : instantDayText(t.createdAt, timeZone)}
            </dd>
            {t.formerKeys.length ? (
              <>
                <dt className="text-ink-2">{tx('Old numbers')}</dt>
                <dd>{t.formerKeys.join(', ')}</dd>
              </>
            ) : null}
          </dl>
        </Section>
        {t.description ? (
          <Section title={tx('Description')}>
            <p dir="auto" className="whitespace-pre-wrap break-words">
              {t.description}
            </p>
          </Section>
        ) : null}
        {d.assignees.length ? <Section title={tx('Assigned to')}><bdi>{d.assignees.map((a) => a.name).join(', ')}</bdi></Section> : null}
        {d.tags.length ? (
          <Section title={tx('Tags')}>
            <ul className="flex flex-wrap gap-1.5">
              {d.tags.map((tag) => (
                <li key={tag.name} dir="auto" className="rounded-md bg-ground px-2 py-0.5 text-xs font-medium text-ink-2">
                  {tag.name}
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
        {d.categories?.length ? (
          <Section title={tx('Categories')}>
            <CategoryChips categories={d.categories} density="detailed" />
          </Section>
        ) : null}
        {/* 1.24: external contacts are guests. */}
        {d.contacts.length ? <Section title={tx(GUEST_WORDS.heading)}><bdi>{d.contacts.map((c) => (c.company ? `${c.name} (${c.company})` : c.name)).join(', ')}</bdi></Section> : null}
        {d.blockers.length ? <Section title={tx('Blocked by')}><bdi>{d.blockers.map((b) => `${b.key} ${b.title}`).join(', ')}</bdi></Section> : null}
        {d.checklists.map((list, i) => (
          <Section key={`${list.title}-${i}`} title={list.title}>
            <ul className="space-y-0.5">
              {list.items.map((item, j) => (
                <li key={j} style={{ paddingInlineStart: `${Math.min(item.depth, 4) * 1.25}rem` }} className={item.done ? 'text-ink-2 line-through' : ''}>
                  <span aria-hidden="true">{item.done ? '☑ ' : '☐ '}</span>
                  <span className="sr-only">{item.done ? tx('Done: ') : tx('Not done: ')}</span>
                  <span dir="auto">{item.text}</span>
                </li>
              ))}
            </ul>
          </Section>
        ))}
        {d.files.length ? (
          <Section title={tx('Files ({count})', { count: d.files.length })}>
            <ul className="space-y-0.5">
              {d.files.map((f, i) => (
                <li key={i}>
                  <bdi>{f.filename}</bdi> <span className="text-ink-3">· {formatSize(f.sizeBytes)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-ink-3">{tx('Restore the task to open its files.')}</p>
          </Section>
        ) : null}
        {d.comments.length ? (
          <Section title={tx('Comments ({count})', { count: d.comments.length })}>
            <ul className="space-y-3">
              {d.comments.map((c) => (
                <li key={c.id}>
                  <p className="text-xs text-ink-2">
                    <bdi className="font-semibold text-ink">{c.author?.name ?? tx('Someone')}</bdi> · {instantDayText(c.createdAt, timeZone)}
                  </p>
                  <p dir="auto" className="whitespace-pre-wrap break-words">
                    {c.deleted ? <em className="text-ink-3">{tx('Comment deleted')}</em> : c.body}
                  </p>
                  {c.replies?.length ? (
                    <ul className="mt-1.5 space-y-1.5 border-s-2 border-line ps-3">
                      {c.replies.map((r) => (
                        <li key={r.id}>
                          <p className="text-xs text-ink-2">
                            <bdi className="font-semibold text-ink">{r.author?.name ?? tx('Someone')}</bdi> · {instantDayText(r.createdAt, timeZone)}
                          </p>
                          <p dir="auto" className="whitespace-pre-wrap break-words">
                            {r.body}
                          </p>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
        {history.length ? (
          <Section title={tx('History')}>
            <ul className="space-y-1">
              {history.map((h) => (
                <li key={h.id}>
                  <bdi className="font-medium">{h.actorName}</bdi> {h.text}
                  {h.createdAt ? <span className="text-ink-3"> · {instantDayText(h.createdAt, timeZone)}</span> : null}
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
      </div>

      {erasing ? (
        <div onClick={(e) => e.stopPropagation()}>
          <ConfirmDialog title={tx('Delete forever?')} confirmLabel={tx('Delete forever')} keepLabel={tx('Keep it')} busy={eraseM.isPending} onConfirm={() => eraseM.mutate()} onClose={() => setErasing(false)}>
            {fill(tx('{key} “{title}” and everything it had — comments, files, checklists and history — will be deleted. This can’t be undone.'), {
              key: t.key,
              title: <bdi>{t.title}</bdi>,
            })}
          </ConfirmDialog>
        </div>
      ) : null}
    </div>
  );
}
