import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError } from '../../../lib/api-client';
import { downloadBlob, fileNameOf } from '../../../lib/download';
import { plural, t } from '../../../lib/i18n';
import { useCompanyTimeZone } from '../../../lib/useCompanyTimeZone';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { LoadError } from '../../ui/LoadError';
import { ManageDialog } from './ManageDialog';
import { Glyph, Notice, dayWords, instantWords, problemText } from './manage-ui';
import { manageKeys, tc } from './manage-queries';
import { ProgressWords, StatusWords } from './TrackingView';
import { SKIP_ROW } from './tracking-words';
import { OVERDUE_CLASS } from '../../../lib/colour-classes';

/** One person's courses (28 Dec 2026): where each one is, and the lessons done and left in every module. */
export function TrackPersonDialog({ userId, onClose, onRemind }: { userId: string; onClose: () => void; onRemind: (rows: { userId: string; courseId: string }[]) => void }) {
  const timeZone = useCompanyTimeZone();
  const q = useQuery({ queryKey: manageKeys.trackingPerson(userId), queryFn: () => tc().trackingPerson(userId), refetchInterval: 30_000, refetchOnWindowFocus: 'always' });
  const [making, setMaking] = useState<'xlsx' | 'pdf' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const d = q.data;
  const open = (d?.courses ?? []).filter((c) => !c.skip).map((c) => ({ userId, courseId: c.courseId }));
  async function file(format: 'xlsx' | 'pdf') {
    setMaking(format);
    setProblem(null);
    try {
      const blob = await tc().trackingFile({ userId }, format);
      downloadBlob(fileNameOf(blob) ?? `learning-hub-tracking.${format}`, blob);
    } catch (err) {
      setProblem(t('Couldn’t make the {format} file. {problem}', { format: format === 'xlsx' ? 'Excel' : 'PDF', problem: problemText(err) }));
    } finally {
      setMaking(null);
    }
  }
  return (
    <ManageDialog title={d?.person.name ?? t('Courses')} eyebrow={d ? [d.person.companies.join(', '), d.person.department].filter(Boolean).join(' · ') : undefined} size="wide" onClose={onClose}>
      {q.isError && (!d || (q.error instanceof ApiError && q.error.status === 403)) ? (
        <LoadError what={t('this person’s courses')} onRetry={() => void q.refetch()} />
      ) : !d ? (
        <div className="skeleton h-48 rounded-xl" role="status" aria-label={t('Loading the courses')} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {d.person.client ? <Badge tone="info">{t('Client')}</Badge> : null}
            {!d.person.active ? <Badge>{t('Account turned off')}</Badge> : null}
            <span className="ms-auto flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" loading={making === 'xlsx'} disabled={making !== null} onClick={() => void file('xlsx')} className="touch-wide:!min-h-11">{Glyph.download}{t('Excel')}</Button>
              <Button variant="secondary" size="sm" loading={making === 'pdf'} disabled={making !== null} onClick={() => void file('pdf')} className="touch-wide:!min-h-11">{Glyph.download}{t('PDF')}</Button>
              {d.canRemind && open.length ? (
                <Button size="sm" onClick={() => onRemind(open)} className="touch-wide:!min-h-11">{plural(open.length, { one: 'Remind about {count} course', other: 'Remind about {count} courses' })}</Button>
              ) : null}
            </span>
          </div>
          {q.isError ? <Notice>{t('Couldn’t update the list. It shows what was loaded before.')}</Notice> : null}
          {problem ? <Notice>{problem}</Notice> : null}
          {d.courses.length === 0 ? <p className="text-sm text-ink-2">{t('No courses.')}</p> : null}
          <ul className="flex flex-col gap-3">
            {d.courses.map((c) => (
              <li key={c.courseId} className="rounded-xl border border-line p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 dir="auto" className="min-w-0 flex-[1_1_12rem] font-semibold text-ink [overflow-wrap:anywhere]">{c.courseTitle}</h3>
                  <StatusWords row={c} />
                </div>
                <div className="mt-2 max-w-md"><ProgressWords row={c} /></div>
                <p className="mt-2 text-sm text-ink-2">
                  {[
                    !c.assigned ? t('Started it themselves') : c.mandatory ? t('Mandatory') : t('Optional'),
                    c.lastActivityAt ? t('Last activity {day}', { day: instantWords(c.lastActivityAt, timeZone) }) : t('No activity yet'),
                    c.lastReminded ? t('Last reminded {day}', { day: instantWords(c.lastReminded.at, timeZone) }) : null,
                    d.canRemind && c.skip && c.skip !== 'completed' && c.skip !== 'notAssigned' ? SKIP_ROW[c.skip] : null,
                  ].filter(Boolean).join(' · ')}
                </p>
                {c.dueDay ? (
                  <p className={`text-sm ${c.overdue ? `font-medium ${OVERDUE_CLASS.text}` : 'text-ink-2'}`}>
                    {c.overdue ? plural(c.daysLate, { one: 'Due {day} · {count} day late', other: 'Due {day} · {count} days late' }, { day: dayWords(c.dueDay) }) : t('Due {day}', { day: dayWords(c.dueDay) })}
                  </p>
                ) : null}
                {c.units.length ? (
                  <ul className="mt-2 divide-y divide-line border-t border-line">
                    {c.units.map((u, i) => {
                      const name = u.moduleTitle ?? t('Lessons');
                      const words = t('{done} done · {left} left', { done: u.done.toLocaleString('en-US'), left: u.left.toLocaleString('en-US') });
                      return (
                        <li key={`${name}-${i}`} className="py-1.5 text-sm">
                          {u.lessons?.length ? (
                            <details>
                              <summary className="flex min-h-8 cursor-pointer flex-wrap items-center justify-between gap-x-3 rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand touch-wide:!min-h-11">
                                <span dir="auto" className="min-w-0 font-medium text-ink [overflow-wrap:anywhere]"><span aria-hidden="true" className="me-1 text-ink-2">+</span>{name}</span>
                                <span className="text-ink-2">{words}</span>
                              </summary>
                              <ul className="mb-1 mt-1 flex flex-col gap-1 ps-4">
                                {u.lessons.map((l) => (
                                  <li key={l.id} className="flex items-start justify-between gap-3">
                                    <span dir="auto" className="min-w-0 text-ink [overflow-wrap:anywhere]">{l.lessonTitle}</span>
                                    <span className={`flex-none ${l.done ? 'font-medium text-success' : 'text-ink-2'}`}>{l.done ? t('Done') : t('Not done')}</span>
                                  </li>
                                ))}
                              </ul>
                            </details>
                          ) : (
                            <div className="flex flex-wrap items-center justify-between gap-x-3"><span dir="auto" className="min-w-0 text-ink [overflow-wrap:anywhere]">{name}</span><span className="text-ink-2">{words}</span></div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}
    </ManageDialog>
  );
}
